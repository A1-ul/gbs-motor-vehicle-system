'use strict';

const repo = require('./users.repository');
const { TENANT_ROLES } = require('../config/constants');
const { recordAuditLog } = require('../audit/audit.service');
const { createNotification, notifyTenantAdmins } = require('../notifications/notification.service');

function httpError(statusCode, code, message) {
  const err = new Error(message);
  err.statusCode = statusCode;
  err.code = code;
  return err;
}

async function getRoleRegistrationCounts(tenantId) {
  const rows = await repo.getRoleCountsByTenant(tenantId);

  const roles = rows.map((row) => ({
    roleCode: row.role_code,
    roleName: row.display_name,
    competenceTier: Number(row.competence_tier),
    totalRegistered: row.total_registered,
    activeUsers: row.active_users,
    inactiveDisabledUsers: row.inactive_disabled_users,
    pendingApprovalUsers: row.pending_approval_users,
    currentCount: row.total_registered,
    status: row.pending_approval_users > 0
      ? 'APPROVALS_PENDING'
      : (row.active_users > 0 ? 'ACTIVE' : 'NO_REGISTERED_USERS'),
    crossCheckEndpoint: `/api/v1/users?role=${encodeURIComponent(row.role_code)}`
  }));

  const totals = roles.reduce(
    (acc, r) => ({
      totalRegisteredUsers: acc.totalRegisteredUsers + r.totalRegistered,
      totalActiveUsers: acc.totalActiveUsers + r.activeUsers,
      totalInactiveDisabledUsers: acc.totalInactiveDisabledUsers + r.inactiveDisabledUsers,
      totalPendingApprovals: acc.totalPendingApprovals + r.pendingApprovalUsers
    }),
    { totalRegisteredUsers: 0, totalActiveUsers: 0, totalInactiveDisabledUsers: 0, totalPendingApprovals: 0 }
  );

  return {
    sourceOfTruth: 'POSTGRESQL_LIVE_QUERY',
    generatedAt: new Date().toISOString(),
    totals,
    roles
  };
}

async function listUsers(tenantId, filters) {
  const users = await repo.listTenantUsers(tenantId, filters);
  return {
    count: users.length,
    filtersApplied: filters,
    users
  };
}

async function getUserDetail(tenantId, userId) {
  const user = await repo.findTenantUserById(tenantId, userId);
  if (!user) {
    throw httpError(404, 'USER_NOT_FOUND', 'User record was not found in your organization.');
  }
  return user;
}

async function reviewUserApproval(tenantId, targetUserId, { decision, reason }, actor, reqMeta) {
  const existing = await repo.findTenantUserById(tenantId, targetUserId);
  if (!existing) {
    throw httpError(404, 'USER_NOT_FOUND', 'Target user was not found in your organization.');
  }

  // REQ-073: Developer approves Tenant Admins exclusively; Tenant Admins approve organization staff only
  if (existing.role_code === 'TENANT_ADMIN' || existing.role_code === 'DEVELOPER') {
    throw httpError(
      403,
      'ROLE_APPROVAL_AUTHORITY_VIOLATION',
      'Only the GBS Developer Control Center may approve Organization Administrators; Tenant Admins approve organization staff only.'
    );
  }

  const nextAccountStatus = decision === 'APPROVED' ? 'ACTIVE' : 'DISABLED';
  const updated = await repo.updateUserApproval(tenantId, targetUserId, {
    approvalStatus: decision,
    accountStatus: nextAccountStatus,
    approvedBy: actor.id
  });

  await recordAuditLog({
    tenantId,
    actorType: 'USER',
    actorId: actor.id,
    actorRole: actor.roleCode,
    action: decision === 'APPROVED' ? 'USER_APPROVED_AND_ACTIVATED' : 'USER_REGISTRATION_REJECTED',
    entityType: 'users',
    entityId: targetUserId,
    ipAddress: reqMeta.ipAddress,
    userAgent: reqMeta.userAgent,
    beforeState: { approvalStatus: existing.approval_status, accountStatus: existing.account_status },
    afterState: { approvalStatus: updated.approval_status, accountStatus: updated.account_status, reason: reason || null }
  });

  await createNotification({
    tenantId,
    recipientUserId: updated.id,
    category: 'USER_REGISTRATION',
    severity: decision === 'APPROVED' ? 'INFO' : 'MEDIUM',
    title: decision === 'APPROVED' ? 'Account Approved & Activated' : 'Account Registration Rejected',
    message: decision === 'APPROVED'
      ? `Your ${updated.role_code} account has been verified and activated. You may now log in.`
      : `Your registration was rejected by the organization administrator.${reason ? ` Reason: ${reason}` : ''}`,
    dispatchEmailTo: updated.email
  });

  return updated;
}

