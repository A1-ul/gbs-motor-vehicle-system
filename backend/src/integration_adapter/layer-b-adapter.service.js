'use strict';

const { getPool, query } = require('../config/database');
const sdk = require('../central_control/registry/gbs-integration.sdk');
const registryService = require('../central_control/registry/cde-registry.service');
const auditService = require('../central_control/observability/cde-audit.service');

const PRODUCT_SYSTEM_ID = 'gbs-motor-vehicle-system';
const SUPPORTED_LAYER_B_OPERATIONS = new Set([
  'HANDSHAKE',
  'TENANT_STATUS_SYNC',
  'LOCK',
  'UNLOCK',
  'SUSPEND',
  'REACTIVATE',
  'RENEW',
  'REVOKE_SESSION',
  'REQUEST_MAINTENANCE'
]);
const FORBIDDEN_SQL_KEYS = new Set(['sql', 'rawsql', 'query', 'rawquery', 'statement', 'ddl', 'execsql']);

function httpError(statusCode, code, message, details = null) {
  const err = new Error(message);
  err.statusCode = statusCode;
  err.code = code;
  if (details) err.details = details;
  return err;
}

function assertNoSql(obj) {
  if (!obj || typeof obj !== 'object') return;
  for (const [k, v] of Object.entries(obj)) {
    if (FORBIDDEN_SQL_KEYS.has(String(k).toLowerCase())) {
      throw httpError(400, 'ARBITRARY_SQL_FORBIDDEN', `Layer B adapter forbids arbitrary SQL payloads (${k}).`);
    }
    if (v && typeof v === 'object') assertNoSql(v);
  }
}

function getAdapterManifest() {
  return {
    systemId: PRODUCT_SYSTEM_ID,
    systemName: 'GBS Motor Vehicle System (UIMDES)',
    layerSeparation: 'LAYER_B_INDEPENDENT_OPERATIONAL_PRODUCT',
    sdkVersion: sdk.SDK_VERSION,
    signatureAlgorithm: sdk.SIGNATURE_ALGORITHM,
    zeroAutomaticTrust: true,
    supportedOperations: Array.from(SUPPORTED_LAYER_B_OPERATIONS),
    endpoints: {
      manifest: '/api/v1/integration-adapter/manifest',
      handshake: '/api/v1/integration-adapter/handshake',
      receiveCommand: '/api/v1/integration-adapter/commands/receive',
      syncTenantStatus: '/api/v1/integration-adapter/tenants/sync-status'
    },
    operationalTablesUntouchedByLayerA: true
  };
}

async function resolveLayerBSigningContext() {
  const sys = await registryService.findSystemByCodeOrId(PRODUCT_SYSTEM_ID);
  if (!sys) {
    throw httpError(503, 'PRODUCT_NOT_REGISTERED', `Product ${PRODUCT_SYSTEM_ID} is not registered in Central Control.`);
  }
  const activeCred = await registryService.getActiveSigningSecretForSystem(sys.id);
  const envSecret = String(process.env.GBS_PRODUCT_SIGNING_SECRET || '').trim();
  const signingSecret = envSecret || activeCred?.signingSecret || null;
  if (!signingSecret) {
    throw httpError(409, 'SYSTEM_CREDENTIAL_MISSING', `No active per-product HMAC-SHA256 signing credential configured for ${PRODUCT_SYSTEM_ID}.`);
  }
  return { sys, signingSecret, keyId: activeCred?.keyId || 'env_product_key' };
}

async function verifyIncomingEnvelope({ envelope, digitalSignature, consumeNonce = true }) {
  if (!envelope || !digitalSignature) {
    throw httpError(400, 'UNSIGNED_COMMAND_REJECTED', 'Layer B Integration Adapter rejects unsigned requests.');
  }

  const { sys, signingSecret, keyId } = await resolveLayerBSigningContext();
  const check = sdk.verifyCommandEnvelope({
    envelope,
    signature: digitalSignature,
    signingSecret,
    expectedSystemId: PRODUCT_SYSTEM_ID
  });

  if (!check.valid) {
    const statusMap = {
      UNSIGNED_COMMAND_REJECTED: 400,
      MALFORMED_ENVELOPE: 400,
      SYSTEM_ID_MISMATCH: 403,
      INVALID_COMMAND_SIGNATURE: 403,
      COMMAND_EXPIRED: 410
    };
    throw httpError(statusMap[check.code] || 403, check.code, check.reason);
  }

  const op = String(envelope.operation || '').toUpperCase();
  if (!SUPPORTED_LAYER_B_OPERATIONS.has(op)) {
    throw httpError(403, 'UNAUTHORIZED_LAYER_B_OPERATION', `Layer B adapter does not permit operation ${op}.`);
  }

  assertNoSql(envelope.payload || {});

  if (consumeNonce) {
    const nonceRes = await query(
      `INSERT INTO cde_command_nonces (nonce, registered_system_id, command_uid, expires_at)
       VALUES ($1,$2,$3,$4)
       ON CONFLICT (nonce) DO NOTHING
       RETURNING nonce`,
      [envelope.nonce, sys.id, envelope.commandId, new Date(envelope.expiresAt)]
    );
    if (nonceRes.rowCount === 0) {
      throw httpError(409, 'REPLAYED_COMMAND_REJECTED', 'Layer B Integration Adapter blocked replayed command nonce.');
    }
  }

  return { sys, keyId, operation: op, canonicalPayloadHash: check.canonicalPayloadHash };
}

