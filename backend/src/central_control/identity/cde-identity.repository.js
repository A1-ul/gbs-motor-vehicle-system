'use strict';

const { query } = require('../../config/database');

async function findIdentityByEmail(email) {
  const res = await query(
    `SELECT i.*, r.display_name AS role_display_name, r.permissions AS role_permissions, r.can_approve_dual_control
     FROM cde_developer_identities i
     JOIN cde_developer_roles r ON r.role_code = i.role_code
     WHERE LOWER(i.email) = LOWER($1)
     LIMIT 1`,
    [String(email || '').trim()]
  );
  return res.rows[0] || null;
}

async function findIdentityById(id) {
  const res = await query(
    `SELECT i.*, r.display_name AS role_display_name, r.permissions AS role_permissions, r.can_approve_dual_control
     FROM cde_developer_identities i
     JOIN cde_developer_roles r ON r.role_code = i.role_code
     WHERE i.id = $1
     LIMIT 1`,
    [id]
  );
  return res.rows[0] || null;
}

async function listIdentities() {
  const res = await query(
    `SELECT i.id, i.email, i.full_name, i.role_code, r.display_name AS role_display_name,
            i.password_algo, i.mfa_enabled, i.google_email_allowlisted, i.account_status,
            i.failed_login_attempts, i.locked_until, i.last_login_at, i.created_at
     FROM cde_developer_identities i
     JOIN cde_developer_roles r ON r.role_code = i.role_code
     ORDER BY i.created_at ASC`
  );
  return res.rows;
}

async function listRoles() {
  const res = await query('SELECT * FROM cde_developer_roles ORDER BY role_code ASC');
  return res.rows;
}

async function createIdentity({
  legacyDeveloperAccountId = null,
  email,
  fullName,
  roleCode,
  passwordHash,
  passwordAlgo = 'argon2id',
  totpSecretEncrypted = null,
  googleEmailAllowlisted = false,
  createdBy = null
}) {
  const res = await query(
    `INSERT INTO cde_developer_identities
      (legacy_developer_account_id, email, full_name, role_code, password_hash, password_algo,
       totp_secret_encrypted, mfa_enabled, google_email_allowlisted, created_by)
     VALUES ($1,$2,$3,$4,$5,$6,$7,TRUE,$8,$9)
     RETURNING *`,
    [
      legacyDeveloperAccountId,
      String(email).trim().toLowerCase(),
      fullName,
      roleCode,
      passwordHash,
      passwordAlgo,
      totpSecretEncrypted,
      Boolean(googleEmailAllowlisted),
      createdBy
    ]
  );
  return res.rows[0];
}

async function updatePasswordHash(identityId, passwordHash, passwordAlgo) {
  await query(
    `UPDATE cde_developer_identities
     SET password_hash = $2, password_algo = $3, updated_at = NOW()
     WHERE id = $1`,
    [identityId, passwordHash, passwordAlgo]
  );
}

async function recordFailedAttempt(identityId, lockMinutes = 15, lockThreshold = 5) {
  const res = await query(
    `UPDATE cde_developer_identities
     SET failed_login_attempts = failed_login_attempts + 1,
         locked_until = CASE
           WHEN failed_login_attempts + 1 >= $2 THEN NOW() + ($3 || ' minutes')::interval
           ELSE locked_until
         END,
         updated_at = NOW()
     WHERE id = $1
     RETURNING failed_login_attempts, locked_until`,
    [identityId, lockThreshold, String(lockMinutes)]
  );
  return res.rows[0];
}

async function resetFailedAttemptsAndTouchLogin(identityId) {
  await query(
    `UPDATE cde_developer_identities
     SET failed_login_attempts = 0, locked_until = NULL, last_login_at = NOW(), updated_at = NOW()
     WHERE id = $1`,
    [identityId]
  );
}

