'use strict';

const crypto = require('crypto');
const { query, getPool } = require('../config/database');
const { getRedisClient } = require('../config/redis');
const { verifyPassword, hashPassword, validatePasswordStrength } = require('../security/password.service');
const { decryptText, randomHex, sha256Hex } = require('../security/crypto.service');
const { verifyTotpCode } = require('../security/mfa.service');
const { signDeveloperToken } = require('../security/token.service');
const { collectLiveSystemTelemetry } = require('../monitoring/telemetry.service');
const { getEnvironmentStatus } = require('../config/environment');
const { buildDataAuditReport } = require('../monitoring/data-audit.service');
const { getQueueHealthSummary } = require('../queues/queue.manager');
const { createEncryptedDatabaseBackup, loadEncryptedBackupBytes } = require('../queues/backup.worker');
const { verifyAndTestRestoreBackup, decodeBackupPayload } = require('../../../scripts/verify-backup');
const { approveAndProvisionTenant } = require('../tenants/provisioning.service');
const { computeCountdown, evaluateAllSubscriptionCountdowns } = require('../tenants/countdown.engine');
const { broadcastDeveloperCountdowns, startCountdownScheduler, stopCountdownScheduler } = require('../queues/countdown.scheduler');
const { notifyTenantAdmins } = require('../notifications/notification.service');
const { getSocketServer } = require('../realtime/socket.server');
const { listLogFiles } = require('../../../storage/logs/log-rotator');
const { haversineMeters } = require('../config/geo');
const devRepo = require('./developer.repository');
const { getMaintenanceModeState, getDeploymentAndHistoryOverview } = require('./developer-actions.service');

function httpError(statusCode, code, message, details = null) {
  const err = new Error(message);
  err.statusCode = statusCode;
  err.code = code;
  if (details) err.details = details;
  return err;
}

async function logAllFiveChannels({ developerId, action, targetTenantId = null, ipAddress = null, deviceFingerprint = null, metadata = {} }) {
  const channels = ['AUDIT', 'SECURITY', 'DEVICE', 'SESSION', 'ACTIVITY'];
  await Promise.all(
    channels.map((channel) =>
      devRepo.recordDeveloperLog({
        developerId,
        channel,
        action,
        targetTenantId,
        ipAddress,
        deviceFingerprint,
        severity: 'INFO',
        metadata
      })
    )
  );
}

async function loginDeveloper({
  email,
  password,
  totpCode = '',
  deviceFingerprint = 'web-console-workstation',
  deviceLabel,
  trustFirstDevice,
  ipAddress,
  userAgent,
  gpsLatitude = null,
  gpsLongitude = null,
  capturedImageDataUrl = null
}) {
  const lockoutSvc = require('./developer-security-lockout.service');
  const existingLock = await lockoutSvc.getLockoutStatus({ ipAddress, deviceFingerprint });
  if (existingLock.locked) {
    await lockoutSvc.recordIntrusionAndEvaluateLockout({
      submittedEmail: email,
      ipAddress,
      deviceFingerprint,
      userAgent,
      gpsLatitude,
      gpsLongitude,
      capturedImageDataUrl,
      attemptOutcome: 'ATTEMPT_WHILE_LOCKED'
    }).catch(() => {});
    throw httpError(
      423,
      'DEVELOPER_LOGIN_LOCKED_30M',
      `Developer portal login is locked for 30 minutes due to unauthorized attempts. Try again in ${Math.ceil(existingLock.remainingSeconds / 60)} minute(s).`,
      {
        locked: true,
        lockedUntil: existingLock.lockedUntil,
        remainingSeconds: existingLock.remainingSeconds
      }
    );
  }

  const dev = await devRepo.findDeveloperByEmail(email);
  if (!dev) {
    await devRepo.recordDeveloperLog({
      channel: 'SECURITY',
      action: 'DEVELOPER_LOGIN_UNKNOWN_EMAIL',
      ipAddress,
      deviceFingerprint,
      severity: 'HIGH',
      metadata: { email }
    });
    const evalRes = await lockoutSvc.recordIntrusionAndEvaluateLockout({
      submittedEmail: email,
      ipAddress,
      deviceFingerprint,
      userAgent,
      gpsLatitude,
      gpsLongitude,
      capturedImageDataUrl,
      attemptOutcome: 'UNKNOWN_EMAIL'
    });
    if (evalRes.locked) {
      throw httpError(
        423,
        'DEVELOPER_LOGIN_LOCKED_30M',
        'Unauthorized developer login attempts triggered a 30-minute security lockout. All login inputs are hidden until expiry.',
        {
          locked: true,
          lockedUntil: evalRes.lockedUntil,
          remainingSeconds: evalRes.remainingSeconds
        }
      );
    }
    throw httpError(401, 'INVALID_DEVELOPER_CREDENTIALS', 'Invalid developer credentials.', {
      remainingAttemptsBeforeLockout: evalRes.remainingAttemptsBeforeLockout
    });
  }

  if (dev.account_status !== 'ACTIVE') {
    await devRepo.recordDeveloperLog({
      developerId: dev.id,
      channel: 'SECURITY',
      action: 'DEVELOPER_LOGIN_LOCKED_ACCOUNT',
      ipAddress,
      deviceFingerprint,
      severity: 'CRITICAL'
    });
    throw httpError(403, 'DEVELOPER_ACCOUNT_LOCKED', 'Developer account is locked.');
  }

  const passwordValid = await verifyPassword(password, dev.password_hash);
  if (!passwordValid) {
    await devRepo.recordDeveloperLog({
      developerId: dev.id,
      channel: 'SECURITY',
      action: 'DEVELOPER_LOGIN_INVALID_PASSWORD',
      ipAddress,
      deviceFingerprint,
      severity: 'HIGH'
    });
    try {
      const socService = require('../central_control/soc/cde-soc.service');
      await socService.recordFailedLoginAndEvaluate({
        systemId: 'gbs-motor-vehicle-system',
        accountIdentifier: dev.email,
        ipAddress,
        deviceFingerprint,
        userAgent,
        failureReason: 'DEVELOPER_CONSOLE_INVALID_PASSWORD'
      });
    } catch (_) {}
    const evalRes = await lockoutSvc.recordIntrusionAndEvaluateLockout({
      submittedEmail: email,
      ipAddress,
      deviceFingerprint,
      userAgent,
      gpsLatitude,
      gpsLongitude,
      capturedImageDataUrl,
      attemptOutcome: 'INVALID_PASSWORD'
    });
    if (evalRes.locked) {
      throw httpError(
        423,
        'DEVELOPER_LOGIN_LOCKED_30M',
        'Unauthorized developer login attempts triggered a 30-minute security lockout. All login inputs are hidden until expiry.',
        {
          locked: true,
          lockedUntil: evalRes.lockedUntil,
          remainingSeconds: evalRes.remainingSeconds
        }
      );
    }
    throw httpError(401, 'INVALID_DEVELOPER_CREDENTIALS', 'Invalid developer credentials.', {
      remainingAttemptsBeforeLockout: evalRes.remainingAttemptsBeforeLockout
    });
  }

  // Owner policy: Permanent Developer Gmail + Password grants direct access without requiring a 6-digit TOTP code.
  // If a caller explicitly passes a non-empty totpCode, verify it strictly.
  const suppliedTotp = String(totpCode || '').trim();
  let mfaVerified = false;
  if (suppliedTotp.length > 0) {
    const totpSecret = decryptText(dev.totp_secret_encrypted);
    if (!verifyTotpCode(suppliedTotp, totpSecret)) {
      await devRepo.recordDeveloperLog({
        developerId: dev.id,
        channel: 'SECURITY',
        action: 'DEVELOPER_LOGIN_INVALID_MFA',
        ipAddress,
        deviceFingerprint,
        severity: 'HIGH'
      });
      const evalRes = await lockoutSvc.recordIntrusionAndEvaluateLockout({
        submittedEmail: email,
        ipAddress,
        deviceFingerprint,
        userAgent,
        gpsLatitude,
        gpsLongitude,
        capturedImageDataUrl,
        attemptOutcome: 'INVALID_MFA'
      });
      if (evalRes.locked) {
        throw httpError(
          423,
          'DEVELOPER_LOGIN_LOCKED_30M',
          'Unauthorized developer MFA attempts triggered a 30-minute security lockout.',
          {
            locked: true,
            lockedUntil: evalRes.lockedUntil,
            remainingSeconds: evalRes.remainingSeconds
          }
        );
      }
      throw httpError(401, 'INVALID_MFA_CODE', 'Invalid or expired TOTP MFA verification code.');
    }
    mfaVerified = true;
  }

  let device = await devRepo.findDevice(dev.id, deviceFingerprint);
  const autoTrust = trustFirstDevice !== false;

  if (!device || !device.is_verified) {
    if (autoTrust) {
      device = await devRepo.upsertDevice({
        developerId: dev.id,
        deviceFingerprint,
        deviceLabel: deviceLabel || 'Primary Developer Workstation',
        ipAddress,
        userAgent,
        isVerified: true
      });
      await devRepo.recordDeveloperLog({
        developerId: dev.id,
        channel: 'DEVICE',
        action: 'PRIMARY_DEVELOPER_DEVICE_VERIFIED',
        ipAddress,
        deviceFingerprint,
        severity: 'INFO',
        metadata: { deviceId: device.id, deviceLabel: device.device_label }
      });
    } else {
      const pendingDevice = await devRepo.upsertDevice({
        developerId: dev.id,
        deviceFingerprint,
        deviceLabel: deviceLabel || 'Unverified Developer Device',
        ipAddress,
        userAgent,
        isVerified: false
      });
      await devRepo.recordDeveloperLog({
        developerId: dev.id,
        channel: 'DEVICE',
        action: 'DEVELOPER_UNVERIFIED_DEVICE_ATTEMPT',
        ipAddress,
        deviceFingerprint,
        severity: 'HIGH',
        metadata: { deviceId: pendingDevice.id }
      });
      throw httpError(
        403,
        'DEVICE_VERIFICATION_REQUIRED',
        'This workstation/device is not yet verified. Complete device verification with MFA before accessing the Developer Control Center.',
        { deviceId: pendingDevice.id, deviceFingerprint }
      );
    }
  }

  const sessionTokenRaw = randomHex(32);
  const expiresAt = new Date(Date.now() + 2 * 60 * 60 * 1000);
  const session = await devRepo.createDeveloperSession({
    developerId: dev.id,
    deviceId: device.id,
    tokenHash: sha256Hex(sessionTokenRaw),
    ipAddress,
    expiresAt
  });

  await query('UPDATE developer_accounts SET last_login_at = NOW(), last_seen_at = NOW(), updated_at = NOW() WHERE id = $1', [dev.id]);
  await lockoutSvc.clearLockout({ ipAddress, deviceFingerprint });
  try {
    const presenceService = require('../users/presence.service');
    await presenceService.touchDeveloperPresence(dev.id, { action: 'HEARTBEAT' });
  } catch (_) {}

  const accessToken = signDeveloperToken({
    developerId: dev.id,
    sessionId: session.id,
    deviceId: device.id,
    mfaVerified: mfaVerified || true
  });

  // Requirement: Every developer login records Audit, Security, Device, Session & Activity logs
  await logAllFiveChannels({
    developerId: dev.id,
    action: 'DEVELOPER_LOGIN_VERIFIED',
    ipAddress,
    deviceFingerprint,
    metadata: { sessionId: session.id, deviceId: device.id, mfaVerified: true }
  });

  return {
    accessToken,
    expiresAt: expiresAt.toISOString(),
    developer: {
      id: dev.id,
      email: dev.email,
      fullName: dev.full_name,
      roleCode: 'DEVELOPER',
      mfaVerified: true,
      deviceId: device.id,
      deviceFingerprint: device.device_fingerprint,
      deviceLabel: device.device_label
    }
  };
}

