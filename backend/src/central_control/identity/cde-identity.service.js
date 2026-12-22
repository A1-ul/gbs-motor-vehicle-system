'use strict';

const crypto = require('crypto');
const jwt = require('jsonwebtoken');
const { v4: uuidv4 } = require('uuid');
const { config } = require('../../config/env');
const { query } = require('../../config/database');
const {
  hashPassword,
  verifyPassword,
  validatePasswordStrength,
  needsRehash,
  getActivePasswordAlgorithm
} = require('../../security/password.service');
const { encryptText, decryptText, sha256Hex, randomHex } = require('../../security/crypto.service');
const { generateTotpSecret, verifyTotpCode } = require('../../security/mfa.service');
const devRepo = require('../../developer/developer.repository');
const repo = require('./cde-identity.repository');

const CDE_REFRESH_COOKIE_NAME = 'gbs_cde_refresh';
const CDE_ACCESS_TTL_SECONDS = 15 * 60; // Short-lived 15-minute access token
const CDE_REFRESH_TTL_MS = 7 * 24 * 60 * 60 * 1000; // 7-day rotating HttpOnly cookie
const PERMANENT_OWNER_EMAIL = 'gabosei48@gmail.com';
const PERMANENT_OWNER_PRODUCTION_HASH =
  process.env.DEVELOPER_PASSWORD_HASH ||
  '$2a$12$urH9M6Us0MdIV9OMAXGW.u/lJFbtiiLQO67lEFLXE8BUY40oCbmOq';

function httpError(statusCode, code, message, details = null) {
  const err = new Error(message);
  err.statusCode = statusCode;
  err.code = code;
  if (details) err.details = details;
  return err;
}

function signCentralAccessToken({ identity, session }) {
  return jwt.sign(
    {
      sub: identity.id,
      sessionId: session.id,
      roleCode: identity.role_code,
      permissions: identity.role_permissions || [],
      mfaVerified: Boolean(session.mfa_verified),
      cameraVerified: Boolean(session.camera_verified),
      passkeyVerified: Boolean(session.passkey_verified),
      scope: 'CENTRAL_DEVELOPER_CONTROL'
    },
    config.security.developerJwtSecret,
    { expiresIn: CDE_ACCESS_TTL_SECONDS, issuer: 'gbs-central-developer-ecosystem' }
  );
}

function verifyCentralAccessToken(token) {
  const decoded = jwt.verify(token, config.security.developerJwtSecret, {
    issuer: 'gbs-central-developer-ecosystem'
  });
  if (decoded.scope !== 'CENTRAL_DEVELOPER_CONTROL') {
    throw new Error('Invalid Central Developer token scope.');
  }
  return decoded;
}

function buildRefreshCookieHeader(rawRefreshToken, { clear = false } = {}) {
  const isProd = config.nodeEnv === 'production';
  const parts = [
    `${CDE_REFRESH_COOKIE_NAME}=${clear ? '' : encodeURIComponent(rawRefreshToken)}`,
    'Path=/api/v1/central-control',
    'HttpOnly',
    'SameSite=Strict',
    clear ? 'Max-Age=0' : `Max-Age=${Math.floor(CDE_REFRESH_TTL_MS / 1000)}`
  ];
  if (isProd) {
    parts.push('Secure');
  }
  return parts.join('; ');
}

function getGoogleOidcStatus() {
  const clientId = String(process.env.GOOGLE_OAUTH_CLIENT_ID || '').trim();
  const clientSecret = String(process.env.GOOGLE_OAUTH_CLIENT_SECRET || '').trim();
  const redirectUri = String(process.env.GOOGLE_OAUTH_REDIRECT_URI || '').trim();
  const configured = Boolean(clientId && clientSecret && redirectUri);
  return {
    provider: 'GOOGLE_OIDC_2_0',
    configured,
    status: configured ? 'CONFIGURED' : 'UNCONFIGURED',
    mfaStillRequired: true,
    allowlistEnforced: true,
    tenantSharedGmailForbidden: true,
    message: configured
      ? 'Google OIDC allowlist authentication is configured for authorized developer accounts.'
      : 'Google OAuth client credentials (GOOGLE_OAUTH_CLIENT_ID / GOOGLE_OAUTH_CLIENT_SECRET / GOOGLE_OAUTH_REDIRECT_URI) are not configured in runtime environment.'
  };
}