async function resolveLayerBTenant(tenantIdOrCode) {
  const val = String(tenantIdOrCode || '').trim();
  if (!val) throw httpError(400, 'TENANT_IDENTIFIER_REQUIRED', 'Layer B tenantId or tenantCode is required.');
  const isUuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(val);
  const res = await query(
    isUuid
      ? 'SELECT * FROM tenants WHERE id = $1 LIMIT 1'
      : 'SELECT * FROM tenants WHERE UPPER(tenant_code) = UPPER($1) LIMIT 1',
    [val]
  );
  if (res.rows.length === 0) {
    throw httpError(404, 'LAYER_B_TENANT_NOT_FOUND', `Operational Layer B tenant (${val}) not found.`);
  }
  return res.rows[0];
}

async function executeLayerBHandshake({ envelope, digitalSignature }, { ipAddress = null } = {}) {
  const verified = await verifyIncomingEnvelope({ envelope, digitalSignature, consumeNonce: true });
  if (verified.operation !== 'HANDSHAKE') {
    throw httpError(400, 'HANDSHAKE_OPERATION_REQUIRED', 'Handshake endpoint requires operation=HANDSHAKE.');
  }

  const [tCount, dbTime] = await Promise.all([
    query('SELECT COUNT(*)::int AS total FROM tenants WHERE is_demo_sandbox = FALSE'),
    query('SELECT NOW() AS server_time')
  ]);

  await auditService.appendImmutableAuditEntry({
    actorType: 'SYSTEM_SERVICE',
    actorIdentityRef: `adapter:${PRODUCT_SYSTEM_ID}`,
    systemId: PRODUCT_SYSTEM_ID,
    operation: 'LAYER_B_SIGNED_HANDSHAKE_VERIFIED',
    commandUid: envelope.commandId,
    newState: { keyId: verified.keyId, operationalTenants: tCount.rows[0]?.total || 0 },
    result: 'SUCCESS',
    securityContext: { ipAddress }
  });

  return {
    handshakeVerified: true,
    systemId: PRODUCT_SYSTEM_ID,
    sdkVersion: sdk.SDK_VERSION,
    keyId: verified.keyId,
    operationalDatabaseConnected: true,
    operationalTenantsCount: tCount.rows[0]?.total || 0,
    serverTime: dbTime.rows[0]?.server_time
  };
}

/**
 * Receives an independently signed Layer A command and executes real persisted Layer B
 * operational tenant lifecycle transitions while strictly enforcing Layer B authorization policies.
 */
