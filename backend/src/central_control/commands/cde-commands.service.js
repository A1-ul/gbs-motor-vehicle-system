'use strict';

const crypto = require('crypto');
const { getPool, query } = require('../../config/database');
const devRepo = require('../../developer/developer.repository');
const { getSocketServer } = require('../../realtime/socket.server');
const sdk = require('../registry/gbs-integration.sdk');
const registryService = require('../registry/cde-registry.service');
const governanceService = require('../governance/cde-governance.service');
const { hasPermission } = require('../governance/cde-rbac.middleware');

const FORBIDDEN_SQL_KEYS = new Set([
  'sql', 'rawsql', 'query', 'rawquery', 'statement', 'ddl', 'execsql', 'executesql', 'pgquery'
]);

const COMMAND_DEFINITIONS = Object.freeze({
  LOCK: {
    operation: 'LOCK',
    permissionScope: 'commands:lifecycle',
    requiresTenant: true,
    dualApprovalRequired: false,
    universalGovernance: false,
    allowedFromStates: ['ACTIVE', 'APPROVED_AWAITING_PAYMENT', 'EXPIRED'],
    description: 'Cryptographically lock tenant operational access immediately.'
  },
  UNLOCK: {
    operation: 'UNLOCK',
    permissionScope: 'commands:lifecycle',
    requiresTenant: true,
    dualApprovalRequired: false,
    universalGovernance: false,
    allowedFromStates: ['LOCKED'],
    description: 'Unlock a previously locked approved tenant back to ACTIVE.'
  },
  SUSPEND: {
    operation: 'SUSPEND',
    permissionScope: 'commands:lifecycle',
    requiresTenant: true,
    dualApprovalRequired: false,
    universalGovernance: false,
    allowedFromStates: ['ACTIVE', 'LOCKED', 'APPROVED_AWAITING_PAYMENT', 'EXPIRED'],
    description: 'Suspend tenant operations and revoke local continuity entitlement.'
  },
  REACTIVATE: {
    operation: 'REACTIVATE',
    permissionScope: 'commands:lifecycle',
    requiresTenant: true,
    dualApprovalRequired: false,
    universalGovernance: false,
    allowedFromStates: ['SUSPENDED', 'EXPIRED', 'LOCKED'],
    description: 'Reactivate a previously approved tenant from SUSPENDED/EXPIRED/LOCKED to ACTIVE.'
  },
  RENEW: {
    operation: 'RENEW',
    permissionScope: 'subscriptions:manage',
    requiresTenant: true,
    dualApprovalRequired: false,
    universalGovernance: false,
    allowedFromStates: ['ACTIVE', 'EXPIRED', 'SUSPENDED', 'APPROVED_AWAITING_PAYMENT'],
    description: 'Renew tenant subscription and extend verified local continuity entitlement.'
  },
  CHANGE_LICENSE: {
    operation: 'CHANGE_LICENSE',
    permissionScope: 'licenses:manage',
    requiresTenant: true,
    dualApprovalRequired: false,
    universalGovernance: false,
    allowedFromStates: ['ACTIVE', 'APPROVED_AWAITING_PAYMENT', 'SUSPENDED', 'LOCKED', 'EXPIRED'],
    description: 'Update tenant license tier or license status via signed command.'
  },
  REVOKE_LICENSE: {
    operation: 'REVOKE_LICENSE',
    permissionScope: 'licenses:manage',
    requiresTenant: true,
    dualApprovalRequired: true,
    universalGovernance: false,
    allowedFromStates: ['ACTIVE', 'LOCKED', 'SUSPENDED', 'EXPIRED', 'APPROVED_AWAITING_PAYMENT'],
    description: 'Revoke tenant license and suspend operational access (Dual Approval required).'
  },
  APPROVE: {
    operation: 'APPROVE',
    permissionScope: 'tenants:manage',
    requiresTenant: true,
    dualApprovalRequired: false,
    universalGovernance: true,
    allowedFromStates: ['PENDING_APPROVAL', 'CORRECTIONS_REQUESTED'],
    description: 'Approve a pending global tenant onboarding application.'
  },
  REJECT: {
    operation: 'REJECT',
    permissionScope: 'tenants:manage',
    requiresTenant: true,
    dualApprovalRequired: false,
    universalGovernance: true,
    allowedFromStates: ['PENDING_APPROVAL', 'CORRECTIONS_REQUESTED', 'APPROVED_AWAITING_PAYMENT'],
    description: 'Reject a pending global tenant application with documented reason.'
  },
  REQUEST_CORRECTIONS: {
    operation: 'REQUEST_CORRECTIONS',
    permissionScope: 'tenants:manage',
    requiresTenant: true,
    dualApprovalRequired: false,
    universalGovernance: true,
    allowedFromStates: ['PENDING_APPROVAL', 'APPROVED_AWAITING_PAYMENT'],
    description: 'Return a tenant onboarding application for required corrections.'
  },
  REQUEST_MAINTENANCE: {
    operation: 'REQUEST_MAINTENANCE',
    permissionScope: 'commands:lifecycle',
    requiresTenant: false,
    dualApprovalRequired: false,
    universalGovernance: false,
    allowedFromStates: null,
    description: 'Issue an authorized maintenance window directive to a registered GBS system.'
  },
  REVOKE_SESSION: {
    operation: 'REVOKE_SESSION',
    permissionScope: 'commands:security',
    requiresTenant: false,
    dualApprovalRequired: false,
    universalGovernance: false,
    allowedFromStates: null,
    description: 'Issue an authorized session revocation command across a system or tenant.'
  },
  REVOKE_INTEGRATION_CREDENTIAL: {
    operation: 'REVOKE_INTEGRATION_CREDENTIAL',
    permissionScope: 'commands:security',
    requiresTenant: false,
    dualApprovalRequired: false,
    universalGovernance: true,
    allowedFromStates: null,
    description: 'Revoke a specific per-system integration credential belonging to the target system.'
  },
  CONTROLLED_DELETION: {
    operation: 'CONTROLLED_DELETION',
    permissionScope: 'commands:destructive',
    requiresTenant: true,
    dualApprovalRequired: true,
    universalGovernance: true,
    allowedFromStates: ['ACTIVE', 'LOCKED', 'SUSPENDED', 'EXPIRED', 'REJECTED', 'APPROVED_AWAITING_PAYMENT', 'DELETION_PENDING'],
    description: 'Two-stage controlled deletion with mandatory Dual Approval and hold safeguards.'
  }
});

