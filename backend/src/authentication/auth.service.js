'use strict';

const repo = require('./auth.repository');
const { validatePasswordStrength, hashPassword, verifyPassword } = require('../security/password.service');
const { signAccessToken, generateRefreshToken } = require('../security/token.service');
const { sha256Hex } = require('../security/crypto.service');
const { recordAuditLog, recordSecurityEvent } = require('../audit/audit.service');
const { notifyTenantAdmins } = require('../notifications/notification.service');
const { getSocketServer } = require('../realtime/socket.server');

const SELF_SIGNUP_ROLES = ['MANUFACTURER_TECH', 'ENGINEER', 'MECHANIC', 'OPERATOR', 'VEHICLE_OWNER'];

function createHttpError(statusCode, code, message, details = null) {
  const err = new Error(message);
  err.statusCode = statusCode;
  err.code = code;
  if (details) err.details = details;
  return err;
}

async function registerUser({ tenantCode, roleCode, fullName, email, phone, password, certificationRef, ipAddress, userAgent }) {
  if (!SELF_SIGNUP_ROLES.includes(roleCode)) {
    throw createHttpError(
      403,
      'ROLE_SELF_SIGNUP_FORBIDDEN',
      `Role ${roleCode} cannot be self-registered. Allowed signup roles: ${SELF_SIGNUP_ROLES.join(', ')}.`
    );
  }

  const strength = validatePasswordStrength(password);
  if (!strength.valid) {
    throw createHttpError(400, 'WEAK_PASSWORD', 'Password does not meet enterprise security requirements.', strength.issues);
  }

  const tenant = await repo.findTenantByCode(tenantCode);
  if (!tenant) {
    throw createHttpError(404, 'TENANT_NOT_FOUND', 'Organization tenant code was not found.');
  }
  if (tenant.is_locked || !['ACTIVE_TRIAL', 'TRIAL_EXPIRING', 'ACTIVE_PAID', 'GRACE_PERIOD'].includes(tenant.status)) {
    throw createHttpError(403, 'TENANT_NOT_ACCEPTING_SIGNUPS', `Organization is not active for registrations (status: ${tenant.status}).`);
  }

  const existing = await repo.findUserByTenantAndEmail(tenant.id, email);
  if (existing) {
    throw createHttpError(409, 'DUPLICATE_EMAIL', 'An account with this email is already registered under this organization.');
  }

  const passwordHash = await hashPassword(password);
  const created = await repo.createUser({
    tenantId: tenant.id,
    roleCode,
    fullName,
    email,
    phone,
    passwordHash,
    certificationRef,
    approvalStatus: 'PENDING_REVIEW',
    accountStatus: 'INACTIVE'
  });

  await recordAuditLog({
    tenantId: tenant.id,
    actorType: 'USER',
    actorId: created.id,
    actorRole: roleCode,
    action: 'USER_REGISTERED_PENDING_APPROVAL',
    entityType: 'users',
    entityId: created.id,
    ipAddress,
    userAgent,
    afterState: { roleCode, email: created.email, approvalStatus: created.approval_status, accountStatus: created.account_status }
  });

  await notifyTenantAdmins(tenant.id, {
    category: 'USER_REGISTRATION',
    severity: 'INFO',
    title: `New ${roleCode} Registration Awaiting Approval`,
    message: `${created.full_name} (${created.email}) signed up for role ${roleCode} and requires administrator verification before login.`,
    actionUrl: '/dashboard/admin?tab=users',
    sendEmail: true
  });

  const io = getSocketServer();
  if (io) {
    io.of('/telemetry').to(`tenant:${tenant.id}`).emit('tenant:user-registered', {
      tenantId: tenant.id,
      userId: created.id,
      roleCode,
      registeredAt: new Date().toISOString()
    });
  }

  return {
    user: created,
    requiresAdminApproval: true,
    message: 'Registration received. Your account is pending administrator verification and approval before login is permitted.'
  };
}

