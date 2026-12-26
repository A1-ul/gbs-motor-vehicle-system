'use strict';

const { getPrimaryPool } = require('../config/database');
const { getSocketServer } = require('../realtime/socket.server');

const LOCKOUT_DURATION_MS = 30 * 60 * 1000;
const MAX_FAILED_ATTEMPTS = 2;

function buildLockKey(ipAddress, deviceFingerprint) {
  const cleanIp = String(ipAddress || 'unknown').trim().slice(0, 80);
  const cleanFp = String(deviceFingerprint || 'default').trim().slice(0, 120);
  return `${cleanIp}::${cleanFp}`;
}

function sanitizeImageDataUrl(raw) {
  if (typeof raw !== 'string') return null;
  const trimmed = raw.trim();
  if (!/^data:image\/(jpeg|jpg|png|webp);base64,[A-Za-z0-9+/=]+$/i.test(trimmed)) {
    return null;
  }
  return trimmed.length <= 650000 ? trimmed : null;
}

function normalizeCoordinates(lat, lng) {
  const nLat = Number(lat);
  const nLng = Number(lng);
  if (!Number.isFinite(nLat) || !Number.isFinite(nLng)) {
    return { gpsLatitude: null, gpsLongitude: null, googleMapsUrl: null };
  }
  if (nLat < -90 || nLat > 90 || nLng < -180 || nLng > 180) {
    return { gpsLatitude: null, gpsLongitude: null, googleMapsUrl: null };
  }
  return {
    gpsLatitude: nLat,
    gpsLongitude: nLng,
    googleMapsUrl: `https://www.google.com/maps?q=${nLat.toFixed(6)},${nLng.toFixed(6)}`
  };
}

async function getLockoutStatus({ ipAddress, deviceFingerprint }) {
  const lockKey = buildLockKey(ipAddress, deviceFingerprint);
  const pool = getPrimaryPool();
  const res = await pool.query(
    `SELECT lock_key, failed_attempts, locked_until, last_attempt_at
     FROM developer_login_lockouts
     WHERE lock_key = $1`,
    [lockKey]
  );

  if (res.rows.length === 0) {
    return {
      locked: false,
      failedAttempts: 0,
      maxAttemptsBeforeLockout: MAX_FAILED_ATTEMPTS,
      lockedUntil: null,
      remainingSeconds: 0
    };
  }

  const row = res.rows[0];
  const now = Date.now();
  const lockedUntilMs = row.locked_until ? new Date(row.locked_until).getTime() : 0;
  const locked = lockedUntilMs > now;
  const remainingSeconds = locked ? Math.max(1, Math.ceil((lockedUntilMs - now) / 1000)) : 0;

  return {
    locked,
    failedAttempts: Number(row.failed_attempts || 0),
    maxAttemptsBeforeLockout: MAX_FAILED_ATTEMPTS,
    lockedUntil: locked ? new Date(lockedUntilMs).toISOString() : null,
    remainingSeconds
  };
}

async function lookupMatchedUserTenant(submittedEmail) {
  if (!submittedEmail) return null;
  const pool = getPrimaryPool();
  const res = await pool.query(
    `SELECT u.id AS user_id, u.role_code, u.tenant_id, t.name AS tenant_name
     FROM users u
     JOIN tenants t ON t.id = u.tenant_id
     WHERE LOWER(u.email) = LOWER($1)
     ORDER BY u.created_at DESC
     LIMIT 1`,
    [String(submittedEmail).trim()]
  );
  return res.rows[0] || null;
}