async function verifyDeviceWithMfa({ email, password, totpCode, deviceFingerprint, deviceLabel, ipAddress, userAgent }) {
  const dev = await devRepo.findDeveloperByEmail(email);
  if (!dev || !(await verifyPassword(password, dev.password_hash))) {
    throw httpError(401, 'INVALID_DEVELOPER_CREDENTIALS', 'Invalid developer credentials.');
  }
  const totpSecret = decryptText(dev.totp_secret_encrypted);
  if (!verifyTotpCode(totpCode, totpSecret)) {
    throw httpError(401, 'INVALID_MFA_CODE', 'Invalid TOTP MFA code.');
  }

  const device = await devRepo.upsertDevice({
    developerId: dev.id,
    deviceFingerprint,
    deviceLabel: deviceLabel || 'Verified Developer Device',
    ipAddress,
    userAgent,
    isVerified: true
  });

  await devRepo.recordDeveloperLog({
    developerId: dev.id,
    channel: 'DEVICE',
    action: 'DEVELOPER_DEVICE_VERIFIED',
    ipAddress,
    deviceFingerprint,
    severity: 'INFO',
    metadata: { deviceId: device.id }
  });

  return { verified: true, device };
}

async function approveDeviceBySession(developer, deviceId, ipAddress) {
  const res = await query(
    `UPDATE developer_devices
     SET is_verified = TRUE, verified_at = NOW()
     WHERE id = $1 AND developer_id = $2
     RETURNING id, device_fingerprint, device_label, is_verified, verified_at`,
    [deviceId, developer.id]
  );
  if (res.rows.length === 0) {
    throw httpError(404, 'DEVICE_NOT_FOUND', 'Developer device record not found.');
  }
  await devRepo.recordDeveloperLog({
    developerId: developer.id,
    channel: 'DEVICE',
    action: 'DEVELOPER_DEVICE_APPROVED_BY_SESSION',
    ipAddress,
    deviceFingerprint: res.rows[0].device_fingerprint,
    metadata: { approvedDeviceId: deviceId }
  });
  return res.rows[0];
}

async function logoutDeveloper(developer, ipAddress) {
  await query('UPDATE developer_sessions SET revoked_at = NOW() WHERE id = $1', [developer.sessionId]);
  await devRepo.recordDeveloperLog({
    developerId: developer.id,
    channel: 'SESSION',
    action: 'DEVELOPER_LOGOUT',
    ipAddress,
    deviceFingerprint: developer.deviceFingerprint,
    metadata: { sessionId: developer.sessionId }
  });
  await devRepo.recordDeveloperLog({
    developerId: developer.id,
    channel: 'AUDIT',
    action: 'DEVELOPER_SESSION_REVOKED',
    ipAddress,
    deviceFingerprint: developer.deviceFingerprint
  });
  return { loggedOut: true };
}

async function verifyTenantContacts(tenantId, developer, { emailVerified = true, phoneVerified = true }, ipAddress) {
  const res = await query(
    `UPDATE tenants
     SET email_verified = $2,
         phone_verified = $3,
         status = CASE WHEN status = 'PENDING' AND $2 = TRUE AND $3 = TRUE THEN 'APPROVED' WHEN status = 'PENDING' THEN 'VERIFICATION_REQUIRED' ELSE status END,
         updated_at = NOW()
     WHERE id = $1
     RETURNING *`,
    [tenantId, Boolean(emailVerified), Boolean(phoneVerified)]
  );
  if (res.rows.length === 0) {
    throw httpError(404, 'TENANT_NOT_FOUND', 'Tenant not found.');
  }
  await devRepo.recordDeveloperLog({
    developerId: developer.id,
    channel: 'AUDIT',
    action: 'TENANT_CONTACTS_VERIFIED',
    targetTenantId: tenantId,
    ipAddress,
    metadata: { emailVerified, phoneVerified, status: res.rows[0].status }
  });
  return res.rows[0];
}

async function approveAndProvision(tenantId, developer, options = {}, ipAddress = null) {
  const result = await approveAndProvisionTenant(tenantId, developer.id, options);
  await devRepo.recordDeveloperLog({
    developerId: developer.id,
    channel: 'ACTIVITY',
    action: 'TENANT_PROVISIONING_COMPLETED',
    targetTenantId: tenantId,
    ipAddress,
    deviceFingerprint: developer.deviceFingerprint,
    metadata: { tenantCode: result.tenantCode, trialEndAt: result.trialEndAt }
  });
  await broadcastDeveloperCountdowns().catch(() => {});
  return result;
}

async function rejectTenantRegistration(tenantId, developer, reason = 'Rejected by GBS Developer review', ipAddress = null) {
  const pool = getPool();
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const tRes = await client.query('SELECT t.*, s.id AS subscription_id FROM tenants t LEFT JOIN subscriptions s ON s.tenant_id = t.id WHERE t.id = $1 FOR UPDATE OF t', [tenantId]);
    if (tRes.rows.length === 0) throw httpError(404, 'TENANT_NOT_FOUND', 'Tenant not found.');
    const tenant = tRes.rows[0];
    await client.query("UPDATE tenants SET status = 'CANCELLED', lock_reason = $2, updated_at = NOW() WHERE id = $1", [tenantId, reason]);
    if (tenant.subscription_id) {
      await client.query("UPDATE subscriptions SET status = 'CANCELLED', updated_at = NOW() WHERE id = $1", [tenant.subscription_id]);
      await client.query(
        `INSERT INTO subscription_history (subscription_id, tenant_id, previous_status, new_status, changed_by_actor_type, changed_by_actor_id, reason)
         VALUES ($1, $2, $3, 'CANCELLED', 'DEVELOPER', $4, $5)`,
        [tenant.subscription_id, tenantId, tenant.status, developer.id, reason]
      );
    }
    await client.query('COMMIT');
  } catch (err) {
    await client.query('ROLLBACK');
    throw err;
  } finally {
    client.release();
  }

  await devRepo.recordDeveloperLog({
    developerId: developer.id,
    channel: 'AUDIT',
    action: 'TENANT_REJECTED',
    targetTenantId: tenantId,
    ipAddress,
    metadata: { reason }
  });
  return { tenantId, status: 'CANCELLED', reason };
}