async function createSession({
  identityId,
  tokenFamilyId,
  refreshTokenHash,
  deviceFingerprint,
  deviceLabel = null,
  ipAddress = null,
  userAgent = null,
  cameraVerified = false,
  passkeyVerified = false,
  mfaVerified = false,
  riskScore = 0,
  expiresAt
}) {
  const res = await query(
    `INSERT INTO cde_developer_sessions
      (identity_id, token_family_id, refresh_token_hash, device_fingerprint, device_label,
       ip_address, user_agent, camera_verified, passkey_verified, mfa_verified, risk_score, expires_at)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12)
     RETURNING *`,
    [
      identityId,
      tokenFamilyId,
      refreshTokenHash,
      deviceFingerprint,
      deviceLabel,
      ipAddress,
      userAgent,
      cameraVerified,
      passkeyVerified,
      mfaVerified,
      riskScore,
      expiresAt
    ]
  );
  return res.rows[0];
}

async function findSessionById(sessionId) {
  const res = await query('SELECT * FROM cde_developer_sessions WHERE id = $1 LIMIT 1', [sessionId]);
  return res.rows[0] || null;
}

async function findSessionByRefreshHash(refreshTokenHash) {
  const res = await query('SELECT * FROM cde_developer_sessions WHERE refresh_token_hash = $1 LIMIT 1', [refreshTokenHash]);
  return res.rows[0] || null;
}

async function listActiveSessions(identityId) {
  const res = await query(
    `SELECT id, token_family_id, device_fingerprint, device_label, ip_address,
            camera_verified, passkey_verified, mfa_verified, risk_score,
            last_reauth_at, expires_at, created_at
     FROM cde_developer_sessions
     WHERE identity_id = $1 AND revoked_at IS NULL AND expires_at > NOW()
     ORDER BY created_at DESC`,
    [identityId]
  );
  return res.rows;
}

async function revokeSessionById(sessionId, reason = 'EXPLICIT_LOGOUT') {
  const res = await query(
    `UPDATE cde_developer_sessions
     SET revoked_at = NOW(), revoke_reason = $2
     WHERE id = $1 AND revoked_at IS NULL
     RETURNING id`,
    [sessionId, reason]
  );
  return res.rowCount > 0;
}

async function revokeTokenFamily(tokenFamilyId, reason = 'REFRESH_TOKEN_REUSE_DETECTED') {
  const res = await query(
    `UPDATE cde_developer_sessions
     SET revoked_at = NOW(), revoke_reason = $2
     WHERE token_family_id = $1 AND revoked_at IS NULL`,
    [tokenFamilyId, reason]
  );
  return res.rowCount;
}

async function revokeAllSessionsForIdentity(identityId, reason = 'GLOBAL_REVOKE') {
  const res = await query(
    `UPDATE cde_developer_sessions
     SET revoked_at = NOW(), revoke_reason = $2
     WHERE identity_id = $1 AND revoked_at IS NULL`,
    [identityId, reason]
  );
  return res.rowCount;
}

async function replaceRecoveryCodes(identityId, codeHashes) {
  await query('DELETE FROM cde_recovery_codes WHERE identity_id = $1', [identityId]);
  for (const hash of codeHashes) {
    await query(
      'INSERT INTO cde_recovery_codes (identity_id, code_hash) VALUES ($1, $2)',
      [identityId, hash]
    );
  }
}

async function consumeRecoveryCode(identityId, codeHash) {
  const res = await query(
    `UPDATE cde_recovery_codes
     SET used_at = NOW()
     WHERE identity_id = $1 AND code_hash = $2 AND used_at IS NULL
     RETURNING id`,
    [identityId, codeHash]
  );
  return res.rowCount > 0;
}

async function countUnusedRecoveryCodes(identityId) {
  const res = await query(
    'SELECT COUNT(*)::int AS cnt FROM cde_recovery_codes WHERE identity_id = $1 AND used_at IS NULL',
    [identityId]
  );
  return res.rows[0]?.cnt || 0;
}

module.exports = {
  findIdentityByEmail,
  findIdentityById,
  listIdentities,
  listRoles,
  createIdentity,
  updatePasswordHash,
  recordFailedAttempt,
  resetFailedAttemptsAndTouchLogin,
  createSession,
  findSessionById,
  findSessionByRefreshHash,
  listActiveSessions,
  revokeSessionById,
  revokeTokenFamily,
  revokeAllSessionsForIdentity,
  replaceRecoveryCodes,
  consumeRecoveryCode,
  countUnusedRecoveryCodes
};