const STATUS_INDICATORS = Object.freeze({
  LOCKED: { status: 'LOCKED', icon: 'CLOSED_PADLOCK', symbol: '🔒', color: 'crimson', label: 'Locked' },
  ACTIVE: { status: 'ACTIVE', icon: 'OPEN_PADLOCK', symbol: '🔓', color: 'green', label: 'Active (Unlocked)' },
  PENDING_APPROVAL: { status: 'PENDING_APPROVAL', icon: 'AMBER_PENDING', symbol: '⏳', color: 'amber', label: 'Pending Approval' },
  CORRECTIONS_REQUESTED: { status: 'CORRECTIONS_REQUESTED', icon: 'AMBER_PENDING', symbol: '⚠', color: 'amber', label: 'Corrections Requested' },
  APPROVED_AWAITING_PAYMENT: { status: 'APPROVED_AWAITING_PAYMENT', icon: 'AMBER_PENDING', symbol: '💳', color: 'amber', label: 'Approved — Awaiting Payment' },
  SUSPENDED: { status: 'SUSPENDED', icon: 'SUSPENSION_INDICATOR', symbol: '⛔', color: 'orange', label: 'Suspended' },
  EXPIRED: { status: 'EXPIRED', icon: 'EXPIRATION_INDICATOR', symbol: '⌛', color: 'slate', label: 'Expired' },
  DELETION_PENDING: { status: 'DELETION_PENDING', icon: 'DELETION_HOLD', symbol: '🗑', color: 'crimson', label: 'Deletion Hold Pending' },
  DELETED: { status: 'DELETED', icon: 'ARCHIVED_DELETED', symbol: '✖', color: 'slate', label: 'Deleted (Audit Preserved)' },
  REJECTED: { status: 'REJECTED', icon: 'REJECTED_INDICATOR', symbol: '✖', color: 'crimson', label: 'Rejected' }
});

function httpError(statusCode, code, message, details = null) {
  const err = new Error(message);
  err.statusCode = statusCode;
  err.code = code;
  if (details) err.details = details;
  return err;
}

function getStatusIndicator(status) {
  const key = String(status || '').toUpperCase();
  return STATUS_INDICATORS[key] || {
    status: key || 'UNKNOWN',
    icon: 'INFO_INDICATOR',
    symbol: '•',
    color: 'slate',
    label: key || 'Unknown'
  };
}

function assertNoArbitrarySql(value, pathPrefix = 'payload') {
  if (!value || typeof value !== 'object') return;
  if (Array.isArray(value)) {
    value.forEach((item, idx) => assertNoArbitrarySql(item, `${pathPrefix}[${idx}]`));
    return;
  }
  for (const [k, v] of Object.entries(value)) {
    if (FORBIDDEN_SQL_KEYS.has(String(k).toLowerCase())) {
      throw httpError(
        400,
        'ARBITRARY_SQL_FORBIDDEN',
        `Arbitrary SQL execution is strictly forbidden through the central command interface (rejected key: ${pathPrefix}.${k}).`
      );
    }
    if (v && typeof v === 'object') {
      assertNoArbitrarySql(v, `${pathPrefix}.${k}`);
    }
  }
}