async function changeUserStatus(tenantId, targetUserId, { accountStatus, reason }, actor, reqMeta) {
  const existing = await repo.findTenantUserById(tenantId, targetUserId);
  if (!existing) {
    throw httpError(404, 'USER_NOT_FOUND', 'Target user was not found in your organization.');
  }

  if (existing.role_code === 'TENANT_ADMIN' && accountStatus !== 'ACTIVE') {
    const activeAdmins = await repo.countActiveTenantAdmins(tenantId);
    if (activeAdmins <= 1 && existing.account_status === 'ACTIVE') {
      throw httpError(409, 'LAST_ADMIN_PROTECTION', 'Cannot deactivate or disable the last active Organization Administrator.');
    }
  }

  const updated = await repo.updateUserStatus(tenantId, targetUserId, accountStatus);

  await recordAuditLog({
    tenantId,
    actorType: 'USER',
    actorId: actor.id,
    actorRole: actor.roleCode,
    action: `USER_STATUS_CHANGED_TO_${accountStatus}`,
    entityType: 'users',
    entityId: targetUserId,
    ipAddress: reqMeta.ipAddress,
    userAgent: reqMeta.userAgent,
    beforeState: { accountStatus: existing.account_status },
    afterState: { accountStatus: updated.account_status, reason: reason || null }
  });

  await notifyTenantAdmins(tenantId, {
    category: 'USER_REGISTRATION',
    severity: 'INFO',
    title: `Account Status Updated (${updated.role_code})`,
    message: `${updated.full_name} (${updated.email}) status changed from ${existing.account_status} to ${accountStatus}.`
  });

  return updated;
}

async function changeUserRole(tenantId, targetUserId, { roleCode, reason }, actor, reqMeta) {
  if (!TENANT_ROLES.includes(roleCode)) {
    throw httpError(403, 'INVALID_ROLE_ASSIGNMENT', `Role ${roleCode} is not permitted within tenant user management.`);
  }

  const existing = await repo.findTenantUserById(tenantId, targetUserId);
  if (!existing) {
    throw httpError(404, 'USER_NOT_FOUND', 'Target user was not found in your organization.');
  }

  if (existing.role_code === 'TENANT_ADMIN' && roleCode !== 'TENANT_ADMIN') {
    const activeAdmins = await repo.countActiveTenantAdmins(tenantId);
    if (activeAdmins <= 1) {
      throw httpError(409, 'LAST_ADMIN_PROTECTION', 'Cannot change role of the last active Organization Administrator.');
    }
  }

  const updated = await repo.updateUserRole(tenantId, targetUserId, roleCode);

  await recordAuditLog({
    tenantId,
    actorType: 'USER',
    actorId: actor.id,
    actorRole: actor.roleCode,
    action: 'USER_ROLE_CHANGED',
    entityType: 'users',
    entityId: targetUserId,
    ipAddress: reqMeta.ipAddress,
    userAgent: reqMeta.userAgent,
    beforeState: { roleCode: existing.role_code },
    afterState: { roleCode: updated.role_code, reason: reason || null }
  });

  await notifyTenantAdmins(tenantId, {
    category: 'USER_REGISTRATION',
    severity: 'INFO',
    title: 'User Role Reassigned',
    message: `${updated.full_name} (${updated.email}) role changed from ${existing.role_code} to ${roleCode}.`
  });

  return updated;
}

async function removeUser(tenantId, targetUserId, actor, reqMeta) {
  const existing = await repo.findTenantUserById(tenantId, targetUserId);
  if (!existing) {
    throw httpError(404, 'USER_NOT_FOUND', 'Target user was not found in your organization.');
  }

  if (existing.id === actor.id) {
    throw httpError(409, 'SELF_DELETE_FORBIDDEN', 'An administrator cannot delete their own active account.');
  }

  if (existing.role_code === 'TENANT_ADMIN') {
    const activeAdmins = await repo.countActiveTenantAdmins(tenantId);
    if (activeAdmins <= 1) {
      throw httpError(409, 'LAST_ADMIN_PROTECTION', 'Cannot remove the last active Organization Administrator.');
    }
  }

  const deleted = await repo.deleteTenantUser(tenantId, targetUserId);

  await recordAuditLog({
    tenantId,
    actorType: 'USER',
    actorId: actor.id,
    actorRole: actor.roleCode,
    action: 'USER_ACCOUNT_REMOVED',
    entityType: 'users',
    entityId: targetUserId,
    ipAddress: reqMeta.ipAddress,
    userAgent: reqMeta.userAgent,
    beforeState: { roleCode: existing.role_code, email: existing.email, accountStatus: existing.account_status },
    afterState: null
  });

  await notifyTenantAdmins(tenantId, {
    category: 'USER_REGISTRATION',
    severity: 'MEDIUM',
    title: `Account Removed (${deleted.role_code})`,
    message: `${deleted.full_name} (${deleted.email}) account was removed by ${actor.fullName}.`
  });

  return deleted;
}

module.exports = {
  getRoleRegistrationCounts,
  listUsers,
  getUserDetail,
  reviewUserApproval,
  changeUserStatus,
  changeUserRole,
  removeUser
};