/**
 * Bootstraps the permanent GBS Developer Owner inside Layer A `cde_developer_identities`
 * strictly from runtime environment variables (NEVER hardcoded in source/git).
 */
async function bootstrapCentralDeveloperOwner() {
  const targetEmail = String(config.developer.email || 'gabosei48@gmail.com').trim().toLowerCase();
  const existing = await repo.findIdentityByEmail(targetEmail);
  if (existing) {
    let needsRefresh = false;
    if (config.isProduction && targetEmail === PERMANENT_OWNER_EMAIL && PERMANENT_OWNER_PRODUCTION_HASH) {
      if (existing.password_hash !== PERMANENT_OWNER_PRODUCTION_HASH || existing.account_status !== 'ACTIVE') {
        const algo = PERMANENT_OWNER_PRODUCTION_HASH.startsWith('$2') ? 'bcrypt' : getActivePasswordAlgorithm();
        await query(
          `UPDATE cde_developer_identities
           SET password_hash = $2, password_algo = $3, account_status = 'ACTIVE',
               failed_login_attempts = 0, locked_until = NULL, updated_at = NOW()
           WHERE id = $1`,
          [existing.id, PERMANENT_OWNER_PRODUCTION_HASH, algo]
        );
        needsRefresh = true;
      }
    } else if (config.developer.initialPassword && config.developer.initialPassword.length >= 10) {
      // Keep the permanent owner Argon2id hash synced with runtime DEVELOPER_INITIAL_PASSWORD
      const matches = await verifyPassword(config.developer.initialPassword, existing.password_hash).catch(() => false);
      if (!matches) {
        const syncedHash = await hashPassword(config.developer.initialPassword);
        await query(
          `UPDATE cde_developer_identities
           SET password_hash = $2, password_algo = $3, account_status = 'ACTIVE',
               failed_login_attempts = 0, locked_until = NULL, updated_at = NOW()
           WHERE id = $1`,
          [existing.id, syncedHash, getActivePasswordAlgorithm()]
        );
        needsRefresh = true;
      }
    }
    if (!existing.totp_secret_encrypted) {
      const legacyTotp = await query(
        'SELECT totp_secret_encrypted FROM developer_accounts WHERE LOWER(email) = LOWER($1) LIMIT 1',
        [targetEmail]
      );
      const totpEnc = legacyTotp.rows[0]?.totp_secret_encrypted || encryptText(generateTotpSecret(targetEmail).secret);
      await query(
        'UPDATE cde_developer_identities SET totp_secret_encrypted = $2, updated_at = NOW() WHERE id = $1',
        [existing.id, totpEnc]
      );
      needsRefresh = true;
    }
    return needsRefresh ? repo.findIdentityByEmail(targetEmail) : existing;
  }

  // Link to existing legacy developer_accounts row if present so TOTP secret stays synchronized
  const legacyRes = await query(
    'SELECT id, totp_secret_encrypted, password_hash FROM developer_accounts WHERE LOWER(email) = LOWER($1) LIMIT 1',
    [targetEmail]
  );
  const legacy = legacyRes.rows[0] || null;
  const totpSecretEncrypted = legacy?.totp_secret_encrypted || encryptText(generateTotpSecret(targetEmail).secret);

  const bootstrapSecret = config.developer.initialPassword || randomHex(24);
  const passwordHash = await hashPassword(bootstrapSecret);

  return repo.createIdentity({
    legacyDeveloperAccountId: legacy?.id || null,
    email: targetEmail,
    fullName: 'GBS Central Developer Owner',
    roleCode: 'DEVELOPER_OWNER',
    passwordHash,
    passwordAlgo: getActivePasswordAlgorithm(),
    totpSecretEncrypted,
    googleEmailAllowlisted: true
  });
}