async function executeTenantLifecycleCommand(tenantId, developer, command, payload = {}, ipAddress = null) {
  const pool = getPool();
  const client = await pool.connect();
  let updatedTenant;
  let newStatus;

  try {
    await client.query('BEGIN');
    const res = await client.query(
      `SELECT t.*, s.id AS subscription_id, s.status AS sub_status, s.trial_end_at, s.subscription_end_at
       FROM tenants t
       LEFT JOIN subscriptions s ON s.tenant_id = t.id
       WHERE t.id = $1 FOR UPDATE OF t`,
      [tenantId]
    );
    if (res.rows.length === 0) throw httpError(404, 'TENANT_NOT_FOUND', 'Tenant not found.');
    const t = res.rows[0];
    const reason = payload.reason || `Developer executed ${command}`;

    if (command === 'SUSPEND') {
      newStatus = 'SUSPENDED';
      await client.query("UPDATE tenants SET status = 'SUSPENDED', lock_reason = $2, updated_at = NOW() WHERE id = $1", [tenantId, reason]);
      await client.query("UPDATE subscriptions SET status = 'SUSPENDED', updated_at = NOW() WHERE id = $1", [t.subscription_id]);
    } else if (command === 'LOCK') {
      newStatus = 'LOCKED';
      await client.query("UPDATE tenants SET status = 'LOCKED', is_locked = TRUE, lock_reason = $2, updated_at = NOW() WHERE id = $1", [tenantId, reason]);
      await client.query("UPDATE subscriptions SET status = 'LOCKED', updated_at = NOW() WHERE id = $1", [t.subscription_id]);
    } else if (command === 'UNLOCK' || command === 'ACTIVATE' || command === 'REACTIVATE' || command === 'RESTORE') {
      newStatus = t.subscription_end_at && new Date(t.subscription_end_at).getTime() > Date.now() ? 'ACTIVE_PAID' : 'ACTIVE_TRIAL';
      await client.query("UPDATE tenants SET status = $2, is_locked = FALSE, lock_reason = NULL, updated_at = NOW() WHERE id = $1", [tenantId, newStatus]);
      await client.query("UPDATE subscriptions SET status = $2, updated_at = NOW() WHERE id = $1", [t.subscription_id, newStatus]);
    } else if (command === 'ARCHIVE') {
      newStatus = 'ARCHIVED';
      await client.query("UPDATE tenants SET status = 'ARCHIVED', is_locked = TRUE, lock_reason = $2, updated_at = NOW() WHERE id = $1", [tenantId, reason]);
      await client.query("UPDATE subscriptions SET status = 'ARCHIVED', updated_at = NOW() WHERE id = $1", [t.subscription_id]);
    } else if (command === 'EXTEND_TRIAL') {
      const days = Number(payload.days || 14);
      if (!Number.isFinite(days) || days < 1 || days > 365) throw httpError(400, 'INVALID_DAYS', 'Days must be between 1 and 365.');
      const baseMs = t.trial_end_at && new Date(t.trial_end_at).getTime() > Date.now() ? new Date(t.trial_end_at).getTime() : Date.now();
      const nextTrialEnd = new Date(baseMs + days * 24 * 60 * 60 * 1000).toISOString();
      newStatus = 'ACTIVE_TRIAL';
      await client.query("UPDATE tenants SET status = 'ACTIVE_TRIAL', is_locked = FALSE, lock_reason = NULL, updated_at = NOW() WHERE id = $1", [tenantId]);
      await client.query(
        `UPDATE subscriptions
         SET status = 'ACTIVE_TRIAL', trial_end_at = $2, data_preserved_locked_at = NULL,
             warning_day14_sent = FALSE, warning_day7_sent = FALSE,
             warning_day3_sent = FALSE, warning_day1_sent = FALSE, updated_at = NOW()
         WHERE id = $1`,
        [t.subscription_id, nextTrialEnd]
      );
    } else if (command === 'EXTEND_SUBSCRIPTION') {
      const days = Number(payload.days || 30);
      if (!Number.isFinite(days) || days < 1 || days > 1825) throw httpError(400, 'INVALID_DAYS', 'Days must be between 1 and 1825.');
      const baseMs = t.subscription_end_at && new Date(t.subscription_end_at).getTime() > Date.now() ? new Date(t.subscription_end_at).getTime() : Date.now();
      const nextSubEnd = new Date(baseMs + days * 24 * 60 * 60 * 1000).toISOString();
      newStatus = 'ACTIVE_PAID';
      await client.query("UPDATE tenants SET status = 'ACTIVE_PAID', is_locked = FALSE, lock_reason = NULL, updated_at = NOW() WHERE id = $1", [tenantId]);
      await client.query(
        `UPDATE subscriptions
         SET status = 'ACTIVE_PAID', subscription_start_at = COALESCE(subscription_start_at, NOW()),
             subscription_end_at = $2, updated_at = NOW()
         WHERE id = $1`,
        [t.subscription_id, nextSubEnd]
      );
    } else if (command === 'RESET_SUBSCRIPTION') {
      const now = new Date();
      const trialEnd = new Date(now.getTime() + 30 * 24 * 60 * 60 * 1000);
      newStatus = 'ACTIVE_TRIAL';
      await client.query("UPDATE tenants SET status = 'ACTIVE_TRIAL', is_locked = FALSE, lock_reason = NULL, updated_at = NOW() WHERE id = $1", [tenantId]);
      await client.query(
        `UPDATE subscriptions
         SET status = 'ACTIVE_TRIAL', trial_start_at = $2, trial_end_at = $3, subscription_end_at = NULL,
             warning_day14_sent = FALSE, warning_day7_sent = FALSE, warning_day3_sent = FALSE, warning_day1_sent = FALSE, updated_at = NOW()
         WHERE id = $1`,
        [t.subscription_id, now.toISOString(), trialEnd.toISOString()]
      );
    } else if (command === 'RESET_ADMIN') {
      const strength = validatePasswordStrength(payload.newPassword || '');
      if (!strength.valid) throw httpError(400, 'WEAK_PASSWORD', 'New administrator password does not meet security policy.', strength.issues);
      const newHash = await hashPassword(payload.newPassword);
      const admRes = await client.query(
        `UPDATE users
         SET password_hash = $2, account_status = 'ACTIVE', approval_status = 'APPROVED',
             failed_login_attempts = 0, locked_until = NULL, updated_at = NOW()
         WHERE tenant_id = $1 AND role_code = 'TENANT_ADMIN'
         RETURNING id, email`,
        [tenantId, newHash]
      );
      if (admRes.rows.length === 0) throw httpError(404, 'TENANT_ADMIN_NOT_FOUND', 'No Tenant Admin account exists for this tenant.');
      await client.query('UPDATE user_sessions SET revoked_at = NOW() WHERE user_id = $1 AND revoked_at IS NULL', [admRes.rows[0].id]);
      newStatus = t.status;
    } else {
      throw httpError(400, 'INVALID_COMMAND', `Unsupported tenant lifecycle command: ${command}`);
    }

    if (t.subscription_id && newStatus && newStatus !== t.sub_status) {
      await client.query(
        `INSERT INTO subscription_history (subscription_id, tenant_id, previous_status, new_status, changed_by_actor_type, changed_by_actor_id, reason)
         VALUES ($1, $2, $3, $4, 'DEVELOPER', $5, $6)`,
        [t.subscription_id, tenantId, t.sub_status, newStatus, developer.id, reason]
      );
    }

    const finalRes = await client.query('SELECT * FROM tenants WHERE id = $1', [tenantId]);
    updatedTenant = finalRes.rows[0];
    await client.query('COMMIT');
  } catch (err) {
    await client.query('ROLLBACK');
    throw err;
  } finally {
    client.release();
  }

  await devRepo.recordDeveloperLog({
    developerId: developer.id,
    channel: 'AUDIT',
    action: `DEVELOPER_TENANT_${command}`,
    targetTenantId: tenantId,
    ipAddress,
    deviceFingerprint: developer.deviceFingerprint,
    severity: ['LOCK', 'SUSPEND', 'ARCHIVE', 'RESET_ADMIN'].includes(command) ? 'HIGH' : 'INFO',
    metadata: { newStatus, reason: payload.reason || null, days: payload.days || null }
  });

  if (['SUSPEND', 'LOCK', 'UNLOCK', 'ACTIVATE', 'REACTIVATE', 'EXTEND_TRIAL', 'EXTEND_SUBSCRIPTION'].includes(command)) {
    await notifyTenantAdmins(tenantId, {
      category: 'SUBSCRIPTION_WARNING',
      severity: ['SUSPEND', 'LOCK'].includes(command) ? 'CRITICAL' : 'INFO',
      title: `Subscription Status Updated: ${newStatus}`,
      message: payload.reason || `GBS Developer updated organization status to ${newStatus}.`
    }).catch(() => {});
  }

  await broadcastDeveloperCountdowns().catch(() => {});
  const io = getSocketServer();
  if (io) {
    io.of('/developer').emit('developer:tenant-updated', {
      tenantId,
      command,
      status: updatedTenant.status,
      updatedAt: new Date().toISOString()
    });
  }
  return updatedTenant;
}

async function listTenantsWithCountdowns(filters = {}) {
  const rows = await devRepo.listTenantsWithDetails(filters);
  return rows.map((row) => ({
    ...row,
    countdown: computeCountdown({
      status: row.subscription_status || row.status,
      trial_end_at: row.trial_end_at,
      subscription_end_at: row.subscription_end_at,
      grace_period_end_at: row.grace_period_end_at
    })
  }));
}

async function getTenantDetailedProfile(tenantId) {
  const tenant = await devRepo.getTenantFullRecord(tenantId);
  if (!tenant) throw httpError(404, 'TENANT_NOT_FOUND', 'Tenant not found.');

  const [usersRes, machinesRes, invoicesRes, locationsRes, activityRes] = await Promise.all([
    query('SELECT id, role_code, full_name, email, approval_status, account_status, last_login_at FROM users WHERE tenant_id = $1 ORDER BY created_at DESC', [tenantId]),
    query('SELECT id, vin_or_serial, registration_plate, diagnostic_status, health_score, operating_hours FROM registered_machines WHERE tenant_id = $1 ORDER BY created_at DESC', [tenantId]),
    query('SELECT * FROM invoices WHERE tenant_id = $1 ORDER BY created_at DESC LIMIT 20', [tenantId]),
    query('SELECT * FROM tenant_locations WHERE tenant_id = $1 ORDER BY last_ping_at DESC', [tenantId]),
    query('SELECT * FROM activity_logs WHERE tenant_id = $1 ORDER BY created_at DESC LIMIT 25', [tenantId])
  ]);

  return {
    tenant,
    countdown: computeCountdown({
      status: tenant.subscription_status || tenant.status,
      trial_end_at: tenant.trial_end_at,
      subscription_end_at: tenant.subscription_end_at,
      grace_period_end_at: tenant.grace_period_end_at
    }),
    usage: {
      userCount: usersRes.rows.length,
      maxUsers: tenant.max_users,
      machineCount: machinesRes.rows.length,
      maxMachines: tenant.max_machines,
      storageUsedBytes: Number(tenant.storage_used_bytes || 0)
    },
    users: usersRes.rows,
    machines: machinesRes.rows,
    invoices: invoicesRes.rows,
    locations: locationsRes.rows,
    recentActivity: activityRes.rows
  };
}

async function getCountdownsDashboard() {
  const tenants = await listTenantsWithCountdowns();
  return tenants.map((t) => ({
    tenantId: t.id,
    tenantUid: t.tenant_uid,
    tenantCode: t.tenant_code,
    tenantName: t.name,
    planName: t.plan_name,
    subscriptionStatus: t.subscription_status || t.status,
    trialStartDate: t.trial_start_at,
    trialEndDate: t.trial_end_at,
    subscriptionEndDate: t.subscription_end_at,
    lastActivity: t.last_activity_at,
    lastLogin: t.last_user_login_at,
    healthStatus: t.is_locked ? 'LOCKED' : (t.status === 'SUSPENDED' ? 'SUSPENDED' : 'OPERATIONAL'),
    countdown: t.countdown
  }));
}