function generateCommandUid() {
  const d = new Date();
  const stamp = `${d.getUTCFullYear()}${String(d.getUTCMonth() + 1).padStart(2, '0')}${String(d.getUTCDate()).padStart(2, '0')}`;
  return `CMD-${stamp}-${crypto.randomBytes(4).toString('hex').toUpperCase()}`;
}

function formatCommandResponse(row, sys, tenant, extra = {}) {
  return {
    commandId: row.command_uid,
    id: row.id,
    targetSystem: sys
      ? { id: sys.id, systemId: sys.system_id, systemName: sys.system_name }
      : { id: row.registered_system_id, systemId: row.system_id || null, systemName: row.system_name || null },
    tenant: tenant
      ? {
          id: tenant.id,
          tenantCode: tenant.tenant_code,
          organizationName: tenant.organization_name,
          onboardingStatus: tenant.onboarding_status,
          licenseStatus: tenant.license_status,
          subscriptionStatus: tenant.subscription_status
        }
      : row.global_tenant_id
        ? { id: row.global_tenant_id, tenantCode: row.tenant_code || null, organizationName: row.organization_name || null }
        : null,
    requestedOperation: row.operation,
    permissionScope: row.permission_scope,
    previousState: row.previous_state,
    newState: row.new_state,
    statusIndicator: getStatusIndicator(row.new_state || row.previous_state),
    executionResult: row.execution_status,
    timestamp: row.executed_at || row.issued_at || row.created_at,
    issuedAt: row.issued_at,
    expiresAt: row.expires_at,
    nonce: row.nonce,
    idempotencyKey: row.idempotency_key,
    approvalReference: row.approval_reference || null,
    errorDetails: row.error_details || null,
    digitalSignature: row.digital_signature,
    executionDetails: row.execution_result || {},
    ...extra
  };
}

function listSupportedOperations() {
  return {
    operations: Object.values(COMMAND_DEFINITIONS),
    statusIndicators: STATUS_INDICATORS
  };
}

async function resolveTargetSystemAndTenant(systemIdOrUuid, tenantIdOrCode) {
  const sys = await registryService.findSystemByCodeOrId(systemIdOrUuid);
  if (!sys) {
    throw httpError(404, 'REGISTERED_SYSTEM_NOT_FOUND', `Target GBS system (${systemIdOrUuid}) is not registered.`);
  }

  let tenant = null;
  if (tenantIdOrCode) {
    const val = String(tenantIdOrCode).trim();
    const isUuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(val);
    const tRes = await query(
      isUuid
        ? 'SELECT * FROM cde_global_tenants WHERE id = $1 LIMIT 1'
        : 'SELECT * FROM cde_global_tenants WHERE UPPER(tenant_code) = UPPER($1) LIMIT 1',
      [val]
    );
    if (tRes.rows.length === 0) {
      throw httpError(404, 'GLOBAL_TENANT_NOT_FOUND', `Target tenant (${tenantIdOrCode}) not found.`);
    }
    tenant = tRes.rows[0];
    if (tenant.registered_system_id !== sys.id) {
      throw httpError(
        403,
        'TENANT_SYSTEM_MISMATCH',
        `Tenant ${tenant.tenant_code} does not belong to target system ${sys.system_id}. Cross-system command rejected.`
      );
    }
  }

  return { sys, tenant };
}

/**
 * Independent Receiving-System Command Envelope Verifier.
 * Validates:
 *  - Signature presence & timing-safe HMAC-SHA256 match against target system's active credential
 *  - Expiration (TTL)
 *  - Nonce replay protection via atomic INSERT into cde_command_nonces
 *  - Operation allowlist & system supported_commands policy
 *  - System ID & Tenant-System ownership integrity
 */