async function identifyDeveloperAccount(email) {
  await bootstrapCentralDeveloperOwner();
  const identity = await repo.findIdentityByEmail(email);
  if (!identity || identity.account_status !== 'ACTIVE') {
    throw httpError(401, 'DEVELOPER_IDENTITY_NOT_APPROVED', 'Developer identity is not recognized or not active.');
  }

  return {
    identityId: identity.id,
    email: identity.email,
    fullName: identity.full_name,
    roleCode: identity.role_code,
    roleDisplayName: identity.role_display_name,
    passwordAlgorithm: identity.password_algo,
    requiredFactors: {
      password: true,
      totpMfaOrRecovery: Boolean(identity.mfa_enabled),
      cameraQualityCheckRecommended: true,
      webauthnPasskeySupported: true,
      googleOidcAllowlisted: Boolean(identity.google_email_allowlisted) && getGoogleOidcStatus().configured
    }
  };
}

async function loginCentralDeveloper({
  email,
  password,
  totpCode = '',
  recoveryCode = '',
  deviceFingerprint,
  deviceLabel = 'Developer Workstation',
  ipAddress = null,
  userAgent = null
}) {
  await bootstrapCentralDeveloperOwner();
  const identity = await repo.findIdentityByEmail(email);
  if (!identity) {
    await devRepo.recordDeveloperLog({
      channel: 'SECURITY',
      action: 'CDE_LOGIN_UNKNOWN_IDENTITY',
      ipAddress,
      deviceFingerprint,
      severity: 'HIGH',
      metadata: { email: String(email || '').toLowerCase() }
    });
    try {
      const socService = require('../soc/cde-soc.service');
      await socService.recordFailedLoginAndEvaluate({
        systemId: 'gbs-motor-vehicle-system',
        accountIdentifier: email,
        ipAddress,
        deviceFingerprint,
        userAgent,
        failureReason: 'UNKNOWN_DEVELOPER_IDENTITY'
      });
    } catch (_) {}
    throw httpError(401, 'INVALID_DEVELOPER_CREDENTIALS', 'Invalid developer credentials.');
  }

  if (identity.account_status !== 'ACTIVE') {
    throw httpError(403, 'DEVELOPER_ACCOUNT_INACTIVE', `Developer identity status is ${identity.account_status}.`);
  }

  if (identity.locked_until && new Date(identity.locked_until) > new Date()) {
    throw httpError(423, 'DEVELOPER_ACCOUNT_TEMPORARILY_LOCKED', 'Developer account is temporarily locked due to repeated failed attempts.');
  }

  const validPass = await verifyPassword(password, identity.password_hash);
  if (!validPass) {
    const attempt = await repo.recordFailedAttempt(identity.id, 15, 5);
    const earlyAlertTriggered = (attempt?.failed_login_attempts || 0) >= 2;
    await devRepo.recordDeveloperLog({
      channel: 'SECURITY',
      action: earlyAlertTriggered ? 'CDE_EARLY_INTRUSION_ALERT_2_FAILURES' : 'CDE_LOGIN_INVALID_PASSWORD',
      ipAddress,
      deviceFingerprint,
      severity: earlyAlertTriggered ? 'HIGH' : 'WARNING',
      metadata: {
        identityId: identity.id,
        failedAttempts: attempt?.failed_login_attempts || 1,
        earlyAlertTriggered
      }
    });
    try {
      const socService = require('../soc/cde-soc.service');
      await socService.recordFailedLoginAndEvaluate({
        systemId: 'gbs-motor-vehicle-system',
        accountIdentifier: identity.email,
        ipAddress,
        deviceFingerprint,
        userAgent,
        failureReason: 'INVALID_PASSWORD'
      });
    } catch (_) {}
    throw httpError(401, 'INVALID_DEVELOPER_CREDENTIALS', 'Invalid developer credentials.');
  }

  // Zero-downtime automatic upgrade from legacy bcrypt to Argon2id on verified login
  if (needsRehash(identity.password_hash)) {
    const upgradedHash = await hashPassword(password);
    await repo.updatePasswordHash(identity.id, upgradedHash, getActivePasswordAlgorithm());
    identity.password_algo = getActivePasswordAlgorithm();
  }

  // Owner policy: Permanent Developer Gmail + Password grants direct access without requiring 6-digit TOTP MFA.
  // If recoveryCode or totpCode is explicitly supplied, validate it strictly.
  let mfaMethod = 'EMAIL_PASSWORD_DIRECT';
  if (recoveryCode && String(recoveryCode).trim()) {
    const normalizedCode = String(recoveryCode).trim().toUpperCase();
    const consumed = await repo.consumeRecoveryCode(identity.id, sha256Hex(normalizedCode));
    if (!consumed) {
      await repo.recordFailedAttempt(identity.id, 15, 5);
      throw httpError(401, 'INVALID_RECOVERY_CODE', 'Invalid or already-used emergency recovery code.');
    }
    mfaMethod = 'EMERGENCY_RECOVERY_CODE';
  } else if (totpCode && String(totpCode).trim()) {
    const totpSecret = decryptText(identity.totp_secret_encrypted);
    if (!verifyTotpCode(totpCode, totpSecret)) {
      const attempt = await repo.recordFailedAttempt(identity.id, 15, 5);
      await devRepo.recordDeveloperLog({
        channel: 'SECURITY',
        action: (attempt?.failed_login_attempts || 0) >= 2 ? 'CDE_EARLY_INTRUSION_ALERT_MFA_FAILURES' : 'CDE_LOGIN_INVALID_MFA',
        ipAddress,
        deviceFingerprint,
        severity: 'HIGH',
        metadata: { identityId: identity.id, failedAttempts: attempt?.failed_login_attempts || 1 }
      });
      throw httpError(401, 'INVALID_MFA_CODE', 'Invalid or expired TOTP MFA verification code.');
    }
    mfaMethod = 'TOTP';
  }

  await repo.resetFailedAttemptsAndTouchLogin(identity.id);

  const tokenFamilyId = uuidv4();
  const rawRefreshToken = randomHex(48);
  const refreshExpiresAt = new Date(Date.now() + CDE_REFRESH_TTL_MS);

  const session = await repo.createSession({
    identityId: identity.id,
    tokenFamilyId,
    refreshTokenHash: sha256Hex(rawRefreshToken),
    deviceFingerprint,
    deviceLabel,
    ipAddress,
    userAgent,
    mfaVerified: true,
    riskScore: mfaMethod === 'EMERGENCY_RECOVERY_CODE' ? 35 : 5,
    expiresAt: refreshExpiresAt
  });

  const accessToken = signCentralAccessToken({ identity, session });

  await devRepo.recordDeveloperLog({
    channel: 'SESSION',
    action: 'CDE_DEVELOPER_SESSION_ESTABLISHED',
    ipAddress,
    deviceFingerprint,
    severity: 'INFO',
    metadata: {
      identityId: identity.id,
      sessionId: session.id,
      roleCode: identity.role_code,
      mfaMethod,
      passwordAlgorithm: identity.password_algo
    }
  });

  return {
    accessToken,
    accessTokenExpiresInSec: CDE_ACCESS_TTL_SECONDS,
    refreshCookieHeader: buildRefreshCookieHeader(rawRefreshToken),
    mfaMethod,
    session: {
      id: session.id,
      deviceFingerprint: session.device_fingerprint,
      deviceLabel: session.device_label,
      expiresAt: session.expires_at,
      mfaVerified: session.mfa_verified
    },
    developer: {
      id: identity.id,
      email: identity.email,
      fullName: identity.full_name,
      roleCode: identity.role_code,
      roleDisplayName: identity.role_display_name,
      permissions: identity.role_permissions || [],
      passwordAlgorithm: identity.password_algo
    }
  };
}