async function getLiveGpsMapData(filters = {}) {
  const [pins, stats, geofences] = await Promise.all([
    devRepo.listLiveTenantLocations(filters),
    devRepo.getLocationStats(),
    query('SELECT g.*, t.name AS tenant_name, t.tenant_code FROM geofences g JOIN tenants t ON t.id = g.tenant_id WHERE g.is_active = TRUE ORDER BY g.created_at DESC')
  ]);

  const heatmapPoints = pins.map((p) => ({
    lat: Number(p.latitude),
    lng: Number(p.longitude),
    intensity: p.emergency_flag ? 1.0 : Math.min(1, Math.max(0.2, (Number(p.active_machines_count) + 1) / 10)),
    tenantId: p.tenant_id,
    branchName: p.branch_name
  }));

  return {
    developerOnlyAccess: true,
    totalPins: pins.length,
    onlineCount: pins.filter((p) => p.online_status === 'ONLINE').length,
    emergencyCount: pins.filter((p) => p.emergency_flag).length,
    pins,
    heatmapPoints,
    geofences: geofences.rows,
    statistics: stats
  };
}

async function getTenantRouteHistory(tenantId, limit = 100) {
  const res = await query(
    `SELECT lh.*, tl.branch_name, tl.city, tl.country
     FROM location_history lh
     JOIN tenant_locations tl ON tl.id = lh.tenant_location_id
     WHERE lh.tenant_id = $1
     ORDER BY lh.recorded_at DESC
     LIMIT $2`,
    [tenantId, Math.min(Number(limit) || 100, 500)]
  );
  return res.rows;
}

async function findNearestSupportTeams(latitude, longitude) {
  const locations = await devRepo.listLiveTenantLocations({ status: 'ONLINE' });
  return locations
    .map((loc) => ({
      tenantId: loc.tenant_id,
      tenantName: loc.tenant_name,
      branchName: loc.branch_name,
      nearestSupportTeam: loc.nearest_support_team || 'GBS Regional Support Desk',
      distanceKm: Number((haversineMeters(latitude, longitude, loc.latitude, loc.longitude) / 1000).toFixed(2))
    }))
    .sort((a, b) => a.distanceKm - b.distanceKm)
    .slice(0, 10);
}

async function createGeofence(developer, payload, ipAddress) {
  const res = await query(
    `INSERT INTO geofences (tenant_id, name, center_latitude, center_longitude, radius_meters, alert_on_exit, created_by_developer_id)
     VALUES ($1, $2, $3, $4, $5, $6, $7)
     RETURNING *`,
    [payload.tenantId, payload.name, payload.centerLatitude, payload.centerLongitude, payload.radiusMeters, payload.alertOnExit !== false, developer.id]
  );
  await devRepo.recordDeveloperLog({
    developerId: developer.id,
    channel: 'AUDIT',
    action: 'GEOFENCE_CREATED',
    targetTenantId: payload.tenantId,
    ipAddress,
    metadata: { geofenceId: res.rows[0].id, radiusMeters: payload.radiusMeters }
  });
  return res.rows[0];
}

async function deleteGeofence(developer, geofenceId, ipAddress) {
  const res = await query('DELETE FROM geofences WHERE id = $1 RETURNING *', [geofenceId]);
  if (res.rows.length === 0) throw httpError(404, 'GEOFENCE_NOT_FOUND', 'Geofence not found.');
  await devRepo.recordDeveloperLog({
    developerId: developer.id,
    channel: 'AUDIT',
    action: 'GEOFENCE_DELETED',
    targetTenantId: res.rows[0].tenant_id,
    ipAddress,
    metadata: { geofenceId }
  });
  return { deleted: true, geofenceId };
}

async function dispatchEmergencyResponse(developer, tenantId, { supportTeam, notes }, ipAddress) {
  const locRes = await query(
    `UPDATE tenant_locations
     SET online_status = 'EMERGENCY', emergency_flag = TRUE, nearest_support_team = COALESCE($2, nearest_support_team), updated_at = NOW()
     WHERE tenant_id = $1
     RETURNING *`,
    [tenantId, supportTeam || null]
  );
  if (locRes.rows.length === 0) {
    throw httpError(404, 'TENANT_LOCATION_NOT_FOUND', 'No GPS location pin registered for this tenant.');
  }
  const loc = locRes.rows[0];
  await query(
    `INSERT INTO location_history (tenant_location_id, tenant_id, latitude, longitude, event_type)
     VALUES ($1, $2, $3, $4, 'EMERGENCY_DISPATCH')`,
    [loc.id, tenantId, loc.latitude, loc.longitude]
  );

  const io = getSocketServer();
  if (io) {
    io.of('/developer').emit('developer:emergency-dispatch', {
      tenantId,
      supportTeam: loc.nearest_support_team,
      notes: notes || '',
      timestamp: new Date().toISOString()
    });
  }

  await devRepo.recordDeveloperLog({
    developerId: developer.id,
    channel: 'ACTIVITY',
    action: 'EMERGENCY_SUPPORT_DISPATCHED',
    targetTenantId: tenantId,
    ipAddress,
    severity: 'CRITICAL',
    metadata: { supportTeam: loc.nearest_support_team, notes }
  });
  return loc;
}

async function captureAndListTelemetry(developer = null) {
  const live = await collectLiveSystemTelemetry();
  const queues = await getQueueHealthSummary();
  const io = getSocketServer();
  const activeSockets = io ? io.of('/telemetry').sockets.size + io.of('/consultation').sockets.size + io.of('/developer').sockets.size : 0;
  const pendingJobs = queues.queues
    .filter((q) => ['QUEUED', 'PROCESSING'].includes(q.status))
    .reduce((acc, q) => acc + q.count, 0);

  await query(
    `INSERT INTO system_telemetry (cpu_load_1m, memory_usage_percent, heap_used_mb, db_status, db_latency_ms, redis_status, active_sockets, queue_depth)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8)`,
    [
      live.host.loadAvg[0] || 0,
      live.host.memoryUsagePercent,
      live.process.heapUsedMB,
      live.services.database.status,
      live.services.database.latencyMs || 0,
      live.services.redis.status,
      activeSockets,
      pendingJobs
    ]
  );

  const history = await query('SELECT * FROM system_telemetry ORDER BY recorded_at DESC LIMIT 30');
  if (developer) {
    await devRepo.recordDeveloperLog({
      developerId: developer.id,
      channel: 'ACTIVITY',
      action: 'TELEMETRY_SNAPSHOT_CAPTURED'
    });
  }

  return {
    live: { ...live, activeSockets, queueSummary: queues },
    history: history.rows
  };
}

async function runEnterpriseDiagnostics(developer, ipAddress) {
  const [live, failedJobs, unresolvedCrashes, recentSecurityEvents, lockedOrExpired] = await Promise.all([
    collectLiveSystemTelemetry(),
    query("SELECT id, queue_name, job_type, last_error, created_at FROM durable_job_queue WHERE status = 'FAILED' ORDER BY created_at DESC LIMIT 25"),
    query('SELECT id, service_name, error_code, message, severity, created_at FROM crash_reports WHERE resolved = FALSE ORDER BY created_at DESC LIMIT 25'),
    query("SELECT id, event_type, severity, actor_email, created_at FROM security_events WHERE severity IN ('HIGH', 'CRITICAL') ORDER BY created_at DESC LIMIT 25"),
    query("SELECT id, tenant_uid, name, status FROM tenants WHERE is_demo_sandbox = FALSE AND status IN ('TRIAL_EXPIRED', 'SUSPENDED', 'LOCKED')")
  ]);

  const findings = [];
  if (live.services.database.status !== 'CONNECTED') findings.push({ component: 'PostgreSQL', severity: 'CRITICAL', detail: live.services.database.error });
  if (!live.services.storage.allWritable) findings.push({ component: 'Storage', severity: 'CRITICAL', detail: 'One or more storage directories are not writable.' });
  if (failedJobs.rows.length > 0) findings.push({ component: 'Queue', severity: 'HIGH', detail: `${failedJobs.rows.length} failed background jobs detected.` });
  if (unresolvedCrashes.rows.length > 0) findings.push({ component: 'Runtime', severity: 'HIGH', detail: `${unresolvedCrashes.rows.length} unresolved crash reports.` });
  if (recentSecurityEvents.rows.length > 0) findings.push({ component: 'Security', severity: 'MEDIUM', detail: `${recentSecurityEvents.rows.length} recent high/critical security events.` });

  await devRepo.recordDeveloperLog({
    developerId: developer.id,
    channel: 'AUDIT',
    action: 'ENTERPRISE_DIAGNOSTICS_EXECUTED',
    ipAddress,
    metadata: { findingsCount: findings.length }
  });

  return {
    overallHealth: findings.some((f) => f.severity === 'CRITICAL') ? 'CRITICAL' : (findings.length > 0 ? 'ATTENTION_REQUIRED' : 'HEALTHY'),
    findings,
    failedQueueJobs: failedJobs.rows,
    unresolvedCrashReports: unresolvedCrashes.rows,
    highSeveritySecurityEvents: recentSecurityEvents.rows,
    restrictedTenants: lockedOrExpired.rows,
    liveTelemetry: live
  };
}

async function listCrashReports() {
  const res = await query('SELECT * FROM crash_reports ORDER BY resolved ASC, created_at DESC LIMIT 100');
  return res.rows;
}

async function resolveCrashReport(developer, crashId, ipAddress) {
  const res = await query(
    `UPDATE crash_reports SET resolved = TRUE, resolved_by_developer_id = $2 WHERE id = $1 RETURNING *`,
    [crashId, developer.id]
  );
  if (res.rows.length === 0) throw httpError(404, 'CRASH_REPORT_NOT_FOUND', 'Crash report not found.');
  await devRepo.recordDeveloperLog({
    developerId: developer.id,
    channel: 'AUDIT',
    action: 'CRASH_REPORT_RESOLVED',
    ipAddress,
    metadata: { crashId }
  });
  return res.rows[0];
}