async function loginUser({ tenantCode = null, roleCode = null, email, password, deviceFingerprint, ipAddress, userAgent }) {
  if (roleCode === 'DEVELOPER') {
    await recordSecurityEvent({
      eventType: 'DEVELOPER_LOGIN_ATTEMPT_ON_PUBLIC_ENDPOINT',
      severity: 'HIGH',
      actorEmail: email,
      ipAddress,
      details: { tenantCode: tenantCode || null }
    });
    throw createHttpError(403, 'INVALID_PORTAL', 'Unauthorized login portal.');
  }

  let tenant = null;
  let user = null;
  const trimmedTenantCode = String(tenantCode || '').trim();

  if (trimmedTenantCode) {
    tenant = await repo.findTenantByCode(trimmedTenantCode);
    if (!tenant) {
      throw createHttpError(401, 'INVALID_CREDENTIALS', 'Invalid email, password, or organization credentials.');
    }
    user = await repo.findUserByTenantAndEmail(tenant.id, email);
    if (!user) {
      await recordSecurityEvent({
        tenantId: tenant.id,
        eventType: 'LOGIN_FAILED_UNKNOWN_EMAIL',
        severity: 'LOW',
        actorEmail: email,
        ipAddress,
        details: { roleCode }
      });
      throw createHttpError(401, 'INVALID_CREDENTIALS', 'Invalid email, password, or selected role.');
    }
  } else {
    // Email + Password direct resolution (no Organization Tenant Code required on login pages)
    const candidates = await repo.findUsersByEmailWithTenant(email);
    if (candidates.length === 0) {
      await recordSecurityEvent({
        eventType: 'LOGIN_FAILED_UNKNOWN_EMAIL',
        severity: 'LOW',
        actorEmail: email,
        ipAddress,
        details: { roleCode }
      });
      throw createHttpError(401, 'INVALID_CREDENTIALS', 'Invalid email or password.');
    }

    const roleMatched = roleCode ? candidates.filter((c) => c.role_code === roleCode) : candidates;
    let chosen = null;

    if (roleMatched.length > 1) {
      // If the same email belongs to multiple orgs with the same role, pick the account matching the password
      for (const candidate of roleMatched) {
        const ok = await verifyPassword(password, candidate.password_hash).catch(() => false);
        if (ok) {
          chosen = candidate;
          break;
        }
      }
      if (!chosen) chosen = roleMatched[0];
    } else if (roleMatched.length === 1) {
      chosen = roleMatched[0];
    } else {
      chosen = candidates[0];
    }

    user = chosen;
    tenant = {
      id: chosen.resolved_tenant_id,
      tenant_uid: chosen.tenant_uid,
      tenant_code: chosen.tenant_code,
      name: chosen.tenant_name,
      custom_logo_url: chosen.tenant_logo_url || null,
      status: chosen.tenant_status,
      is_locked: chosen.tenant_is_locked,
      is_demo_sandbox: chosen.tenant_is_demo_sandbox
    };
  }

  if (user.locked_until && new Date(user.locked_until) > new Date()) {
    throw createHttpError(423, 'ACCOUNT_TEMPORARILY_LOCKED', 'Account is temporarily locked due to repeated failed login attempts.');
  }

  const passwordValid = await verifyPassword(password, user.password_hash);
  if (!passwordValid) {
    const attemptState = await repo.recordFailedLogin(user.id);
    await recordSecurityEvent({
      tenantId: tenant.id,
      eventType: 'LOGIN_FAILED_BAD_PASSWORD',
      severity: attemptState.failed_login_attempts >= 5 ? 'HIGH' : 'LOW',
      actorEmail: email,
      ipAddress,
      details: { failedAttempts: attemptState.failed_login_attempts }
    });
    throw createHttpError(401, 'INVALID_CREDENTIALS', 'Invalid email or password.');
  }

  if (roleCode && user.role_code !== roleCode) {
    await recordSecurityEvent({
      tenantId: tenant.id,
      eventType: 'LOGIN_ROLE_MISMATCH',
      severity: 'MEDIUM',
      actorEmail: email,
      ipAddress,
      details: { expectedRole: user.role_code, requestedRole: roleCode }
    });
    throw createHttpError(403, 'ROLE_PORTAL_MISMATCH', `This account is registered under role ${user.role_code}, not ${roleCode}. Please sign in through the matching role portal.`);
  }

  if (user.approval_status !== 'APPROVED') {
    throw createHttpError(403, 'APPROVAL_REQUIRED', `Your account approval status is ${user.approval_status}. Administrator approval is required before access is granted.`);
  }

  if (user.account_status !== 'ACTIVE') {
    throw createHttpError(403, 'ACCOUNT_NOT_ACTIVE', `Your account is currently ${user.account_status}. Contact your organization administrator.`);
  }

  const PENDING_APPROVAL_TENANT_STATUSES = ['PENDING', 'VERIFICATION_REQUIRED', 'APPROVED', 'PROVISIONING'];
  const ACTIVE_TENANT_STATUSES = ['ACTIVE_TRIAL', 'TRIAL_EXPIRING', 'ACTIVE_PAID', 'GRACE_PERIOD'];

  if (PENDING_APPROVAL_TENANT_STATUSES.includes(tenant.status)) {
    throw createHttpError(
      403,
      'TENANT_DEVELOPER_APPROVAL_REQUIRED',
      `Your organization (${tenant.name}) is currently ${tenant.status}. Platform Developer approval is strictly required before Administrator and staff access is unlocked 100%.`
    );
  }

  if (tenant.is_locked || !ACTIVE_TENANT_STATUSES.includes(tenant.status)) {
    throw createHttpError(403, 'TENANT_ACCESS_RESTRICTED', `Organization access is restricted (status: ${tenant.status}).`);
  }

  await repo.recordSuccessfulLogin(user.id, tenant.id);
  try {
    const presenceService = require('../users/presence.service');
    await presenceService.touchUserPresence(user.id, { status: 'ONLINE', action: 'HEARTBEAT' });
  } catch (_) {}
  const permissions = await repo.getRolePermissions(user.role_code);
  const accessToken = signAccessToken({
    userId: user.id,
    tenantId: tenant.id,
    roleCode: user.role_code,
    isDemoSandbox: Boolean(tenant.is_demo_sandbox),
    competenceTier: Number(user.competence_tier)
  });

  const refresh = generateRefreshToken();
  await repo.createSession({
    userId: user.id,
    tenantId: tenant.id,
    refreshTokenHash: refresh.tokenHash,
    deviceFingerprint,
    ipAddress,
    userAgent,
    expiresAt: refresh.expiresAt
  });

  await recordAuditLog({
    tenantId: tenant.id,
    actorType: 'USER',
    actorId: user.id,
    actorRole: user.role_code,
    action: 'USER_LOGIN_SUCCESS',
    entityType: 'user_sessions',
    entityId: user.id,
    ipAddress,
    userAgent
  });

  return {
    accessToken,
    refreshToken: refresh.rawToken,
    user: {
      id: user.id,
      tenantId: tenant.id,
      tenantCode: tenant.tenant_code,
      tenantName: tenant.name,
      tenantLogoUrl: tenant.custom_logo_url || null,
      isDemoSandbox: Boolean(tenant.is_demo_sandbox),
      roleCode: user.role_code,
      roleDisplayName: user.role_display_name,
      competenceTier: Number(user.competence_tier),
      fullName: user.full_name,
      email: user.email,
      permissions
    }
  };
}

