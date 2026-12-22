'use strict';

const { query } = require('../../config/database');
const { sha256Hex } = require('../../security/crypto.service');
const devRepo = require('../../developer/developer.repository');
const idRepo = require('../identity/cde-identity.repository');

const DEFAULT_MANAGED_SECRETS = [
  { secretName: 'JWT_ACCESS_SECRET', category: 'TOKEN_SIGNING', rotationIntervalDays: 90 },
  { secretName: 'JWT_REFRESH_SECRET', category: 'TOKEN_SIGNING', rotationIntervalDays: 90 },
  { secretName: 'DEVELOPER_JWT_SECRET', category: 'DEVELOPER_SECURITY', rotationIntervalDays: 60 },
  { secretName: 'ENCRYPTION_KEY', category: 'DATA_ENCRYPTION', rotationIntervalDays: 180 },
  { secretName: 'DATABASE_URL', category: 'DATABASE_CREDENTIAL', rotationIntervalDays: 90 },
  { secretName: 'PAYSTACK_SECRET_KEY', category: 'PAYMENT_PROVIDER', rotationIntervalDays: 90 },
  { secretName: 'GOOGLE_OAUTH_CLIENT_SECRET', category: 'OAUTH_INTEGRATION', rotationIntervalDays: 90 },
  { secretName: 'SMTP_PASS', category: 'EMAIL_INTEGRATION', rotationIntervalDays: 90 }
];

const DUAL_APPROVAL_OPERATIONS = [
  'CONTROLLED_DELETION',
  'REVOKE_LICENSE',
  'EMERGENCY_LOCKDOWN',
  'ROTATE_ROOT_SECRET',
  'RESTORE_BACKUP',
  'DECOMMISSION_SYSTEM'
];

function httpError(statusCode, code, message, details = null) {
  const err = new Error(message);
  err.statusCode = statusCode;
  err.code = code;
  if (details) err.details = details;
  return err;
}

function canonicalPayloadHash(payload) {
  const sorted = JSON.stringify(payload || {}, Object.keys(payload || {}).sort());
  return sha256Hex(sorted);
}

/**
 * Developer Role Assignment — Strict Anti-Self-Promotion & Last-Owner Protection
 */
async function updateDeveloperRole(actor, targetIdentityId, { roleCode, reason }, { ipAddress = null } = {}) {
  if (actor.roleCode !== 'DEVELOPER_OWNER') {
    throw httpError(403, 'DEVELOPER_OWNER_REQUIRED', 'Only the Developer Owner may alter developer roles.');
  }

  const target = await idRepo.findIdentityById(targetIdentityId);
  if (!target) {
    throw httpError(404, 'DEVELOPER_IDENTITY_NOT_FOUND', 'Target developer identity not found.');
  }

  // Prevent demoting the sole active DEVELOPER_OWNER
  if (target.role_code === 'DEVELOPER_OWNER' && roleCode !== 'DEVELOPER_OWNER') {
    const ownersRes = await query(
      "SELECT COUNT(*)::int AS cnt FROM cde_developer_identities WHERE role_code = 'DEVELOPER_OWNER' AND account_status = 'ACTIVE'"
    );
    if ((ownersRes.rows[0]?.cnt || 0) <= 1) {
      throw httpError(409, 'LAST_OWNER_PROTECTED', 'Cannot demote the sole active Developer Owner.');
    }
  }

  const res = await query(
    `UPDATE cde_developer_identities
     SET role_code = $2, updated_at = NOW()
     WHERE id = $1
     RETURNING id, email, full_name, role_code, account_status, updated_at`,
    [targetIdentityId, roleCode]
  );

  await devRepo.recordDeveloperLog({
    channel: 'AUDIT',
    action: 'CDE_DEVELOPER_ROLE_UPDATED',
    ipAddress,
    severity: 'HIGH',
    metadata: {
      actorId: actor.id,
      targetIdentityId,
      previousRole: target.role_code,
      newRole: roleCode,
      reason: reason || 'Role updated by Developer Owner'
    }
  });

  return { identity: res.rows[0], previousRole: target.role_code };
}