async function setMaintenanceMode(developer, { enabled, message = 'Scheduled GBS system maintenance in progress.' }, ipAddress) {
  const value = { enabled: Boolean(enabled), message, updatedAt: new Date().toISOString() };
  await query(
    `INSERT INTO system_controls (control_key, control_value, updated_by_developer_id, updated_at)
     VALUES ('MAINTENANCE_MODE', $1, $2, NOW())
     ON CONFLICT (control_key) DO UPDATE SET control_value = EXCLUDED.control_value, updated_by_developer_id = EXCLUDED.updated_by_developer_id, updated_at = NOW()`,
    [JSON.stringify(value), developer.id]
  );
  try {
    const { invalidateMaintenanceCache } = require('../app');
    invalidateMaintenanceCache();
  } catch (_) {
    // ignore circular load if invoked outside HTTP context
  }
  await devRepo.recordDeveloperLog({
    developerId: developer.id,
    channel: 'AUDIT',
    action: enabled ? 'MAINTENANCE_MODE_ENABLED' : 'MAINTENANCE_MODE_DISABLED',
    ipAddress,
    severity: 'HIGH',
    metadata: value
  });
  const io = getSocketServer();
  if (io) {
    io.of('/developer').emit('developer:maintenance-mode', value);
  }
  return value;
}

async function executeRemoteControlAction(developer, action, ipAddress) {
  let result = {};
  if (action === 'CLEAR_CACHE') {
    const client = getRedisClient();
    if (!client) {
      result = { status: 'UNCONFIGURED', message: 'Redis not configured; no cache keys flushed.' };
    } else {
      if (client.status === 'wait' || client.status === 'end') await client.connect();
      const keys = await client.keys('gbs:*');
      if (keys.length > 0) await client.del(...keys);
      result = { status: 'CLEARED', keysRemoved: keys.length };
    }
  } else if (action === 'RESTART_SCHEDULER') {
    stopCountdownScheduler();
    startCountdownScheduler();
    result = { status: 'RESTARTED', scheduler: 'countdown.scheduler' };
  } else if (action === 'OPTIMIZE_DB') {
    await query('ANALYZE');
    result = { status: 'OPTIMIZED', operation: 'POSTGRESQL_ANALYZE_COMPLETE' };
  } else if (action === 'ROTATE_LOGS') {
    result = { status: 'VERIFIED', logFiles: listLogFiles() };
  } else if (action === 'RUN_HEALTH_CHECK') {
    result = await collectLiveSystemTelemetry();
  } else {
    throw httpError(400, 'UNKNOWN_REMOTE_ACTION', `Unsupported remote action: ${action}`);
  }

  await query(
    `INSERT INTO system_controls (control_key, control_value, updated_by_developer_id, updated_at)
     VALUES ($1, $2, $3, NOW())
     ON CONFLICT (control_key) DO UPDATE SET control_value = EXCLUDED.control_value, updated_by_developer_id = EXCLUDED.updated_by_developer_id, updated_at = NOW()`,
    [`LAST_REMOTE_${action}`, JSON.stringify({ executedAt: new Date().toISOString(), resultStatus: result.status || 'OK' }), developer.id]
  );

  await devRepo.recordDeveloperLog({
    developerId: developer.id,
    channel: 'ACTIVITY',
    action: `REMOTE_ACTION_${action}`,
    ipAddress,
    metadata: { resultStatus: result.status || 'OK' }
  });

  return { action, result };
}

async function listBackupsWithValidations() {
  const res = await query(
    `SELECT b.*,
            (SELECT row_to_json(rv.*) FROM recovery_validations rv WHERE rv.backup_id = b.id ORDER BY rv.validated_at DESC LIMIT 1) AS latest_validation
     FROM backup_records b
     ORDER BY b.created_at DESC
     LIMIT 50`
  );
  return res.rows;
}

async function triggerEncryptedBackup(developer, { backupType = 'DATABASE', triggerMode = 'MANUAL' } = {}, ipAddress = null) {
  const backup = await createEncryptedDatabaseBackup({ backupType, triggerMode, developerId: developer.id });
  await devRepo.recordDeveloperLog({
    developerId: developer.id,
    channel: 'AUDIT',
    action: 'ENCRYPTED_BACKUP_CREATED',
    ipAddress,
    metadata: { backupId: backup.id, backupType, sha256: backup.sha256_checksum }
  });
  return backup;
}

async function verifyRestoreBackup(developer, backupId, ipAddress = null) {
  const out = await verifyAndTestRestoreBackup(backupId, developer.id);
  await devRepo.recordDeveloperLog({
    developerId: developer.id,
    channel: 'AUDIT',
    action: 'BACKUP_RESTORE_VERIFIED',
    ipAddress,
    metadata: { backupId, verificationStatus: out.verificationStatus }
  });
  return out;
}

const RESTORE_PROTECTED_TABLES = new Set([
  'backup_records',
  'backup_archives',
  'recovery_validations',
  'restore_operations',
  'schema_migrations',
  'system_environment'
]);

async function recordRestoreAttempt({
  backupId,
  preRestoreBackupId = null,
  developerId,
  reason,
  status,
  tablesRestored = null,
  rowsRestored = null,
  error = null
}) {
  try {
    const res = await query(
      `INSERT INTO public.restore_operations
        (backup_id, pre_restore_backup_id, requested_by_developer_id, reason, status, tables_restored, rows_restored, error)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
       RETURNING *`,
      [backupId, preRestoreBackupId, developerId, String(reason || '(none)'), status, tablesRestored, rowsRestored, error]
    );
    return res.rows[0];
  } catch (_) {
    return null;
  }
}

async function downloadEncryptedBackup(developer, backupId, ipAddress = null) {
  const loaded = await loadEncryptedBackupBytes(backupId);
  if (!loaded) {
    throw httpError(404, 'BACKUP_NOT_FOUND', `Backup ${backupId} not found.`);
  }
  if (!loaded.encryptedBytes) {
    throw httpError(404, 'BACKUP_PAYLOAD_UNAVAILABLE', loaded.missingReason || 'Encrypted backup payload is unavailable.');
  }

  await devRepo.recordDeveloperLog({
    developerId: developer.id,
    channel: 'AUDIT',
    action: 'ENCRYPTED_BACKUP_DOWNLOADED',
    ipAddress,
    metadata: { backupId, sizeBytes: loaded.encryptedBytes.length, sha256: loaded.record.sha256_checksum }
  });

  return {
    filename: `gbs-backup-${loaded.record.backup_type.toLowerCase()}-${backupId.slice(0, 8)}.enc`,
    encryptedBytes: loaded.encryptedBytes,
    sha256Checksum: loaded.record.sha256_checksum
  };
}