async function verifySignedCommandEnvelope(
  { envelope, digitalSignature, expectedSystemId = null, consumeNonce = true },
  { ipAddress = null } = {}
) {
  if (!envelope || typeof envelope !== 'object' || !digitalSignature) {
    throw httpError(400, 'UNSIGNED_COMMAND_REJECTED', 'Signed command envelope and digitalSignature are mandatory.');
  }

  const targetSystemCode = expectedSystemId || envelope.systemId;
  const sys = await registryService.findSystemByCodeOrId(targetSystemCode);
  if (!sys) {
    throw httpError(404, 'REGISTERED_SYSTEM_NOT_FOUND', `Target system (${targetSystemCode}) not found.`);
  }

  const activeCred = await registryService.getActiveSigningSecretForSystem(sys.id);
  if (!activeCred) {
    throw httpError(409, 'SYSTEM_CREDENTIAL_MISSING', `System ${sys.system_id} has no active HMAC-SHA256 signing credential.`);
  }

  const verification = sdk.verifyCommandEnvelope({
    envelope,
    signature: digitalSignature,
    signingSecret: activeCred.signingSecret,
    expectedSystemId: sys.system_id
  });

  if (!verification.valid) {
    await devRepo.recordDeveloperLog({
      channel: 'SECURITY',
      action: 'CDE_COMMAND_VERIFICATION_REJECTED',
      ipAddress,
      severity: 'HIGH',
      metadata: {
        systemId: sys.system_id,
        commandId: envelope.commandId || null,
        code: verification.code,
        reason: verification.reason
      }
    });
    const statusMap = {
      UNSIGNED_COMMAND_REJECTED: 400,
      MALFORMED_ENVELOPE: 400,
      SYSTEM_ID_MISMATCH: 403,
      INVALID_COMMAND_SIGNATURE: 403,
      COMMAND_EXPIRED: 410
    };
    throw httpError(statusMap[verification.code] || 403, verification.code, verification.reason);
  }

  const opCode = String(envelope.operation || '').toUpperCase();
  const opDef = COMMAND_DEFINITIONS[opCode];
  if (!opDef) {
    throw httpError(400, 'UNAUTHORIZED_OPERATION', `Operation ${opCode} is not in the authorized GBS command catalog.`);
  }

  assertNoArbitrarySql(envelope.payload || {});

  const supported = Array.isArray(sys.supported_commands) ? sys.supported_commands : [];
  if (!opDef.universalGovernance && !supported.includes(opCode)) {
    throw httpError(
      403,
      'OPERATION_NOT_SUPPORTED_BY_SYSTEM',
      `Target system ${sys.system_id} does not permit operation ${opCode}.`
    );
  }

  let tenant = null;
  if (envelope.tenantId) {
    const resolved = await resolveTargetSystemAndTenant(sys.id, envelope.tenantId);
    tenant = resolved.tenant;
  } else if (opDef.requiresTenant) {
    throw httpError(400, 'TENANT_ID_REQUIRED', `Operation ${opCode} requires a valid target tenantId.`);
  }

  if (consumeNonce) {
    const nonceInsert = await query(
      `INSERT INTO cde_command_nonces (nonce, registered_system_id, command_uid, expires_at)
       VALUES ($1, $2, $3, $4)
       ON CONFLICT (nonce) DO NOTHING
       RETURNING nonce`,
      [envelope.nonce, sys.id, envelope.commandId, new Date(envelope.expiresAt)]
    );
    if (nonceInsert.rowCount === 0) {
      await devRepo.recordDeveloperLog({
        channel: 'SECURITY',
        action: 'CDE_COMMAND_REPLAY_BLOCKED',
        ipAddress,
        severity: 'CRITICAL',
        metadata: {
          systemId: sys.system_id,
          commandId: envelope.commandId,
          nonce: envelope.nonce
        }
      });
      throw httpError(409, 'REPLAYED_COMMAND_REJECTED', 'Command nonce has already been consumed — replay attack blocked.');
    }
  }

  return {
    verified: true,
    code: 'VERIFIED',
    system: { id: sys.id, systemId: sys.system_id, systemName: sys.system_name },
    tenant: tenant ? { id: tenant.id, tenantCode: tenant.tenant_code, organizationName: tenant.organization_name } : null,
    operation: opCode,
    keyId: activeCred.keyId,
    nonceConsumed: Boolean(consumeNonce),
    canonicalPayloadHash: verification.canonicalPayloadHash
  };
}

/**
 * Issues, signs, independently verifies, and executes an authorized developer command.
 * NEVER reports success before PostgreSQL commits the actual backend state transition.
 */