async function updateDeveloperAccountStatus(actor, targetIdentityId, { accountStatus, reason }, { ipAddress = null } = {}) {
  if (actor.roleCode !== 'DEVELOPER_OWNER' && actor.roleCode !== 'SECURITY_ADMIN') {
    throw httpError(403, 'INSUFFICIENT_ROLE', 'Only Developer Owner or Security Administrator may lock/suspend developer accounts.');
  }

  const target = await idRepo.findIdentityById(targetIdentityId);
  if (!target) {
    throw httpError(404, 'DEVELOPER_IDENTITY_NOT_FOUND', 'Target developer identity not found.');
  }

  if (target.role_code === 'DEVELOPER_OWNER' && accountStatus !== 'ACTIVE') {
    const ownersRes = await query(
      "SELECT COUNT(*)::int AS cnt FROM cde_developer_identities WHERE role_code = 'DEVELOPER_OWNER' AND account_status = 'ACTIVE'"
    );
    if ((ownersRes.rows[0]?.cnt || 0) <= 1) {
      throw httpError(409, 'LAST_OWNER_PROTECTED', 'Cannot lock or suspend the sole active Developer Owner.');
    }
    if (actor.roleCode !== 'DEVELOPER_OWNER') {
      throw httpError(403, 'CANNOT_LOCK_OWNER', 'Security Administrator cannot lock a Developer Owner account.');
    }
  }

  const res = await query(
    `UPDATE cde_developer_identities
     SET account_status = $2, updated_at = NOW()
     WHERE id = $1
     RETURNING id, email, full_name, role_code, account_status, updated_at`,
    [targetIdentityId, accountStatus]
  );

  if (accountStatus !== 'ACTIVE') {
    await idRepo.revokeAllSessionsForIdentity(targetIdentityId, `ACCOUNT_${accountStatus}`);
  }

  await devRepo.recordDeveloperLog({
    channel: 'SECURITY',
    action: 'CDE_DEVELOPER_STATUS_UPDATED',
    ipAddress,
    severity: 'HIGH',
    metadata: {
      actorId: actor.id,
      targetIdentityId,
      previousStatus: target.account_status,
      newStatus: accountStatus,
      reason: reason || 'Account status changed'
    }
  });

  return { identity: res.rows[0], previousStatus: target.account_status };
}

/**
 * Dual Approval Workflow for High-Impact & Destructive Operations
 * Strictly enforces requester_id <> approver_id both in code and DB CHECK constraint.
 */
async function requestDualApproval(actor, { operationCode, targetSystemId = null, targetTenantId = null, payload = {}, reason, ttlMinutes = 60 }, { ipAddress = null } = {}) {
  const op = String(operationCode || '').toUpperCase();
  if (!DUAL_APPROVAL_OPERATIONS.includes(op)) {
    throw httpError(400, 'INVALID_DUAL_APPROVAL_OPERATION', `Unsupported dual-approval operation: ${op}`);
  }
  const payloadHash = canonicalPayloadHash(payload);
  const expiresAt = new Date(Date.now() + Math.min(1440, Math.max(5, Number(ttlMinutes || 60))) * 60 * 1000);

  const res = await query(
    `INSERT INTO cde_dual_approvals
      (requester_id, operation_code, target_system_id, target_tenant_id, payload_hash, reason, expires_at)
     VALUES ($1,$2,$3,$4,$5,$6,$7)
     RETURNING *`,
    [actor.id, op, targetSystemId, targetTenantId, payloadHash, reason, expiresAt]
  );

  await devRepo.recordDeveloperLog({
    channel: 'AUDIT',
    action: 'CDE_DUAL_APPROVAL_REQUESTED',
    ipAddress,
    severity: 'HIGH',
    metadata: {
      approvalId: res.rows[0].id,
      requesterId: actor.id,
      operationCode: op,
      targetSystemId,
      targetTenantId,
      payloadHash
    }
  });

  return { approval: res.rows[0] };
}

async function listDualApprovals({ status = null } = {}) {
  const params = [];
  let where = '';
  if (status) {
    params.push(String(status).toUpperCase());
    where = 'WHERE d.status = $1';
  }
  const res = await query(
    `SELECT d.*,
            req.email AS requester_email, req.role_code AS requester_role,
            app.email AS approver_email, app.role_code AS approver_role
     FROM cde_dual_approvals d
     JOIN cde_developer_identities req ON req.id = d.requester_id
     LEFT JOIN cde_developer_identities app ON app.id = d.approver_id
     ${where}
     ORDER BY d.created_at DESC
     LIMIT 100`,
    params
  );
  return res.rows;
}