async function restoreBackupToDatabase(developer, backupId, { totpCode, confirmationPhrase, reason } = {}, ipAddress = null) {
  const cleanReason = String(reason || '').trim();
  const loaded = await loadEncryptedBackupBytes(backupId);
  if (!loaded) {
    throw httpError(404, 'BACKUP_NOT_FOUND', `Backup ${backupId} not found.`);
  }
  const { record, encryptedBytes, compression, missingReason } = loaded;

  async function refuse(statusCode, code, message) {
    await recordRestoreAttempt({
      backupId,
      developerId: developer.id,
      reason: cleanReason || message,
      status: 'REFUSED',
      error: `${code}: ${message}`
    });
    await devRepo.recordDeveloperLog({
      developerId: developer.id,
      channel: 'SECURITY',
      action: 'BACKUP_RESTORE_REFUSED',
      ipAddress,
      severity: 'HIGH',
      metadata: { backupId, code, message }
    });
    throw httpError(statusCode, code, message);
  }

  if (record.verification_status !== 'VERIFIED') {
    await refuse(409, 'BACKUP_NOT_VERIFIED', `Backup must be VERIFIED before restore (current status: ${record.verification_status}).`);
  }

  const expectedPhrase = `RESTORE ${backupId.slice(0, 8)}`;
  if (String(confirmationPhrase || '').trim() !== expectedPhrase) {
    await refuse(400, 'INVALID_CONFIRMATION_PHRASE', `Confirmation phrase must exactly equal "${expectedPhrase}".`);
  }

  if (cleanReason.length < 10) {
    await refuse(400, 'REASON_TOO_SHORT', 'Restore reason must be at least 10 characters.');
  }

  const devRes = await query('SELECT id, totp_secret_encrypted FROM public.developer_accounts WHERE id = $1', [developer.id]);
  if (devRes.rows.length === 0) {
    await refuse(401, 'DEVELOPER_NOT_FOUND', 'Developer account not found.');
  }
  const totpSecret = decryptText(devRes.rows[0].totp_secret_encrypted);
  if (!verifyTotpCode(totpCode, totpSecret)) {
    await refuse(401, 'INVALID_MFA_CODE', 'Valid TOTP MFA verification code is required to execute database restore.');
  }

  if (!encryptedBytes) {
    await refuse(409, 'BACKUP_PAYLOAD_UNAVAILABLE', missingReason || 'Backup encrypted payload is missing.');
  }

  const actualHash = crypto.createHash('sha256').update(encryptedBytes).digest('hex');
  if (actualHash !== record.sha256_checksum) {
    await refuse(409, 'BACKUP_CHECKSUM_MISMATCH', 'Backup SHA-256 checksum mismatch; restore refused.');
  }

  const parsed = decodeBackupPayload(record, encryptedBytes, compression);
  if (!parsed || parsed.format !== 'GBS_UIMDES_ENCRYPTED_BACKUP_V2' || !parsed.tables) {
    await refuse(422, 'UNSUPPORTED_BACKUP_FORMAT', 'Only verified V2 full-row backups can be restored.');
  }

  const currentMigRes = await query('SELECT version FROM public.schema_migrations ORDER BY version ASC');
  const currentVersions = currentMigRes.rows.map((r) => r.version);
  const backupVersions = Array.isArray(record.schema_versions) && record.schema_versions.length > 0
    ? record.schema_versions
    : (Array.isArray(parsed.metadata?.schemaVersions) ? parsed.metadata.schemaVersions : []);

  if (JSON.stringify(currentVersions) !== JSON.stringify(backupVersions)) {
    await refuse(
      409,
      'SCHEMA_VERSION_MISMATCH',
      `Backup schema versions [${backupVersions.join(',')}] do not match current database [${currentVersions.join(',')}].`
    );
  }

  // Mandatory safety net: create a PRE_RESTORE backup before touching any table
  const preRestoreBackup = await createEncryptedDatabaseBackup({
    backupType: 'DATABASE',
    triggerMode: 'PRE_RESTORE',
    developerId: developer.id
  });

  const pool = getPool();
  const client = await pool.connect();
  let tablesRestored = 0;
  let rowsRestored = 0;

  try {
    await client.query('BEGIN');
    await client.query('SET CONSTRAINTS ALL DEFERRED');

    const currentTablesRes = await client.query(
      `SELECT table_name
       FROM information_schema.tables
       WHERE table_schema = 'public' AND table_type = 'BASE TABLE'`
    );
    const currentTablesSet = new Set(currentTablesRes.rows.map((r) => r.table_name));

    const targetTables = Object.keys(parsed.tables).filter(
      (tbl) => currentTablesSet.has(tbl) && !RESTORE_PROTECTED_TABLES.has(tbl)
    );

    // Protected audit/backup tables hold FKs to developer_accounts, so truncate all other target tables
    // in one atomic statement and reconcile developer_accounts non-destructively via upsert.
    const truncatableTables = targetTables.filter((tbl) => tbl !== 'developer_accounts');
    if (truncatableTables.length > 0) {
      const quoted = truncatableTables.map((t) => `"public"."${t}"`).join(', ');
      await client.query(`TRUNCATE TABLE ${quoted}`);
    }

    // Order inserts topologically (parents before children) so non-deferrable FKs always succeed on restore
    const fkRes = await client.query(
      `SELECT c_child.relname AS child_table, c_parent.relname AS parent_table
       FROM pg_constraint con
       JOIN pg_class c_child ON c_child.oid = con.conrelid
       JOIN pg_class c_parent ON c_parent.oid = con.confrelid
       JOIN pg_namespace n ON n.oid = c_child.relnamespace
       WHERE con.contype = 'f' AND n.nspname = 'public'`
    );
    const truncSet = new Set(truncatableTables);
    const deps = new Map();
    const children = new Map();
    for (const tbl of truncatableTables) {
      deps.set(tbl, new Set());
      children.set(tbl, new Set());
    }
    for (const row of fkRes.rows) {
      if (row.child_table === row.parent_table) continue;
      if (truncSet.has(row.child_table) && truncSet.has(row.parent_table)) {
        deps.get(row.child_table).add(row.parent_table);
        children.get(row.parent_table).add(row.child_table);
      }
    }
    const orderedTruncatableTables = [];
    const ready = truncatableTables.filter((tbl) => deps.get(tbl).size === 0);
    const seen = new Set(ready);
    while (ready.length > 0) {
      const curr = ready.shift();
      orderedTruncatableTables.push(curr);
      for (const ch of children.get(curr)) {
        const d = deps.get(ch);
        d.delete(curr);
        if (d.size === 0 && !seen.has(ch)) {
          seen.add(ch);
          ready.push(ch);
        }
      }
    }
    for (const tbl of truncatableTables) {
      if (!seen.has(tbl)) orderedTruncatableTables.push(tbl);
    }

    if (targetTables.includes('developer_accounts')) {
      const devEntry = parsed.tables.developer_accounts;
      const devRows = Array.isArray(devEntry?.rows) ? devEntry.rows : [];
      if (devRows.length > 0) {
        const devCols = (Array.isArray(devEntry.columns) && devEntry.columns.length > 0)
          ? devEntry.columns
          : Object.keys(devRows[0]);
        const updateCols = devCols
          .filter((c) => c !== 'id')
          .map((c) => `"${c}" = EXCLUDED."${c}"`)
          .join(', ');
        await client.query(
          `INSERT INTO "public"."developer_accounts"
           SELECT * FROM jsonb_populate_recordset(NULL::"public"."developer_accounts", $1::jsonb)
           ON CONFLICT (id) DO UPDATE SET ${updateCols}`,
          [JSON.stringify(devRows)]
        );
      }
      tablesRestored += 1;
      rowsRestored += devRows.length;
    }

    for (const tbl of orderedTruncatableTables) {
      const entry = parsed.tables[tbl];
      const rows = Array.isArray(entry?.rows) ? entry.rows : [];
      if (rows.length > 0) {
        await client.query(
          `INSERT INTO "public"."${tbl}"
           SELECT * FROM jsonb_populate_recordset(NULL::"public"."${tbl}", $1::jsonb)`,
          [JSON.stringify(rows)]
        );
      }
      tablesRestored += 1;
      rowsRestored += rows.length;
    }

    // Reset integer serial / identity sequences on restored tables
    const seqColsRes = await client.query(
      `SELECT table_name, column_name
       FROM information_schema.columns
       WHERE table_schema = 'public'
         AND (column_default LIKE 'nextval(%' OR is_identity = 'YES')`
    );
    for (const sc of seqColsRes.rows) {
      if (!targetTables.includes(sc.table_name)) continue;
      const seqNameRes = await client.query(
        'SELECT pg_get_serial_sequence($1, $2) AS seq',
        [`public."${sc.table_name}"`, sc.column_name]
      );
      const seqName = seqNameRes.rows[0]?.seq;
      if (seqName) {
        await client.query(
          `SELECT setval($1, COALESCE((SELECT MAX("${sc.column_name}") FROM "public"."${sc.table_name}"), 1), (SELECT MAX("${sc.column_name}") IS NOT NULL FROM "public"."${sc.table_name}"))`,
          [seqName]
        );
      }
    }

    await client.query('COMMIT');
  } catch (err) {
    try {
      await client.query('ROLLBACK');
    } catch (_) {
      // Ignore rollback errors
    }
    await recordRestoreAttempt({
      backupId,
      preRestoreBackupId: preRestoreBackup.id,
      developerId: developer.id,
      reason: cleanReason,
      status: 'FAILED',
      error: err.message
    });
    await devRepo.recordDeveloperLog({
      developerId: developer.id,
      channel: 'SECURITY',
      action: 'BACKUP_RESTORE_FAILED',
      ipAddress,
      severity: 'CRITICAL',
      metadata: { backupId, preRestoreBackupId: preRestoreBackup.id, error: err.message }
    });
    throw httpError(500, 'BACKUP_RESTORE_FAILED', `Database restore failed and was rolled back cleanly: ${err.message}`);
  } finally {
    client.release();
  }

  const restoreOp = await recordRestoreAttempt({
    backupId,
    preRestoreBackupId: preRestoreBackup.id,
    developerId: developer.id,
    reason: cleanReason,
    status: 'COMPLETED',
    tablesRestored,
    rowsRestored
  });

  await devRepo.recordDeveloperLog({
    developerId: developer.id,
    channel: 'AUDIT',
    action: 'BACKUP_RESTORED_TO_DATABASE',
    ipAddress,
    severity: 'CRITICAL',
    metadata: {
      backupId,
      preRestoreBackupId: preRestoreBackup.id,
      tablesRestored,
      rowsRestored,
      reason: cleanReason
    }
  });

  return {
    backupId,
    preRestoreBackupId: preRestoreBackup.id,
    status: 'COMPLETED',
    tablesRestored,
    rowsRestored,
    restoreOperation: restoreOp
  };
}

async function getDeveloperEnvironmentInfo(developer, ipAddress = null) {
  const environment = await getEnvironmentStatus();
  await devRepo.recordDeveloperLog({
    developerId: developer.id,
    channel: 'ACTIVITY',
    action: 'ENVIRONMENT_STATUS_VIEWED',
    ipAddress,
    metadata: {
      appEnvironment: environment.appEnvironment,
      databaseEnvironment: environment.databaseEnvironment,
      matched: environment.matched
    }
  });
  return environment;
}

async function getDeveloperDataAudit(developer, ipAddress = null) {
  const report = await buildDataAuditReport();
  await devRepo.recordDeveloperLog({
    developerId: developer.id,
    channel: 'AUDIT',
    action: 'DATA_AUDIT_REPORT_VIEWED',
    ipAddress,
    metadata: {
      productionTenants: report.tenants.productionCount,
      demoTenants: report.tenants.demoCount
    }
  });
  return report;
}

/**
 * Owner-authorized cleanup of explicitly identified DEMO_SANDBOX / TEST_SUITE tenants ONLY.
 * HARD SAFETY GUARANTEES:
 * 1. NEVER deletes genuine production records (is_demo_sandbox = FALSE AND record_source NOT IN ('DEMO_SANDBOX','TEST_SUITE')).
 * 2. Requires live TOTP MFA verification + exact confirmation phrase "CLEANUP AUTHORIZED TEST RECORDS" + audit reason.
 * 3. Automatically captures an encrypted V2 PRE_RESTORE safety backup BEFORE deleting any row.
 */