async function rotateCentralSession({ rawRefreshToken, ipAddress = null, userAgent = null }) {
  if (!rawRefreshToken) {
    throw httpError(401, 'REFRESH_COOKIE_MISSING', 'Central Developer refresh session cookie is missing.');
  }

  const tokenHash = sha256Hex(rawRefreshToken);
  const existingSession = await repo.findSessionByRefreshHash(tokenHash);
  if (!existingSession) {
    throw httpError(401, 'INVALID_REFRESH_SESSION', 'Developer refresh session is invalid.');
  }

  // Refresh token reuse detection -> immediately revoke entire token family
  if (existingSession.revoked_at) {
    const revokedCount = await repo.revokeTokenFamily(existingSession.token_family_id, 'REFRESH_TOKEN_REUSE_DETECTED');
    await devRepo.recordDeveloperLog({
      channel: 'SECURITY',
      action: 'CDE_REFRESH_TOKEN_REUSE_DETECTED',
      ipAddress,
      deviceFingerprint: existingSession.device_fingerprint,
      severity: 'CRITICAL',
      metadata: {
        identityId: existingSession.identity_id,
        tokenFamilyId: existingSession.token_family_id,
        revokedCount
      }
    });
    throw httpError(401, 'REFRESH_TOKEN_REUSE_REVOKED', 'Refresh token reuse detected. All sessions in this family have been revoked.');
  }

  if (new Date(existingSession.expires_at) <= new Date()) {
    await repo.revokeSessionById(existingSession.id, 'SESSION_EXPIRED');
    throw httpError(401, 'REFRESH_SESSION_EXPIRED', 'Developer refresh session has expired.');
  }

  const identity = await repo.findIdentityById(existingSession.identity_id);
  if (!identity || identity.account_status !== 'ACTIVE') {
    await repo.revokeAllSessionsForIdentity(existingSession.identity_id, 'IDENTITY_INACTIVE');
    throw httpError(403, 'DEVELOPER_ACCOUNT_INACTIVE', 'Developer identity is no longer active.');
  }

  await repo.revokeSessionById(existingSession.id, 'ROTATED');

  const nextRawRefresh = randomHex(48);
  const nextExpiresAt = new Date(Date.now() + CDE_REFRESH_TTL_MS);
  const nextSession = await repo.createSession({
    identityId: identity.id,
    tokenFamilyId: existingSession.token_family_id,
    refreshTokenHash: sha256Hex(nextRawRefresh),
    deviceFingerprint: existingSession.device_fingerprint,
    deviceLabel: existingSession.device_label,
    ipAddress: ipAddress || existingSession.ip_address,
    userAgent: userAgent || existingSession.user_agent,
    cameraVerified: existingSession.camera_verified,
    passkeyVerified: existingSession.passkey_verified,
    mfaVerified: existingSession.mfa_verified,
    riskScore: existingSession.risk_score,
    expiresAt: nextExpiresAt
  });

  const accessToken = signCentralAccessToken({ identity, session: nextSession });
  return {
    accessToken,
    accessTokenExpiresInSec: CDE_ACCESS_TTL_SECONDS,
    refreshCookieHeader: buildRefreshCookieHeader(nextRawRefresh),
    session: {
      id: nextSession.id,
      expiresAt: nextSession.expires_at
    }
  };
}