async function refreshSession({ refreshToken, deviceFingerprint, ipAddress, userAgent }) {
  const tokenHash = sha256Hex(refreshToken);
  const session = await repo.findActiveSessionByHash(tokenHash);
  if (!session) {
    throw createHttpError(401, 'INVALID_REFRESH_TOKEN', 'Refresh session is invalid, expired, or revoked.');
  }

  const ACTIVE_TENANT_STATUSES = ['ACTIVE_TRIAL', 'TRIAL_EXPIRING', 'ACTIVE_PAID', 'GRACE_PERIOD'];
  if (
    session.approval_status !== 'APPROVED' ||
    session.account_status !== 'ACTIVE' ||
    session.tenant_locked ||
    !ACTIVE_TENANT_STATUSES.includes(session.tenant_status)
  ) {
    await repo.revokeSessionById(session.id);
    throw createHttpError(403, 'SESSION_REVOKED_STATUS_CHANGED', 'Account or organization status is no longer active or awaiting Developer approval.');
  }

  await repo.revokeSessionById(session.id);

  const nextRefresh = generateRefreshToken();
  await repo.createSession({
    userId: session.user_id,
    tenantId: session.tenant_id,
    refreshTokenHash: nextRefresh.tokenHash,
    deviceFingerprint,
    ipAddress,
    userAgent,
    expiresAt: nextRefresh.expiresAt
  });

  const accessToken = signAccessToken({
    userId: session.user_id,
    tenantId: session.tenant_id,
    roleCode: session.role_code,
    competenceTier: Number(session.competence_tier)
  });

  return {
    accessToken,
    refreshToken: nextRefresh.rawToken
  };
}

async function logoutSession({ refreshToken, user, ipAddress, userAgent }) {
  const revoked = refreshToken ? await repo.revokeSessionByHash(sha256Hex(refreshToken)) : false;
  if (user) {
    try {
      const presenceService = require('../users/presence.service');
      await presenceService.touchUserPresence(user.id, { status: 'OFFLINE', action: 'HEARTBEAT' });
    } catch (_) {}
    await recordAuditLog({
      tenantId: user.tenantId,
      actorType: 'USER',
      actorId: user.id,
      actorRole: user.roleCode,
      action: 'USER_LOGOUT',
      entityType: 'user_sessions',
      entityId: user.id,
      ipAddress,
      userAgent
    });
  }
  return { loggedOut: true, sessionRevoked: revoked };
}

module.exports = {
  registerUser,
  loginUser,
  refreshSession,
  logoutSession
};