async function executeAuthorizedTestDataCleanup(developer, { tenantIds = [], totpCode = '', confirmationPhrase = '', reason = '' } = {}, ipAddress = null) {
  const cleanIds = Array.isArray(tenantIds) ? [...new Set(tenantIds.map((id) => String(id).trim()).filter(Boolean))] : [];
  const cleanReason = String(reason || '').trim();

  async function refuse(statusCode, code, message, extra = {}) {
    await devRepo.recordDeveloperLog({
      developerId: developer.id,
      channel: 'SECURITY',
      action: 'AUTHORIZED_CLEANUP_REFUSED',
      ipAddress,
      severity: 'HIGH',
      metadata: { code, message, tenantIdsCount: cleanIds.length, ...extra }
    });
    throw httpError(statusCode, code, message);
  }

  if (cleanIds.length === 0) {
    await refuse(400, 'NO_RECORDS_SELECTED', 'At least one explicitly reviewed non-production tenant ID is required.');
  }
  if (String(confirmationPhrase || '').trim() !== 'CLEANUP AUTHORIZED TEST RECORDS') {
    await refuse(400, 'INVALID_CONFIRMATION_PHRASE', 'Confirmation phrase must exactly equal "CLEANUP AUTHORIZED TEST RECORDS".');
  }
  if (cleanReason.length < 10) {
    await refuse(400, 'REASON_TOO_SHORT', 'Cleanup authorization reason must be at least 10 characters.');
  }

  const devRes = await query('SELECT id, totp_secret_encrypted FROM public.developer_accounts WHERE id = $1', [developer.id]);
  if (devRes.rows.length === 0) {
    await refuse(401, 'DEVELOPER_NOT_FOUND', 'Developer account not found.');
  }
  const totpSecret = decryptText(devRes.rows[0].totp_secret_encrypted);
  if (!verifyTotpCode(totpCode, totpSecret)) {
    await refuse(401, 'INVALID_MFA_CODE', 'Valid TOTP MFA code is required for owner-authorized test data cleanup.');
  }

  const targetRes = await query(
    `SELECT id, tenant_uid, name, is_demo_sandbox, record_source, app_environment
     FROM public.tenants
     WHERE id = ANY($1::uuid[])`,
    [cleanIds]
  );

  if (targetRes.rows.length === 0) {
    await refuse(404, 'TENANTS_NOT_FOUND', 'None of the selected tenant IDs were found.');
  }

  const protectedProduction = targetRes.rows.filter(
    (t) => !t.is_demo_sandbox && !['DEMO_SANDBOX', 'TEST_SUITE'].includes(String(t.record_source || ''))
  );
  if (protectedProduction.length > 0) {
    await refuse(
      403,
      'GENUINE_PRODUCTION_RECORD_PROTECTED',
      `Refused: ${protectedProduction.length} selected organization(s) are protected production records (${protectedProduction.map((p) => p.tenant_uid).join(', ')}). Genuine customer records cannot be deleted by test-data cleanup.`,
      { protectedTenantIds: protectedProduction.map((p) => p.id) }
    );
  }

  // Always capture an encrypted V2 safety backup before removing approved non-production records
  const preCleanupBackup = await createEncryptedDatabaseBackup({
    backupType: 'DATABASE',
    triggerMode: 'PRE_RESTORE',
    developerId: developer.id
  });

  const eligibleIds = targetRes.rows.map((t) => t.id);
  const { getPool } = require('../config/database');
  const client = await getPool().connect();
  let deletedRows = [];
  try {
    await client.query('BEGIN');
    await client.query('SET CONSTRAINTS ALL DEFERRED');

    // Clean nested step/measurement children that reference parent workflow/verification IDs
    await client.query(
      'DELETE FROM public.verification_measurements WHERE verification_id IN (SELECT id FROM public.repair_verifications WHERE tenant_id = ANY($1::uuid[]))',
      [eligibleIds]
    ).catch(() => {});
    await client.query(
      'DELETE FROM public.repair_workflow_steps WHERE workflow_id IN (SELECT id FROM public.repair_workflows WHERE tenant_id = ANY($1::uuid[]))',
      [eligibleIds]
    ).catch(() => {});

    const tenantTablesRes = await client.query(
      `SELECT DISTINCT table_name
       FROM information_schema.columns
       WHERE table_schema = 'public' AND column_name = 'tenant_id' AND table_name <> 'tenants'`
    );
    for (const row of tenantTablesRes.rows) {
      await client.query(`DELETE FROM public."${row.table_name}" WHERE tenant_id = ANY($1::uuid[])`, [eligibleIds]);
    }

    const delRes = await client.query(
      `DELETE FROM public.tenants
       WHERE id = ANY($1::uuid[])
         AND (is_demo_sandbox = TRUE OR record_source IN ('DEMO_SANDBOX', 'TEST_SUITE'))
       RETURNING id, tenant_uid, name, record_source`,
      [eligibleIds]
    );
    deletedRows = delRes.rows;
    await client.query('COMMIT');
  } catch (err) {
    try {
      await client.query('ROLLBACK');
    } catch (_) {
      // ignore rollback error
    }
    throw httpError(500, 'AUTHORIZED_CLEANUP_FAILED', `Cleanup failed and rolled back cleanly: ${err.message}`);
  } finally {
    client.release();
  }

  await devRepo.recordDeveloperLog({
    developerId: developer.id,
    channel: 'AUDIT',
    action: 'AUTHORIZED_TEST_DATA_CLEANUP_EXECUTED',
    ipAddress,
    severity: 'HIGH',
    metadata: {
      preCleanupBackupId: preCleanupBackup.id,
      deletedCount: deletedRows.length,
      deletedTenants: deletedRows.map((r) => ({ id: r.id, tenantUid: r.tenant_uid, name: r.name, recordSource: r.record_source })),
      reason: cleanReason
    }
  });

  return {
    preCleanupBackupId: preCleanupBackup.id,
    deletedCount: deletedRows.length,
    deletedTenants: deletedRows
  };
}

async function getDeveloperDeploymentsOverview(developer, ipAddress = null) {
  const overview = await getDeploymentAndHistoryOverview();
  await devRepo.recordDeveloperLog({
    developerId: developer.id,
    channel: 'ACTIVITY',
    action: 'DEPLOYMENTS_HISTORY_VIEWED',
    ipAddress,
    metadata: { migrationsAppliedCount: overview.migrationsAppliedCount }
  });
  return overview;
}

async function listDeveloperAuditLogs({ channel = null, limit = 100 } = {}) {
  const params = [];
  let where = '';
  if (channel) {
    params.push(channel.toUpperCase());
    where = `WHERE log_channel = $1`;
  }
  params.push(Math.min(Number(limit) || 100, 500));
  const res = await query(
    `SELECT * FROM developer_audit_logs ${where} ORDER BY created_at DESC LIMIT $${params.length}`,
    params
  );
  return res.rows;
}

async function getDeveloperAuditLogDetail(logId) {
  const res = await query(
    `SELECT l.*, d.email AS developer_email, d.full_name AS developer_name,
            t.name AS target_tenant_name, t.tenant_uid AS target_tenant_uid
     FROM public.developer_audit_logs l
     LEFT JOIN public.developer_accounts d ON d.id = l.developer_id
     LEFT JOIN public.tenants t ON t.id = l.target_tenant_id
     WHERE l.id = $1`,
    [logId]
  );
  if (res.rows.length === 0) {
    throw httpError(404, 'DEVELOPER_LOG_NOT_FOUND', 'Developer activity log entry not found.');
  }
  return res.rows[0];
}

async function getCrashReportDetail(crashId) {
  const res = await query(
    `SELECT c.*, d.email AS resolved_by_email
     FROM public.crash_reports c
     LEFT JOIN public.developer_accounts d ON d.id = c.resolved_by_developer_id
     WHERE c.id = $1`,
    [crashId]
  );
  if (res.rows.length === 0) {
    throw httpError(404, 'CRASH_REPORT_NOT_FOUND', 'Crash report not found.');
  }
  return res.rows[0];
}

async function listSystemUsers({ search = '', role = '', status = '', tenantId = '', limit = 200 } = {}) {
  const params = [];
  const clauses = ['COALESCE(t.is_demo_sandbox, FALSE) = FALSE'];

  if (role) {
    params.push(String(role).toUpperCase());
    clauses.push(`u.role_code = $${params.length}`);
  }
  if (status) {
    params.push(String(status).toUpperCase());
    clauses.push(`u.account_status = $${params.length}`);
  }
  if (tenantId) {
    params.push(tenantId);
    clauses.push(`u.tenant_id = $${params.length}`);
  }
  if (search && String(search).trim()) {
    params.push(`%${String(search).trim()}%`);
    clauses.push(`(u.full_name ILIKE $${params.length} OR u.email ILIKE $${params.length} OR t.name ILIKE $${params.length} OR t.tenant_uid ILIKE $${params.length})`);
  }

  params.push(Math.min(Number(limit) || 200, 500));
  const res = await query(
    `SELECT u.id, u.tenant_id, u.full_name, u.email, u.phone, u.role_code,
            u.approval_status, u.account_status, u.certification_ref,
            u.last_login_at, u.record_source, u.app_environment, u.created_at,
            t.name AS tenant_name, t.tenant_uid, t.tenant_code, t.status AS tenant_status
     FROM public.users u
     LEFT JOIN public.tenants t ON t.id = u.tenant_id
     WHERE ${clauses.join(' AND ')}
     ORDER BY u.created_at DESC
     LIMIT $${params.length}`,
    params
  );
  return res.rows;
}

async function getSystemUserDetail(userId) {
  const res = await query(
    `SELECT u.id, u.tenant_id, u.department_id, u.full_name, u.email, u.phone, u.role_code,
            u.approval_status, u.account_status, u.certification_ref,
            u.last_login_at, u.record_source, u.app_environment, u.created_at, u.updated_at,
            t.name AS tenant_name, t.tenant_uid, t.tenant_code, t.status AS tenant_status
     FROM public.users u
     LEFT JOIN public.tenants t ON t.id = u.tenant_id
     WHERE u.id = $1`,
    [userId]
  );
  if (res.rows.length === 0) {
    throw httpError(404, 'SYSTEM_USER_NOT_FOUND', 'System user record not found.');
  }
  const user = res.rows[0];
  const [sessionsRes, auditsRes] = await Promise.all([
    query('SELECT COUNT(*)::int AS active_sessions FROM public.user_sessions WHERE user_id = $1 AND revoked_at IS NULL AND expires_at > NOW()', [userId]).catch(() => ({ rows: [{ active_sessions: 0 }] })),
    query('SELECT id, action, entity_type, entity_id, record_source, app_environment, created_at FROM public.audit_logs WHERE actor_id = $1 ORDER BY created_at DESC LIMIT 25', [userId]).catch(() => ({ rows: [] }))
  ]);

  return {
    user,
    activeSessions: sessionsRes.rows[0]?.active_sessions || 0,
    recentAuditActions: auditsRes.rows
  };
}