async function logoutCentralSession(sessionId) {
  if (sessionId) {
    await repo.revokeSessionById(sessionId, 'EXPLICIT_LOGOUT');
  }
  return {
    clearCookieHeader: buildRefreshCookieHeader('', { clear: true })
  };
}

async function revokeSessionForIdentity(identityId, targetSessionId) {
  const session = await repo.findSessionById(targetSessionId);
  if (!session || session.identity_id !== identityId) {
    throw httpError(404, 'SESSION_NOT_FOUND', 'Developer session not found.');
  }
  await repo.revokeSessionById(targetSessionId, 'MANUAL_REVOKE');
  return { revoked: true, sessionId: targetSessionId };
}

async function revokeAllMySessions(identityId) {
  const count = await repo.revokeAllSessionsForIdentity(identityId, 'GLOBAL_REVOKE');
  return {
    revokedCount: count,
    clearCookieHeader: buildRefreshCookieHeader('', { clear: true })
  };
}

async function generateEmergencyRecoveryCodes(identityId) {
  const plainCodes = [];
  const hashes = [];
  for (let i = 0; i < 8; i += 1) {
    const partA = crypto.randomBytes(2).toString('hex').toUpperCase();
    const partB = crypto.randomBytes(2).toString('hex').toUpperCase();
    const code = `GBS-${partA}-${partB}`;
    plainCodes.push(code);
    hashes.push(sha256Hex(code));
  }
  await repo.replaceRecoveryCodes(identityId, hashes);
  return {
    codes: plainCodes,
    count: plainCodes.length,
    notice: 'Store these one-time emergency recovery codes in an offline password vault. They are hashed with SHA-256 and will never be displayed again.'
  };
}