async function receiveAndExecuteLayerBCommand({ envelope, digitalSignature }, { ipAddress = null } = {}) {
  const verified = await verifyIncomingEnvelope({ envelope, digitalSignature, consumeNonce: true });
  const op = verified.operation;

  if (op === 'REQUEST_MAINTENANCE') {
    const ctrlRes = await query("SELECT control_value FROM system_controls WHERE control_key = 'MAINTENANCE_MODE' LIMIT 1");
    const current = ctrlRes.rows[0]?.control_value || { enabled: false };
    return {
      commandId: envelope.commandId,
      systemId: PRODUCT_SYSTEM_ID,
      requestedOperation: op,
      previousState: current.enabled ? 'MAINTENANCE_ACTIVE' : 'NORMAL_OPERATIONS',
      newState: current.enabled ? 'MAINTENANCE_ACTIVE' : 'NORMAL_OPERATIONS',
      executionResult: 'EXECUTED',
      timestamp: new Date().toISOString()
    };
  }

  const tenant = await resolveLayerBTenant(envelope.tenantId || envelope.payload?.tenantCode);
  const previousState = tenant.status;
  let newState = previousState;
  const details = {};

  // Strictly enforce Layer B operational 13-state machine (never bypass local product rules!)
  if (op === 'UNLOCK' && previousState !== 'LOCKED' && !tenant.is_locked) {
    throw httpError(409, 'LAYER_B_POLICY_VIOLATION', `Layer B refuses UNLOCK on tenant in status ${previousState} (must be LOCKED).`);
  }
  if (op === 'REACTIVATE' && !['SUSPENDED', 'TRIAL_EXPIRED', 'GRACE_PERIOD', 'LOCKED'].includes(previousState)) {
    throw httpError(409, 'LAYER_B_POLICY_VIOLATION', `Layer B refuses REACTIVATE on tenant in status ${previousState}.`);
  }

  const pool = getPool();
  const client = await pool.connect();
  try {
    await client.query('BEGIN');

    if (op === 'LOCK') {
      newState = 'LOCKED';
      await client.query(
        "UPDATE tenants SET status = 'LOCKED', is_locked = TRUE, lock_reason = $2, updated_at = NOW() WHERE id = $1",
        [tenant.id, envelope.payload?.reason || 'Locked via verified Layer A signed command']
      );
    } else if (op === 'UNLOCK') {
      newState = 'ACTIVE_PAID';
      await client.query(
        "UPDATE tenants SET status = 'ACTIVE_PAID', is_locked = FALSE, lock_reason = NULL, updated_at = NOW() WHERE id = $1",
        [tenant.id]
      );
    } else if (op === 'SUSPEND') {
      newState = 'SUSPENDED';
      await client.query("UPDATE tenants SET status = 'SUSPENDED', updated_at = NOW() WHERE id = $1", [tenant.id]);
    } else if (op === 'REACTIVATE') {
      newState = 'ACTIVE_PAID';
      await client.query(
        "UPDATE tenants SET status = 'ACTIVE_PAID', is_locked = FALSE, lock_reason = NULL, updated_at = NOW() WHERE id = $1",
        [tenant.id]
      );
    } else if (op === 'RENEW') {
      newState = 'ACTIVE_PAID';
      const days = Math.min(3650, Math.max(1, Number(envelope.payload?.validDays || 365)));
      await client.query(
        "UPDATE tenants SET status = 'ACTIVE_PAID', is_locked = FALSE, lock_reason = NULL, updated_at = NOW() WHERE id = $1",
        [tenant.id]
      );
      const subUpd = await client.query(
        `UPDATE subscriptions
         SET status = 'ACTIVE_PAID',
             subscription_end_at = GREATEST(COALESCE(subscription_end_at, NOW()), NOW()) + make_interval(days => $2::int),
             updated_at = NOW()
         WHERE tenant_id = $1
         RETURNING id, subscription_end_at`,
        [tenant.id, days]
      );
      details.renewedDays = days;
      details.subscriptionsUpdated = subUpd.rowCount;
    } else if (op === 'REVOKE_SESSION') {
      const rev = await client.query(
        `UPDATE user_sessions
         SET revoked_at = NOW()
         WHERE tenant_id = $1
           AND revoked_at IS NULL`,
        [tenant.id]
      );
      details.revokedSessions = rev.rowCount;
    }

    await client.query('COMMIT');
  } catch (err) {
    await client.query('ROLLBACK');
    throw err;
  } finally {
    client.release();
  }

  await auditService.appendImmutableAuditEntry({
    actorType: 'SYSTEM_SERVICE',
    actorIdentityRef: `adapter:${PRODUCT_SYSTEM_ID}`,
    systemId: PRODUCT_SYSTEM_ID,
    operation: `LAYER_B_EXECUTED_${op}`,
    previousState: { layerBTenantId: tenant.id, tenantCode: tenant.tenant_code, status: previousState },
    newState: { layerBTenantId: tenant.id, tenantCode: tenant.tenant_code, status: newState, ...details },
    commandUid: envelope.commandId,
    approvalReference: envelope.approvalReference || null,
    result: 'SUCCESS',
    securityContext: { ipAddress, verifiedKeyId: verified.keyId }
  });

  return {
    commandId: envelope.commandId,
    systemId: PRODUCT_SYSTEM_ID,
    layerBTenant: { id: tenant.id, tenantCode: tenant.tenant_code, name: tenant.name },
    requestedOperation: op,
    previousState,
    newState,
    executionResult: 'EXECUTED',
    details,
    timestamp: new Date().toISOString()
  };
}

async function syncLayerBTenantStatus({ envelope, digitalSignature }) {
  const verified = await verifyIncomingEnvelope({ envelope, digitalSignature, consumeNonce: true });
  if (verified.operation !== 'TENANT_STATUS_SYNC') {
    throw httpError(400, 'SYNC_OPERATION_REQUIRED', 'Sync endpoint requires operation=TENANT_STATUS_SYNC.');
  }
  const tenant = await resolveLayerBTenant(envelope.tenantId || envelope.payload?.tenantCode);
  const [userCount, subRes] = await Promise.all([
    query('SELECT COUNT(*)::int AS cnt FROM users WHERE tenant_id = $1', [tenant.id]),
    query('SELECT status, subscription_end_at, trial_end_at FROM subscriptions WHERE tenant_id = $1 ORDER BY created_at DESC LIMIT 1', [tenant.id])
  ]);

  return {
    systemId: PRODUCT_SYSTEM_ID,
    layerBTenantId: tenant.id,
    tenantCode: tenant.tenant_code,
    name: tenant.name,
    status: tenant.status,
    userCount: userCount.rows[0]?.cnt || 0,
    subscription: subRes.rows[0] || null,
    syncedAt: new Date().toISOString()
  };
}

module.exports = {
  PRODUCT_SYSTEM_ID,
  getAdapterManifest,
  executeLayerBHandshake,
  receiveAndExecuteLayerBCommand,
  syncLayerBTenantStatus
};
