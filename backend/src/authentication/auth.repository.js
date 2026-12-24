'use strict';

const { query } = require('../config/database');

async function findTenantByCode(tenantCode) {
  const res = await query(
    `SELECT id, tenant_uid, tenant_code, COALESCE(custom_brand_name, name) AS name, custom_logo_url, status, is_locked, is_demo_sandbox
     FROM tenants
     WHERE UPPER(tenant_code) = UPPER($1)`,
    [tenantCode]
  );
  return res.rows[0] || null;
}

async function findUserByTenantAndEmail(tenantId, email) {
  const res = await query(
    `SELECT u.*, r.display_name AS role_display_name, r.competence_tier
     FROM users u
     JOIN roles r ON r.code = u.role_code
     WHERE u.tenant_id = $1 AND LOWER(u.email) = LOWER($2)`,
    [tenantId, email]
  );
  return res.rows[0] || null;
}

async function findUsersByEmailWithTenant(email) {
  const res = await query(
    `SELECT u.*, r.display_name AS role_display_name, r.competence_tier,
            t.id AS resolved_tenant_id, t.tenant_uid, t.tenant_code, COALESCE(t.custom_brand_name, t.name) AS tenant_name,
            t.custom_logo_url AS tenant_logo_url,
            t.status AS tenant_status, t.is_locked AS tenant_is_locked, t.is_demo_sandbox AS tenant_is_demo_sandbox
     FROM users u
     JOIN roles r ON r.code = u.role_code
     JOIN tenants t ON t.id = u.tenant_id
     WHERE LOWER(u.email) = LOWER($1)
       AND t.is_demo_sandbox = FALSE
     ORDER BY (u.approval_status = 'APPROVED' AND u.account_status = 'ACTIVE') DESC, u.created_at DESC`,
    [email]
  );
  return res.rows;
}

async function createUser({
  tenantId,
  roleCode,
  fullName,
  email,
  phone,
  passwordHash,
  certificationRef,
  approvalStatus = 'PENDING_REVIEW',
  accountStatus = 'INACTIVE',
  recordSource = 'PUBLIC_REGISTRATION'
}) {
  const res = await query(
    `INSERT INTO users
      (tenant_id, role_code, full_name, email, phone, password_hash, certification_ref, approval_status, account_status, record_source)
     VALUES ($1, $2, $3, LOWER($4), $5, $6, $7, $8, $9, $10)
     RETURNING id, tenant_id, role_code, full_name, email, phone, certification_ref, approval_status, account_status, record_source, app_environment, created_at`,
    [tenantId, roleCode, fullName, email, phone || null, passwordHash, certificationRef || null, approvalStatus, accountStatus, recordSource]
  );
  return res.rows[0];
}

async function recordFailedLogin(userId, maxAttempts = 5) {
  const res = await query(
    `UPDATE users
     SET failed_login_attempts = failed_login_attempts + 1,
         locked_until = CASE WHEN failed_login_attempts + 1 >= $2 THEN NOW() + INTERVAL '15 minutes' ELSE locked_until END,
         updated_at = NOW()
     WHERE id = $1
     RETURNING failed_login_attempts, locked_until`,
    [userId, maxAttempts]
  );
  return res.rows[0];
}

async function recordSuccessfulLogin(userId, tenantId) {
  await query(
    `UPDATE users
     SET failed_login_attempts = 0, locked_until = NULL, last_login_at = NOW(), updated_at = NOW()
     WHERE id = $1`,
    [userId]
  );
  await query('UPDATE tenants SET last_activity_at = NOW() WHERE id = $1', [tenantId]);
}

async function createSession({ userId, tenantId, refreshTokenHash, deviceFingerprint, ipAddress, userAgent, expiresAt }) {
  const res = await query(
    `INSERT INTO user_sessions
      (user_id, tenant_id, refresh_token_hash, device_fingerprint, ip_address, user_agent, expires_at)
     VALUES ($1, $2, $3, $4, $5, $6, $7)
     RETURNING id, expires_at`,
    [userId, tenantId, refreshTokenHash, deviceFingerprint || null, ipAddress || null, userAgent || null, expiresAt]
  );
  return res.rows[0];
}

async function findActiveSessionByHash(refreshTokenHash) {
  const res = await query(
    `SELECT s.*, u.role_code, u.full_name, u.email, u.approval_status, u.account_status,
            r.competence_tier, t.status AS tenant_status, t.is_locked AS tenant_locked
     FROM user_sessions s
     JOIN users u ON u.id = s.user_id
     JOIN roles r ON r.code = u.role_code
     JOIN tenants t ON t.id = s.tenant_id
     WHERE s.refresh_token_hash = $1 AND s.revoked_at IS NULL AND s.expires_at > NOW()`,
    [refreshTokenHash]
  );
  return res.rows[0] || null;
}

async function revokeSessionById(sessionId) {
  await query('UPDATE user_sessions SET revoked_at = NOW() WHERE id = $1', [sessionId]);
}

async function revokeSessionByHash(refreshTokenHash) {
  const res = await query(
    'UPDATE user_sessions SET revoked_at = NOW() WHERE refresh_token_hash = $1 AND revoked_at IS NULL',
    [refreshTokenHash]
  );
  return res.rowCount > 0;
}

async function getRolePermissions(roleCode) {
  const res = await query('SELECT permission_code FROM role_permissions WHERE role_code = $1', [roleCode]);
  return res.rows.map((r) => r.permission_code);
}

module.exports = {
  findTenantByCode,
  findUserByTenantAndEmail,
  findUsersByEmailWithTenant,
  createUser,
  recordFailedLogin,
  recordSuccessfulLogin,
  createSession,
  findActiveSessionByHash,
  revokeSessionById,
  revokeSessionByHash,
  getRolePermissions
};