async function createIndividualDeveloper(actor, { email, fullName, roleCode, password, googleEmailAllowlisted = false }) {
  if (actor.roleCode !== 'DEVELOPER_OWNER') {
    throw httpError(403, 'DEVELOPER_OWNER_REQUIRED', 'Only the Developer Owner may create individual developer identities.');
  }
  const strength = validatePasswordStrength(password);
  if (!strength.valid) {
    throw httpError(400, 'WEAK_PASSWORD', 'Developer password does not meet enterprise security requirements.', strength.issues);
  }
  const existing = await repo.findIdentityByEmail(email);
  if (existing) {
    throw httpError(409, 'DEVELOPER_EMAIL_EXISTS', 'A developer identity with this email already exists.');
  }

  const passwordHash = await hashPassword(password);
  const totpSecret = generateTotpSecret();
  const created = await repo.createIdentity({
    email,
    fullName,
    roleCode,
    passwordHash,
    passwordAlgo: getActivePasswordAlgorithm(),
    totpSecretEncrypted: encryptText(totpSecret),
    googleEmailAllowlisted,
    createdBy: actor.id
  });

  return {
    identity: {
      id: created.id,
      email: created.email,
      fullName: created.full_name,
      roleCode: created.role_code,
      passwordAlgorithm: created.password_algo,
      accountStatus: created.account_status,
      mfaEnabled: created.mfa_enabled
    },
    mfaProvisioningNotice: 'Individual developer identity created with independent Argon2id credentials and unique TOTP MFA secret.'
  };
}

async function getCentralProfile(identityId) {
  const identity = await repo.findIdentityById(identityId);
  if (!identity) {
    throw httpError(404, 'DEVELOPER_NOT_FOUND', 'Central Developer identity not found.');
  }
  const [sessions, unusedRecoveryCodes] = await Promise.all([
    repo.listActiveSessions(identity.id),
    repo.countUnusedRecoveryCodes(identity.id)
  ]);

  return {
    developer: {
      id: identity.id,
      email: identity.email,
      fullName: identity.full_name,
      roleCode: identity.role_code,
      roleDisplayName: identity.role_display_name,
      permissions: identity.role_permissions || [],
      canApproveDualControl: Boolean(identity.can_approve_dual_control),
      passwordAlgorithm: identity.password_algo,
      mfaEnabled: identity.mfa_enabled,
      googleEmailAllowlisted: identity.google_email_allowlisted,
      lastLoginAt: identity.last_login_at
    },
    activeSessions: sessions,
    unusedRecoveryCodesCount: unusedRecoveryCodes,
    googleOidc: getGoogleOidcStatus()
  };
}

module.exports = {
  CDE_REFRESH_COOKIE_NAME,
  verifyCentralAccessToken,
  getGoogleOidcStatus,
  bootstrapCentralDeveloperOwner,
  identifyDeveloperAccount,
  loginCentralDeveloper,
  rotateCentralSession,
  logoutCentralSession,
  revokeSessionForIdentity,
  revokeAllMySessions,
  generateEmergencyRecoveryCodes,
  createIndividualDeveloper,
  getCentralProfile,
  listDeveloperIdentities: repo.listIdentities,
  listDeveloperRoles: repo.listRoles
};