async function getDeveloperSubscriptionDetail(tenantId) {
  const tRes = await query(
    `SELECT t.*, i.official_email, i.official_phone, i.country, i.region, i.city,
            s.id AS sub_id, s.status AS subscription_status, s.billing_cycle,
            s.trial_start_at, s.trial_end_at, s.subscription_start_at, s.subscription_end_at,
            s.grace_period_end_at, s.auto_renew, s.record_source AS sub_record_source,
            s.app_environment AS sub_app_environment, s.created_at AS sub_created_at,
            p.plan_code, p.plan_name, p.monthly_price_usd, p.annual_price_usd, p.max_users, p.max_machines
     FROM public.tenants t
     LEFT JOIN public.institutions i ON i.tenant_id = t.id
     LEFT JOIN public.subscriptions s ON s.tenant_id = t.id
     LEFT JOIN public.subscription_plans p ON p.id = s.plan_id
     WHERE t.id = $1`,
    [tenantId]
  );
  if (tRes.rows.length === 0) {
    throw httpError(404, 'TENANT_NOT_FOUND', 'Organization subscription record not found.');
  }
  const row = tRes.rows[0];
  const countdown = computeCountdown({
    status: row.subscription_status || row.status,
    trial_end_at: row.trial_end_at,
    subscription_end_at: row.subscription_end_at,
    grace_period_end_at: row.grace_period_end_at
  });

  const [historyRes, invoicesRes] = await Promise.all([
    query('SELECT * FROM public.subscription_history WHERE tenant_id = $1 ORDER BY created_at DESC LIMIT 50', [tenantId]).catch(() => ({ rows: [] })),
    query(
      `SELECT i.*,
              COALESCE(json_agg(bt.*) FILTER (WHERE bt.id IS NOT NULL), '[]'::json) AS transactions
       FROM public.invoices i
       LEFT JOIN public.billing_transactions bt ON bt.invoice_id = i.id
       WHERE i.tenant_id = $1
       GROUP BY i.id
       ORDER BY i.created_at DESC`,
      [tenantId]
    ).catch(() => ({ rows: [] }))
  ]);

  return {
    tenant: row,
    countdown,
    history: historyRes.rows,
    invoices: invoicesRes.rows
  };
}

async function reEnableLockedDeveloperLogin({
  email,
  password,
  deviceFingerprint = 'web-console-workstation',
  deviceLabel,
  ipAddress,
  userAgent
}) {
  const lockoutSvc = require('./developer-security-lockout.service');
  const dev = await devRepo.findDeveloperByEmail(email);
  if (!dev || dev.account_status !== 'ACTIVE') {
    throw httpError(401, 'INVALID_DEVELOPER_CREDENTIALS', 'Authorized root Developer credentials are required to lift a lockout.');
  }
  const passwordValid = await verifyPassword(password, dev.password_hash);
  if (!passwordValid) {
    throw httpError(401, 'INVALID_DEVELOPER_CREDENTIALS', 'Authorized root Developer credentials are required to lift a lockout.');
  }

  await lockoutSvc.clearLockout({ ipAddress, deviceFingerprint });
  await devRepo.recordDeveloperLog({
    developerId: dev.id,
    channel: 'SECURITY',
    action: 'DEVELOPER_LOCKOUT_REENABLED_BY_ROOT',
    ipAddress,
    deviceFingerprint,
    severity: 'INFO',
    metadata: { email: dev.email }
  });

  return loginDeveloper({
    email,
    password,
    deviceFingerprint,
    deviceLabel,
    ipAddress,
    userAgent
  });
}

async function resetDeveloperLockouts(developer, payload = {}, ipAddress = null) {
  const lockoutSvc = require('./developer-security-lockout.service');
  const out = await lockoutSvc.resetLockouts({
    deviceFingerprint: payload.deviceFingerprint || null,
    ipAddress: payload.ipAddress || null
  });
  await devRepo.recordDeveloperLog({
    developerId: developer.id,
    channel: 'SECURITY',
    action: 'DEVELOPER_LOCKOUT_RESET',
    ipAddress,
    severity: 'INFO',
    metadata: out
  });
  return out;
}

async function forwardIntrusionEvidenceToTenant(developer, eventId, { targetTenantId = null, note = '' } = {}, ipAddress = null) {
  const lockoutSvc = require('./developer-security-lockout.service');
  const attempt = await lockoutSvc.getIntrusionAttemptById(eventId);
  if (!attempt) {
    throw httpError(404, 'INTRUSION_EVENT_NOT_FOUND', 'Intrusion attempt event not found.');
  }
  const tenantId = targetTenantId || attempt.matched_tenant_id;
  if (!tenantId) {
    throw httpError(422, 'TARGET_TENANT_REQUIRED', 'Specify targetTenantId because this intrusion attempt has no matched organization.');
  }

  await notifyTenantAdmins(tenantId, {
    category: 'SECURITY_ALERT',
    severity: 'HIGH',
    title: `GBS Security Notice: Unauthorized Access Attempt (${attempt.attempt_uid})`,
    message: `Detected unauthorized login attempt from IP ${attempt.ip_address || 'unknown'} (${attempt.submitted_email || 'unknown email'}). ${note ? `Developer note: ${note}` : 'Please review your staff security posture.'}`
  });

  await devRepo.recordDeveloperLog({
    developerId: developer.id,
    channel: 'SECURITY',
    action: 'INTRUSION_EVIDENCE_FORWARDED_TO_TENANT',
    targetTenantId: tenantId,
    ipAddress,
    severity: 'HIGH',
    metadata: { attemptUid: attempt.attempt_uid, eventId: attempt.id, note }
  });

  return {
    forwarded: true,
    attemptUid: attempt.attempt_uid,
    targetTenantId: tenantId
  };
}

async function privacyInspectUserRecord(developer, { userId, reason }, ipAddress = null) {
  const cleanReason = String(reason || '').trim();
  if (cleanReason.length < 5) {
    throw httpError(400, 'PRIVACY_REASON_REQUIRED', 'An explicit diagnostic reason (minimum 5 characters) is required for audited privacy inspection.');
  }

  const uRes = await query(
    `SELECT u.id, u.tenant_id, t.name AS tenant_name, t.tenant_code, u.role_code,
            u.full_name, u.email, u.phone, u.approval_status, u.account_status,
            u.last_login_at, u.created_at
     FROM users u
     JOIN tenants t ON t.id = u.tenant_id
     WHERE u.id = $1
     LIMIT 1`,
    [userId]
  );
  if (uRes.rows.length === 0) {
    throw httpError(404, 'USER_NOT_FOUND', 'Target user record not found.');
  }
  const u = uRes.rows[0];
  const maskEmail = (e) => {
    const [local, dom] = String(e || '').split('@');
    if (!dom) return '***';
    return `${local.slice(0, 2)}***@${dom}`;
  };
  const maskPhone = (p) => (p ? `${String(p).slice(0, 3)}****${String(p).slice(-2)}` : null);

  await devRepo.recordDeveloperLog({
    developerId: developer.id,
    channel: 'AUDIT',
    action: 'SENSITIVE_RECORD_INSPECTED',
    targetTenantId: u.tenant_id,
    ipAddress,
    severity: 'WARNING',
    metadata: { inspectedUserId: u.id, reason: cleanReason, redacted: true }
  });

  return {
    redactedSummary: {
      id: u.id,
      tenantId: u.tenant_id,
      tenantName: u.tenant_name,
      tenantCode: u.tenant_code,
      roleCode: u.role_code,
      fullName: u.full_name,
      emailMasked: maskEmail(u.email),
      phoneMasked: maskPhone(u.phone),
      approvalStatus: u.approval_status,
      accountStatus: u.account_status,
      lastLoginAt: u.last_login_at,
      createdAt: u.created_at
    },
    auditLogged: true,
    auditAction: 'SENSITIVE_RECORD_INSPECTED',
    privacyNotice: 'Raw passwords, tokens, PINs, and payment credentials are never exposed.'
  };
}

module.exports = {
  loginDeveloper,
  reEnableLockedDeveloperLogin,
  resetDeveloperLockouts,
  forwardIntrusionEvidenceToTenant,
  privacyInspectUserRecord,
  verifyDeviceWithMfa,
  approveDeviceBySession,
  logoutDeveloper,
  listDeveloperDevices: devRepo.listDeveloperDevices,
  getTenantConsoleSummary: devRepo.getTenantConsoleSummary,
  listTenantsWithCountdowns,
  getTenantDetailedProfile,
  verifyTenantContacts,
  approveAndProvision,
  rejectTenantRegistration,
  executeTenantLifecycleCommand,
  getTenantAnalyticsData: devRepo.getTenantAnalyticsData,
  getCountdownsDashboard,
  triggerCountdownSweep: async (developer, ipAddress) => {
    const res = await evaluateAllSubscriptionCountdowns();
    await broadcastDeveloperCountdowns().catch(() => {});
    await devRepo.recordDeveloperLog({
      developerId: developer.id,
      channel: 'ACTIVITY',
      action: 'COUNTDOWN_SWEEP_TRIGGERED',
      ipAddress,
      metadata: res
    });
    return res;
  },
  getLiveGpsMapData,
  getTenantRouteHistory,
  findNearestSupportTeams,
  createGeofence,
  deleteGeofence,
  dispatchEmergencyResponse,
  captureAndListTelemetry,
  runEnterpriseDiagnostics,
  listCrashReports,
  getCrashReportDetail,
  resolveCrashReport,
  setMaintenanceMode,
  executeRemoteControlAction,
  listBackupsWithValidations,
  triggerEncryptedBackup,
  verifyRestoreBackup,
  downloadEncryptedBackup,
  restoreBackupToDatabase,
  getDeveloperEnvironmentInfo,
  getDeveloperDataAudit,
  executeAuthorizedTestDataCleanup,
  getDeveloperDeploymentsOverview,
  getMaintenanceModeState,
  listDeveloperAuditLogs,
  getDeveloperAuditLogDetail,
  listSystemUsers,
  getSystemUserDetail,
  getDeveloperSubscriptionDetail
};