async function issueAndExecuteSignedCommand(
  actor,
  {
    systemId,
    tenantId = null,
    operation,
    payload = {},
    idempotencyKey = null,
    approvalReference = null,
    ttlSeconds = 300
  },
  { ipAddress = null } = {}
) {
  const opCode = String(operation || '').trim().toUpperCase();
  const opDef = COMMAND_DEFINITIONS[opCode];
  if (!opDef) {
    throw httpError(400, 'UNAUTHORIZED_OPERATION', `Unsupported or unauthorized command operation: ${opCode}`);
  }

  // Enforce zero arbitrary SQL
  assertNoArbitrarySql(payload || {});

  // Enforce least-privilege RBAC for command scope
  if (opDef.dualApprovalRequired && actor.roleCode !== 'DEVELOPER_OWNER' && !hasPermission(actor.permissions, opDef.permissionScope)) {
    throw httpError(403, 'CENTRAL_PERMISSION_DENIED', `Role ${actor.roleCode} lacks permission (${opDef.permissionScope}) for ${opCode}.`);
  }
  if (!hasPermission(actor.permissions, opDef.permissionScope)) {
    throw httpError(403, 'CENTRAL_PERMISSION_DENIED', `Role ${actor.roleCode} lacks required permission (${opDef.permissionScope}) for ${opCode}.`);
  }

  const { sys, tenant } = await resolveTargetSystemAndTenant(systemId, tenantId);

  if (opDef.requiresTenant && !tenant) {
    throw httpError(400, 'TENANT_ID_REQUIRED', `Operation ${opCode} requires a valid target tenant.`);
  }

  const supported = Array.isArray(sys.supported_commands) ? sys.supported_commands : [];
  if (!opDef.universalGovernance && !supported.includes(opCode)) {
    throw httpError(403, 'OPERATION_NOT_SUPPORTED_BY_SYSTEM', `Target system ${sys.system_id} does not support ${opCode}.`);
  }

  // Idempotency check BEFORE executing any state mutation or dual-approval consumption
  const resolvedIdempotencyKey = String(idempotencyKey || `idem_${crypto.randomBytes(12).toString('hex')}`).trim();
  const existingCmdRes = await query(
    'SELECT * FROM cde_signed_commands WHERE idempotency_key = $1 LIMIT 1',
    [resolvedIdempotencyKey]
  );
  if (existingCmdRes.rows.length > 0) {
    const existing = existingCmdRes.rows[0];
    const sameTarget =
      existing.registered_system_id === sys.id &&
      (existing.global_tenant_id || null) === (tenant ? tenant.id : null) &&
      existing.operation === opCode;
    if (!sameTarget) {
      throw httpError(
        409,
        'IDEMPOTENCY_KEY_CONFLICT',
        'Idempotency key was previously used for a different command target or operation.'
      );
    }
    const latestTenant = tenant
      ? (await query('SELECT * FROM cde_global_tenants WHERE id = $1 LIMIT 1', [tenant.id])).rows[0]
      : null;
    return formatCommandResponse(existing, sys, latestTenant, { idempotentReplay: true });
  }

  // Validate state transition rules BEFORE signing/executing
  const previousState = tenant ? tenant.onboarding_status : sys.verification_status;
  if (tenant && opDef.allowedFromStates && !opDef.allowedFromStates.includes(tenant.onboarding_status)) {
    throw httpError(
      409,
      'INVALID_TENANT_STATE_TRANSITION',
      `Operation ${opCode} cannot be applied while tenant ${tenant.tenant_code} is in state ${tenant.onboarding_status}.`
    );
  }
  if ((opCode === 'REJECT' || opCode === 'REQUEST_CORRECTIONS') && !String(payload.reason || '').trim()) {
    throw httpError(400, 'REASON_REQUIRED', `Operation ${opCode} requires a non-empty payload.reason.`);
  }
  if (opCode === 'CONTROLLED_DELETION' && payload.stage === 'FINALIZE_AFTER_HOLD') {
    if (tenant.onboarding_status !== 'DELETION_PENDING') {
      throw httpError(409, 'DELETION_HOLD_REQUIRED_FIRST', 'Controlled deletion cannot be finalized until tenant is in DELETION_PENDING hold.');
    }
    if (payload.backupVerified !== true || payload.holdPeriodConfirmed !== true) {
      throw httpError(400, 'DELETION_SAFEGUARDS_INCOMPLETE', 'Final controlled deletion requires backupVerified=true and holdPeriodConfirmed=true.');
    }
  }
  if (opCode === 'REVOKE_INTEGRATION_CREDENTIAL' && !payload.credentialId) {
    throw httpError(400, 'CREDENTIAL_ID_REQUIRED', 'REVOKE_INTEGRATION_CREDENTIAL requires payload.credentialId.');
  }

  // Require active independent HMAC-SHA256 signing credential for the target system
  const activeCred = await registryService.getActiveSigningSecretForSystem(sys.id);
  if (!activeCred) {
    throw httpError(
      409,
      'SYSTEM_CREDENTIAL_MISSING',
      `Target system ${sys.system_id} has no active signing credential. Issue a system credential in System Registry first.`
    );
  }

  // Enforce Dual Approval for destructive / high-impact operations
  if (opDef.dualApprovalRequired) {
    if (!approvalReference) {
      throw httpError(
        403,
        'DUAL_APPROVAL_REQUIRED',
        `Operation ${opCode} is destructive/high-impact and requires an approved dual-approval reference.`
      );
    }
    await governanceService.consumeApprovedDualRequest(approvalReference, opCode, payload || {});
  }

  const commandUid = generateCommandUid();
  const issuedAt = new Date();
  const safeTtl = Math.min(900, Math.max(30, Number(ttlSeconds || 300)));
  const expiresAt = new Date(issuedAt.getTime() + safeTtl * 1000);
  const nonce = crypto.randomBytes(24).toString('hex');

  const envelope = {
    commandId: commandUid,
    developerId: actor.id,
    systemId: sys.system_id,
    tenantId: tenant ? tenant.id : null,
    operation: opCode,
    permissionScope: opDef.permissionScope,
    issuedAt: issuedAt.toISOString(),
    expiresAt: expiresAt.toISOString(),
    nonce,
    idempotencyKey: resolvedIdempotencyKey,
    approvalReference: approvalReference || null,
    payload: payload || {}
  };

  const digitalSignature = sdk.signCommandEnvelope(envelope, activeCred.signingSecret);

  // Independently verify envelope & consume nonce BEFORE applying backend state change
  await verifySignedCommandEnvelope(
    { envelope, digitalSignature, expectedSystemId: sys.system_id, consumeNonce: true },
    { ipAddress }
  );

  // Execute persisted state transition inside an atomic PostgreSQL transaction
  const pool = getPool();
  const client = await pool.connect();
  let updatedTenant = tenant;
  let newState = previousState;
  let executionResultMeta = { keyId: activeCred.keyId, verifiedBySdk: sdk.SDK_VERSION };

  try {
    await client.query('BEGIN');

    if (opCode === 'LOCK') {
      newState = 'LOCKED';
      const r = await client.query(
        `UPDATE cde_global_tenants
         SET onboarding_status = 'LOCKED', local_entitlement_valid_until = NULL, updated_at = NOW()
         WHERE id = $1
         RETURNING *`,
        [tenant.id]
      );
      updatedTenant = r.rows[0];
    } else if (opCode === 'UNLOCK') {
      newState = 'ACTIVE';
      const r = await client.query(
        `UPDATE cde_global_tenants
         SET onboarding_status = 'ACTIVE',
             local_entitlement_valid_until = COALESCE(local_entitlement_valid_until, NOW() + INTERVAL '30 days'),
             updated_at = NOW()
         WHERE id = $1
         RETURNING *`,
        [tenant.id]
      );
      updatedTenant = r.rows[0];
    } else if (opCode === 'SUSPEND') {
      newState = 'SUSPENDED';
      const r = await client.query(
        `UPDATE cde_global_tenants
         SET onboarding_status = 'SUSPENDED', local_entitlement_valid_until = NULL, updated_at = NOW()
         WHERE id = $1
         RETURNING *`,
        [tenant.id]
      );
      updatedTenant = r.rows[0];
    } else if (opCode === 'REACTIVATE') {
      newState = 'ACTIVE';
      const r = await client.query(
        `UPDATE cde_global_tenants
         SET onboarding_status = 'ACTIVE',
             local_entitlement_valid_until = COALESCE(local_entitlement_valid_until, NOW() + INTERVAL '30 days'),
             updated_at = NOW()
         WHERE id = $1
         RETURNING *`,
        [tenant.id]
      );
      updatedTenant = r.rows[0];
    } else if (opCode === 'RENEW') {
      newState = 'ACTIVE';
      const validDays = Math.min(3650, Math.max(1, Number(payload.validDays || 365)));
      const r = await client.query(
        `UPDATE cde_global_tenants
         SET onboarding_status = 'ACTIVE',
             subscription_status = 'ACTIVE',
             license_status = CASE WHEN license_status = 'NOT_ISSUED' THEN 'ISSUED' ELSE license_status END,
             local_entitlement_valid_until = NOW() + make_interval(days => $2::int),
             updated_at = NOW()
         WHERE id = $1
         RETURNING *`,
        [tenant.id, validDays]
      );
      updatedTenant = r.rows[0];
      executionResultMeta.renewedValidDays = validDays;
    } else if (opCode === 'CHANGE_LICENSE') {
      const nextLicStatus = String(payload.licenseStatus || 'ISSUED').toUpperCase().slice(0, 32);
      const r = await client.query(
        `UPDATE cde_global_tenants
         SET license_status = $2, updated_at = NOW()
         WHERE id = $1
         RETURNING *`,
        [tenant.id, nextLicStatus]
      );
      updatedTenant = r.rows[0];
      newState = updatedTenant.onboarding_status;
      executionResultMeta.licenseStatus = nextLicStatus;
      executionResultMeta.licenseTier = payload.licenseTier || null;
    } else if (opCode === 'REVOKE_LICENSE') {
      newState = 'SUSPENDED';
      const r = await client.query(
        `UPDATE cde_global_tenants
         SET license_status = 'REVOKED',
             onboarding_status = 'SUSPENDED',
             local_entitlement_valid_until = NULL,
             updated_at = NOW()
         WHERE id = $1
         RETURNING *`,
        [tenant.id]
      );
      updatedTenant = r.rows[0];
      executionResultMeta.licenseRevoked = true;
    } else if (opCode === 'APPROVE') {
      newState = 'APPROVED_AWAITING_PAYMENT';
      const r = await client.query(
        `UPDATE cde_global_tenants
         SET onboarding_status = 'APPROVED_AWAITING_PAYMENT',
             approved_by = $2,
             approved_at = NOW(),
             rejection_reason = NULL,
             updated_at = NOW()
         WHERE id = $1
         RETURNING *`,
        [tenant.id, actor.id]
      );
      updatedTenant = r.rows[0];
    } else if (opCode === 'REJECT') {
      newState = 'REJECTED';
      const r = await client.query(
        `UPDATE cde_global_tenants
         SET onboarding_status = 'REJECTED',
             rejection_reason = $2,
             local_entitlement_valid_until = NULL,
             updated_at = NOW()
         WHERE id = $1
         RETURNING *`,
        [tenant.id, String(payload.reason).trim()]
      );
      updatedTenant = r.rows[0];
    } else if (opCode === 'REQUEST_CORRECTIONS') {
      newState = 'CORRECTIONS_REQUESTED';
      const r = await client.query(
        `UPDATE cde_global_tenants
         SET onboarding_status = 'CORRECTIONS_REQUESTED',
             rejection_reason = $2,
             updated_at = NOW()
         WHERE id = $1
         RETURNING *`,
        [tenant.id, String(payload.reason).trim()]
      );
      updatedTenant = r.rows[0];
    } else if (opCode === 'REQUEST_MAINTENANCE') {
      await client.query(
        `UPDATE cde_registered_systems
         SET last_health_status = 'MAINTENANCE_REQUESTED', last_health_checked_at = NOW(), updated_at = NOW()
         WHERE id = $1`,
        [sys.id]
      );
      newState = tenant ? tenant.onboarding_status : 'MAINTENANCE_REQUESTED';
      executionResultMeta.maintenanceWindow = payload.window || 'IMMEDIATE';
      executionResultMeta.maintenanceMessage = payload.message || 'Scheduled maintenance requested by Central Developer.';
    } else if (opCode === 'REVOKE_SESSION') {
      let revokedSessions = 0;
      if (payload.developerIdentityId) {
        const sr = await client.query(
          `UPDATE cde_developer_sessions
           SET revoked_at = NOW(), revoke_reason = 'SIGNED_COMMAND_REVOKE_SESSION'
           WHERE identity_id = $1 AND revoked_at IS NULL`,
          [payload.developerIdentityId]
        );
        revokedSessions = sr.rowCount;
      }
      newState = tenant ? tenant.onboarding_status : sys.verification_status;
      executionResultMeta.sessionsRevokedCount = revokedSessions;
      executionResultMeta.revocationDirectiveIssued = true;
    } else if (opCode === 'REVOKE_INTEGRATION_CREDENTIAL') {
      const credUpd = await client.query(
        `UPDATE cde_system_credentials
         SET status = 'REVOKED', revoked_at = NOW()
         WHERE id = $1 AND registered_system_id = $2 AND status <> 'REVOKED'
         RETURNING id, key_id, service_identity`,
        [payload.credentialId, sys.id]
      );
      if (credUpd.rowCount === 0) {
        throw httpError(
          404,
          'SYSTEM_CREDENTIAL_NOT_FOUND',
          'Target integration credential not found for this system or already revoked.'
        );
      }
      newState = sys.verification_status;
      executionResultMeta.revokedCredential = credUpd.rows[0];
    } else if (opCode === 'CONTROLLED_DELETION') {
      const finalize = payload.stage === 'FINALIZE_AFTER_HOLD';
      newState = finalize ? 'DELETED' : 'DELETION_PENDING';
      const r = await client.query(
        `UPDATE cde_global_tenants
         SET onboarding_status = $2,
             license_status = 'REVOKED',
             subscription_status = 'TERMINATED',
             local_entitlement_valid_until = NULL,
             rejection_reason = COALESCE($3, rejection_reason),
             updated_at = NOW()
         WHERE id = $1
         RETURNING *`,
        [tenant.id, newState, payload.reason || 'Controlled deletion initiated with dual approval']
      );
      updatedTenant = r.rows[0];
      executionResultMeta.deletionStage = finalize ? 'FINALIZED_TOMBSTONE_PRESERVED' : 'HOLD_PERIOD_ACTIVE';
    }

    // Update credential last_used_at
    await client.query('UPDATE cde_system_credentials SET last_used_at = NOW() WHERE id = $1', [activeCred.credentialId]);

    // Persist executed signed command ledger record
    const cmdIns = await client.query(
      `INSERT INTO cde_signed_commands
        (command_uid, developer_id, registered_system_id, global_tenant_id, operation, permission_scope,
         payload, previous_state, new_state, issued_at, expires_at, nonce, idempotency_key,
         approval_reference, digital_signature, execution_status, execution_result, executed_at)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,'EXECUTED',$16,NOW())
       RETURNING *`,
      [
        commandUid,
        actor.id,
        sys.id,
        tenant ? tenant.id : null,
        opCode,
        opDef.permissionScope,
        JSON.stringify(payload || {}),
        previousState,
        newState,
        issuedAt,
        expiresAt,
        nonce,
        resolvedIdempotencyKey,
        approvalReference || null,
        digitalSignature,
        JSON.stringify(executionResultMeta)
      ]
    );

    await client.query('COMMIT');

    const cmdRow = cmdIns.rows[0];

    await devRepo.recordDeveloperLog({
      channel: 'AUDIT',
      action: `CDE_SIGNED_COMMAND_${opCode}`,
      ipAddress,
      severity: opDef.dualApprovalRequired ? 'CRITICAL' : 'HIGH',
      metadata: {
        commandUid,
        actorId: actor.id,
        systemId: sys.system_id,
        tenantCode: updatedTenant?.tenant_code || null,
        previousState,
        newState,
        approvalReference: approvalReference || null
      }
    });

    const io = getSocketServer();
    if (io) {
      io.of('/developer').emit('developer:signed-command-executed', {
        commandId: commandUid,
        systemId: sys.system_id,
        tenantCode: updatedTenant?.tenant_code || null,
        operation: opCode,
        previousState,
        newState,
        statusIndicator: getStatusIndicator(newState),
        timestamp: cmdRow.executed_at
      });
    }

    return formatCommandResponse(cmdRow, sys, updatedTenant, {
      envelope,
      idempotentReplay: false
    });
  } catch (err) {
    await client.query('ROLLBACK');
    throw err;
  } finally {
    client.release();
  }
}

