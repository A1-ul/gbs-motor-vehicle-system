'use strict';

const { query } = require('../config/database');

async function getRoleCountsByTenant(tenantId) {
  const res = await query(
    `SELECT
       r.code AS role_code,
       r.display_name,
       r.competence_tier,
       COUNT(u.id)::int AS total_registered,
       COUNT(u.id) FILTER (WHERE u.account_status = 'ACTIVE' AND u.approval_status = 'APPROVED')::int AS active_users,
       COUNT(u.id) FILTER (WHERE u.account_status IN ('INACTIVE', 'DISABLED', 'LOCKED'))::int AS inactive_disabled_users,
       COUNT(u.id) FILTER (WHERE u.approval_status = 'PENDING_REVIEW')::int AS pending_approval_users
     FROM roles r
     LEFT JOIN users u
       ON u.role_code = r.code AND u.tenant_id = $1
     WHERE r.is_hidden = FALSE AND r.code <> 'DEVELOPER'
     GROUP BY r.code, r.display_name, r.competence_tier
     ORDER BY r.competence_tier DESC, r.code ASC`,
    [tenantId]
  );
  return res.rows;
}

async function listTenantUsers(tenantId, filters = {}) {
  const params = [tenantId];
  const conditions = ['u.tenant_id = $1'];

  if (filters.role) {
    params.push(filters.role);
    conditions.push(`u.role_code = $${params.length}`);
  }
  if (filters.accountStatus) {
    params.push(filters.accountStatus);
    conditions.push(`u.account_status = $${params.length}`);
  }
  if (filters.approvalStatus) {
    params.push(filters.approvalStatus);
    conditions.push(`u.approval_status = $${params.length}`);
  }

  const res = await query(
    `SELECT u.id, u.tenant_id, u.role_code, r.display_name AS role_display_name, r.competence_tier,
            u.full_name, u.email, u.phone, u.certification_ref, u.email_verified,
            u.approval_status, u.account_status, u.approved_by, u.approved_at,
            u.online_status, u.last_seen_at,
            u.last_login_at, u.created_at, u.updated_at
     FROM users u
     JOIN roles r ON r.code = u.role_code
     WHERE ${conditions.join(' AND ')}
     ORDER BY u.created_at DESC`,
    params
  );
  return res.rows;
}

async function findTenantUserById(tenantId, userId) {
  const res = await query(
    `SELECT u.id, u.tenant_id, u.role_code, r.display_name AS role_display_name, r.competence_tier,
            u.full_name, u.email, u.phone, u.certification_ref, u.email_verified,
            u.approval_status, u.account_status, u.approved_by, u.approved_at,
            u.online_status, u.last_seen_at,
            u.last_login_at, u.created_at, u.updated_at
     FROM users u
     JOIN roles r ON r.code = u.role_code
     WHERE u.tenant_id = $1 AND u.id = $2`,
    [tenantId, userId]
  );
  return res.rows[0] || null;
}

async function countActiveTenantAdmins(tenantId) {
  const res = await query(
    `SELECT COUNT(*)::int AS cnt FROM users
     WHERE tenant_id = $1 AND role_code = 'TENANT_ADMIN' AND account_status = 'ACTIVE' AND approval_status = 'APPROVED'`,
    [tenantId]
  );
  return res.rows[0].cnt;
}

async function updateUserApproval(tenantId, userId, { approvalStatus, accountStatus, approvedBy }) {
  const res = await query(
    `UPDATE users
     SET approval_status = $3::varchar,
         account_status = $4::varchar,
         approved_by = $5,
         approved_at = CASE WHEN $3::varchar = 'APPROVED' THEN NOW() ELSE approved_at END,
         updated_at = NOW()
     WHERE tenant_id = $1 AND id = $2
     RETURNING id, tenant_id, role_code, full_name, email, approval_status, account_status, approved_by, approved_at, updated_at`,
    [tenantId, userId, approvalStatus, accountStatus, approvedBy]
  );
  return res.rows[0] || null;
}

async function updateUserStatus(tenantId, userId, accountStatus) {
  const res = await query(
    `UPDATE users
     SET account_status = $3, updated_at = NOW()
     WHERE tenant_id = $1 AND id = $2
     RETURNING id, tenant_id, role_code, full_name, email, approval_status, account_status, updated_at`,
    [tenantId, userId, accountStatus]
  );
  if (accountStatus !== 'ACTIVE') {
    await query('UPDATE user_sessions SET revoked_at = NOW() WHERE tenant_id = $1 AND user_id = $2 AND revoked_at IS NULL', [tenantId, userId]);
  }
  return res.rows[0] || null;
}

async function updateUserRole(tenantId, userId, roleCode) {
  const res = await query(
    `UPDATE users
     SET role_code = $3, updated_at = NOW()
     WHERE tenant_id = $1 AND id = $2
     RETURNING id, tenant_id, role_code, full_name, email, approval_status, account_status, updated_at`,
    [tenantId, userId, roleCode]
  );
  return res.rows[0] || null;
}

async function deleteTenantUser(tenantId, userId) {
  const res = await query(
    `DELETE FROM users
     WHERE tenant_id = $1 AND id = $2
     RETURNING id, tenant_id, role_code, full_name, email`,
    [tenantId, userId]
  );
  return res.rows[0] || null;
}

module.exports = {
  getRoleCountsByTenant,
  listTenantUsers,
  findTenantUserById,
  countActiveTenantAdmins,
  updateUserApproval,
  updateUserStatus,
  updateUserRole,
  deleteTenantUser
};