async function decideDualApproval(actor, approvalId, { decision, decisionNote = '' }, { ipAddress = null } = {}) {
  if (!actor.canApproveDualControl) {
    throw httpError(403, 'DUAL_APPROVAL_AUTHORITY_REQUIRED', `Role ${actor.roleCode} does not have dual-approval authority.`);
  }

  const rowRes = await query('SELECT * FROM cde_dual_approvals WHERE id = $1 LIMIT 1', [approvalId]);
  if (rowRes.rows.length === 0) {
    throw httpError(404, 'DUAL_APPROVAL_NOT_FOUND', 'Dual-approval request not found.');
  }
  const row = rowRes.rows[0];

  if (row.requester_id === actor.id) {
    throw httpError(403, 'SELF_APPROVAL_FORBIDDEN', 'Dual control violation: the requester cannot approve or reject their own high-impact request.');
  }
  if (row.status !== 'PENDING') {
    throw httpError(409, 'DUAL_APPROVAL_ALREADY_DECIDED', `Dual-approval request is already ${row.status}.`);
  }
  if (new Date(row.expires_at) <= new Date()) {
    await query("UPDATE cde_dual_approvals SET status = 'EXPIRED' WHERE id = $1", [approvalId]);
    throw httpError(410, 'DUAL_APPROVAL_EXPIRED', 'Dual-approval request has expired.');
  }

  const nextStatus = decision === 'APPROVE' ? 'APPROVED' : 'REJECTED';
  const upd = await query(
    `UPDATE cde_dual_approvals
     SET status = $2, approver_id = $3, decision_note = $4, decided_at = NOW()
     WHERE id = $1
     RETURNING *`,
    [approvalId, nextStatus, actor.id, decisionNote]
  );

  await devRepo.recordDeveloperLog({
    channel: 'AUDIT',
    action: nextStatus === 'APPROVED' ? 'CDE_DUAL_APPROVAL_APPROVED' : 'CDE_DUAL_APPROVAL_REJECTED',
    ipAddress,
    severity: 'HIGH',
    metadata: {
      approvalId,
      approverId: actor.id,
      requesterId: row.requester_id,
      operationCode: row.operation_code,
      decision: nextStatus
    }
  });

  return { approval: upd.rows[0] };
}

async function consumeApprovedDualRequest(approvalId, expectedOperation, expectedPayload) {
  const rowRes = await query('SELECT * FROM cde_dual_approvals WHERE id = $1 LIMIT 1', [approvalId]);
  if (rowRes.rows.length === 0) {
    throw httpError(404, 'DUAL_APPROVAL_NOT_FOUND', 'Dual-approval reference not found.');
  }
  const row = rowRes.rows[0];
  if (row.status !== 'APPROVED') {
    throw httpError(409, 'DUAL_APPROVAL_NOT_READY', `Dual-approval reference status is ${row.status} (must be APPROVED).`);
  }
  if (new Date(row.expires_at) <= new Date()) {
    throw httpError(410, 'DUAL_APPROVAL_EXPIRED', 'Dual-approval reference has expired.');
  }
  if (row.operation_code !== String(expectedOperation || '').toUpperCase()) {
    throw httpError(409, 'DUAL_APPROVAL_OPERATION_MISMATCH', 'Dual-approval operation does not match requested action.');
  }
  const expectedHash = canonicalPayloadHash(expectedPayload);
  if (row.payload_hash !== expectedHash) {
    throw httpError(409, 'DUAL_APPROVAL_PAYLOAD_TAMPERED', 'Operation payload does not match the approved payload hash.');
  }

  const consumed = await query(
    "UPDATE cde_dual_approvals SET status = 'CONSUMED' WHERE id = $1 AND status = 'APPROVED' RETURNING *",
    [approvalId]
  );
  if (consumed.rowCount === 0) {
    throw httpError(409, 'DUAL_APPROVAL_ALREADY_CONSUMED', 'Dual-approval reference was already used.');
  }
  return consumed.rows[0];
}

/**
 * Managed Secrets Metadata & Rotation Governance
 * Strictly tracks metadata and rotation status — NEVER stores or returns plaintext secret values!
 */
async function ensureDefaultSecretsSeeded() {
  for (const s of DEFAULT_MANAGED_SECRETS) {
    await query(
      `INSERT INTO cde_managed_secrets_meta
        (secret_name, category, storage_provider, rotation_interval_days, last_rotated_at, next_rotation_due_at)
       VALUES ($1,$2,'RUNTIME_ENV_VAULT',$3::int,NOW(), NOW() + make_interval(days => $3::int))
       ON CONFLICT (secret_name) DO NOTHING`,
      [s.secretName, s.category, s.rotationIntervalDays]
    );
  }
}