async function listSignedCommands({ systemId = null, tenantId = null, operation = null, executionStatus = null } = {}) {
  const conds = [];
  const params = [];
  if (systemId) {
    params.push(String(systemId).trim().toLowerCase());
    conds.push(`s.system_id = $${params.length}`);
  }
  if (tenantId) {
    params.push(String(tenantId).trim());
    conds.push(`(c.global_tenant_id::text = $${params.length} OR UPPER(t.tenant_code) = UPPER($${params.length}))`);
  }
  if (operation) {
    params.push(String(operation).trim().toUpperCase());
    conds.push(`c.operation = $${params.length}`);
  }
  if (executionStatus) {
    params.push(String(executionStatus).trim().toUpperCase());
    conds.push(`c.execution_status = $${params.length}`);
  }
  const where = conds.length > 0 ? `WHERE ${conds.join(' AND ')}` : '';

  const res = await query(
    `SELECT c.*,
            s.system_id, s.system_name,
            t.tenant_code, t.organization_name, t.onboarding_status AS current_tenant_status,
            d.email AS developer_email, d.role_code AS developer_role
     FROM cde_signed_commands c
     JOIN cde_registered_systems s ON s.id = c.registered_system_id
     JOIN cde_developer_identities d ON d.id = c.developer_id
     LEFT JOIN cde_global_tenants t ON t.id = c.global_tenant_id
     ${where}
     ORDER BY c.created_at DESC
     LIMIT 200`,
    params
  );

  return res.rows.map((r) => formatCommandResponse(r, null, null, {
    developerEmail: r.developer_email,
    developerRole: r.developer_role,
    currentTenantStatus: r.current_tenant_status || null
  }));
}