async function recordIntrusionAndEvaluateLockout({
  submittedEmail,
  ipAddress,
  deviceFingerprint,
  userAgent,
  gpsLatitude,
  gpsLongitude,
  capturedImageDataUrl,
  attemptOutcome
}) {
  const lockKey = buildLockKey(ipAddress, deviceFingerprint);
  const pool = getPrimaryPool();

  const existing = await getLockoutStatus({ ipAddress, deviceFingerprint });
  const nextFailures = existing.locked ? existing.failedAttempts + 1 : existing.failedAttempts + 1;
  const shouldLock = existing.locked || nextFailures >= MAX_FAILED_ATTEMPTS;
  const lockedUntilDate = existing.locked && existing.lockedUntil
    ? new Date(existing.lockedUntil)
    : (shouldLock ? new Date(Date.now() + LOCKOUT_DURATION_MS) : null);

  await pool.query(
    `INSERT INTO developer_login_lockouts
      (lock_key, ip_address, device_fingerprint, failed_attempts, locked_until, last_attempt_at, updated_at)
     VALUES ($1,$2,$3,$4,$5,NOW(),NOW())
     ON CONFLICT (lock_key) DO UPDATE SET
      failed_attempts = EXCLUDED.failed_attempts,
      locked_until = COALESCE(EXCLUDED.locked_until, developer_login_lockouts.locked_until),
      last_attempt_at = NOW(),
      updated_at = NOW()`,
    [lockKey, String(ipAddress || 'unknown').slice(0, 120), String(deviceFingerprint || 'default').slice(0, 255), nextFailures, lockedUntilDate]
  );

  const matched = await lookupMatchedUserTenant(submittedEmail).catch(() => null);
  const coords = normalizeCoordinates(gpsLatitude, gpsLongitude);
  const cleanImage = sanitizeImageDataUrl(capturedImageDataUrl);
  const finalOutcome = shouldLock && !existing.locked ? `${attemptOutcome}_LOCKED_30M` : attemptOutcome;

  const insRes = await pool.query(
    `INSERT INTO developer_intrusion_attempts
      (submitted_email, ip_address, device_fingerprint, user_agent,
       gps_latitude, gps_longitude, google_maps_url, captured_image_data_url,
       matched_user_id, matched_tenant_id, matched_tenant_name, matched_user_role,
       attempt_outcome, locked_until)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14)
     RETURNING id, attempt_uid, submitted_email, ip_address, device_fingerprint,
               google_maps_url, matched_tenant_name, matched_user_role, attempt_outcome, locked_until, created_at`,
    [
      submittedEmail ? String(submittedEmail).slice(0, 255) : null,
      String(ipAddress || 'unknown').slice(0, 120),
      String(deviceFingerprint || 'default').slice(0, 255),
      userAgent ? String(userAgent).slice(0, 500) : null,
      coords.gpsLatitude,
      coords.gpsLongitude,
      coords.googleMapsUrl,
      cleanImage,
      matched ? matched.user_id : null,
      matched ? matched.tenant_id : null,
      matched ? matched.tenant_name : null,
      matched ? matched.role_code : null,
      finalOutcome,
      lockedUntilDate
    ]
  );

  const remainingSeconds = lockedUntilDate
    ? Math.max(1, Math.ceil((lockedUntilDate.getTime() - Date.now()) / 1000))
    : 0;

  try {
    const io = getSocketServer();
    if (io) {
      io.of('/developer').emit('developer:intrusion-alert', {
        attempt: {
          ...insRes.rows[0],
          gps_latitude: coords.gpsLatitude,
          gps_longitude: coords.gpsLongitude,
          has_captured_photo: Boolean(cleanImage)
        },
        locked: shouldLock,
        remainingSeconds,
        emittedAt: new Date().toISOString()
      });
    }
  } catch (_) {}

  return {
    locked: shouldLock,
    failedAttempts: nextFailures,
    remainingAttemptsBeforeLockout: Math.max(0, MAX_FAILED_ATTEMPTS - nextFailures),
    lockedUntil: lockedUntilDate ? lockedUntilDate.toISOString() : null,
    remainingSeconds,
    intrusionAttempt: insRes.rows[0]
  };
}

async function clearLockout({ ipAddress, deviceFingerprint }) {
  const lockKey = buildLockKey(ipAddress, deviceFingerprint);
  const pool = getPrimaryPool();
  await pool.query(
    `UPDATE developer_login_lockouts
     SET failed_attempts = 0, locked_until = NULL, updated_at = NOW()
     WHERE lock_key = $1`,
    [lockKey]
  ).catch(() => {});
}

async function resetLockouts({ deviceFingerprint = null, ipAddress = null } = {}) {
  const pool = getPrimaryPool();
  if (deviceFingerprint && ipAddress) {
    await clearLockout({ ipAddress, deviceFingerprint });
    return { scope: 'SPECIFIC_KEY', clearedCount: 1 };
  }
  if (deviceFingerprint) {
    const r = await pool.query(
      `UPDATE developer_login_lockouts
       SET failed_attempts = 0, locked_until = NULL, updated_at = NOW()
       WHERE device_fingerprint = $1`,
      [String(deviceFingerprint)]
    );
    return { scope: 'DEVICE_FINGERPRINT', clearedCount: r.rowCount || 0 };
  }
  const r = await pool.query(
    `UPDATE developer_login_lockouts
     SET failed_attempts = 0, locked_until = NULL, updated_at = NOW()
     WHERE locked_until IS NOT NULL OR failed_attempts > 0`
  );
  return { scope: 'ALL_ACTIVE_LOCKOUTS', clearedCount: r.rowCount || 0 };
}

async function getIntrusionAttemptById(eventId) {
  const pool = getPrimaryPool();
  const res = await pool.query(
    `SELECT id, attempt_uid, submitted_email, ip_address, device_fingerprint, user_agent,
            gps_latitude, gps_longitude, google_maps_url,
            (captured_image_data_url IS NOT NULL) AS has_captured_photo,
            matched_user_id, matched_tenant_id, matched_tenant_name, matched_user_role,
            attempt_outcome, locked_until, created_at
     FROM developer_intrusion_attempts
     WHERE id::text = $1 OR attempt_uid::text = $1
     LIMIT 1`,
    [String(eventId)]
  );
  return res.rows[0] || null;
}

async function listIntrusionAttempts(limit = 50) {
  const pool = getPrimaryPool();
  const safeLimit = Math.min(200, Math.max(1, Number(limit) || 50));
  const res = await pool.query(
    `SELECT id, attempt_uid, submitted_email, ip_address, device_fingerprint, user_agent,
            gps_latitude, gps_longitude, google_maps_url,
            (captured_image_data_url IS NOT NULL) AS has_captured_photo,
            captured_image_data_url,
            matched_user_id, matched_tenant_id, matched_tenant_name, matched_user_role,
            attempt_outcome, locked_until, created_at
     FROM developer_intrusion_attempts
     ORDER BY created_at DESC
     LIMIT $1`,
    [safeLimit]
  );
  return res.rows;
}

module.exports = {
  LOCKOUT_DURATION_MS,
  MAX_FAILED_ATTEMPTS,
  getLockoutStatus,
  recordIntrusionAndEvaluateLockout,
  clearLockout,
  resetLockouts,
  getIntrusionAttemptById,
  listIntrusionAttempts
};