async function listManagedSecrets() {
  await ensureDefaultSecretsSeeded();
  const res = await query(
    `SELECT m.id, m.secret_name, m.category, m.storage_provider, m.rotation_interval_days,
            m.last_rotated_at, m.next_rotation_due_at, m.rotated_by, m.updated_at,
            i.email AS rotated_by_email
     FROM cde_managed_secrets_meta m
     LEFT JOIN cde_developer_identities i ON i.id = m.rotated_by
     ORDER BY m.category ASC, m.secret_name ASC`
  );

  const now = Date.now();
  const secrets = res.rows.map((row) => {
    const dueMs = row.next_rotation_due_at ? new Date(row.next_rotation_due_at).getTime() : now;
    const daysRemaining = Math.ceil((dueMs - now) / (24 * 60 * 60 * 1000));
    const envConfigured = Boolean(process.env[row.secret_name] && String(process.env[row.secret_name]).trim().length > 0);
    const rotationStatus = daysRemaining <= 0 ? 'OVERDUE' : daysRemaining <= 14 ? 'DUE_SOON' : 'COMPLIANT';
    return {
      ...row,
      envConfigured,
      daysUntilNextRotation: daysRemaining,
      rotationStatus,
      plaintextExposed: false
    };
  });

  return {
    secrets,
    summary: {
      totalTracked: secrets.length,
      configuredCount: secrets.filter((s) => s.envConfigured).length,
      unconfiguredCount: secrets.filter((s) => !s.envConfigured).length,
      overdueCount: secrets.filter((s) => s.rotationStatus === 'OVERDUE').length
    }
  };
}

async function registerManagedSecretMeta(actor, { secretName, category, storageProvider = 'RUNTIME_ENV_VAULT', rotationIntervalDays = 90 }) {
  const normalized = String(secretName || '').trim().toUpperCase();
  if (!/^[A-Z][A-Z0-9_]{2,119}$/.test(normalized)) {
    throw httpError(400, 'INVALID_SECRET_NAME', 'Secret name must be UPPER_SNAKE_CASE (environment key identifier only — never a secret value).');
  }

  const res = await query(
    `INSERT INTO cde_managed_secrets_meta
      (secret_name, category, storage_provider, rotation_interval_days, last_rotated_at, next_rotation_due_at, rotated_by)
     VALUES ($1,$2,$3,$4::int,NOW(), NOW() + make_interval(days => $4::int), $5)
     ON CONFLICT (secret_name) DO UPDATE
       SET category = EXCLUDED.category,
           storage_provider = EXCLUDED.storage_provider,
           rotation_interval_days = EXCLUDED.rotation_interval_days,
           updated_at = NOW()
     RETURNING id, secret_name, category, storage_provider, rotation_interval_days, last_rotated_at, next_rotation_due_at`,
    [normalized, category, storageProvider, Number(rotationIntervalDays), actor.id]
  );

  return { secret: res.rows[0] };
}

async function recordSecretRotation(actor, secretId, { notes = '' } = {}, { ipAddress = null } = {}) {
  const existing = await query('SELECT * FROM cde_managed_secrets_meta WHERE id = $1 LIMIT 1', [secretId]);
  if (existing.rows.length === 0) {
    throw httpError(404, 'SECRET_META_NOT_FOUND', 'Managed secret metadata record not found.');
  }
  const row = existing.rows[0];

  const upd = await query(
    `UPDATE cde_managed_secrets_meta
     SET last_rotated_at = NOW(),
         next_rotation_due_at = NOW() + make_interval(days => rotation_interval_days),
         rotated_by = $2,
         updated_at = NOW()
     WHERE id = $1
     RETURNING id, secret_name, category, storage_provider, rotation_interval_days, last_rotated_at, next_rotation_due_at`,
    [secretId, actor.id]
  );

  await devRepo.recordDeveloperLog({
    channel: 'SECURITY',
    action: 'CDE_SECRET_ROTATION_RECORDED',
    ipAddress,
    severity: 'INFO',
    metadata: {
      actorId: actor.id,
      secretId,
      secretName: row.secret_name,
      notes
    }
  });

  return { secret: upd.rows[0] };
}

module.exports = {
  DUAL_APPROVAL_OPERATIONS,
  canonicalPayloadHash,
  updateDeveloperRole,
  updateDeveloperAccountStatus,
  requestDualApproval,
  listDualApprovals,
  decideDualApproval,
  consumeApprovedDualRequest,
  listManagedSecrets,
  registerManagedSecretMeta,
  recordSecretRotation
};