async function getSignedCommandDetail(commandUid) {
  const res = await query(
    `SELECT c.*,
            s.system_id, s.system_name,
            t.tenant_code, t.organization_name, t.onboarding_status AS current_tenant_status,
            d.email AS developer_email, d.role_code AS developer_role
     FROM cde_signed_commands c
     JOIN cde_registered_systems s ON s.id = c.registered_system_id
     JOIN cde_developer_identities d ON d.id = c.developer_id
     LEFT JOIN cde_global_tenants t ON t.id = c.global_tenant_id
     WHERE c.command_uid = $1
     LIMIT 1`,
    [String(commandUid || '').trim()]
  );
  if (res.rows.length === 0) {
    throw httpError(404, 'SIGNED_COMMAND_NOT_FOUND', `Signed command ${commandUid} not found.`);
  }
  const r = res.rows[0];
  return formatCommandResponse(r, null, null, {
    developerEmail: r.developer_email,
    developerRole: r.developer_role,
    currentTenantStatus: r.current_tenant_status || null,
    payload: r.payload
  });
}

module.exports = {
  COMMAND_DEFINITIONS,
  STATUS_INDICATORS,
  getStatusIndicator,
  listSupportedOperations,
  verifySignedCommandEnvelope,
  issueAndExecuteSignedCommand,
  listSignedCommands,
  getSignedCommandDetail
};
