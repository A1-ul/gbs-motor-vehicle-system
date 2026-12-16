'use strict';

const { verifyDeveloperToken } = require('../security/token.service');
const { query } = require('../config/database');

async function logDevSecurityFailure(action, ipAddress, deviceFingerprint, metadata = {}) {
  await query(
    `INSERT INTO developer_audit_logs (log_channel, action, ip_address, device_fingerprint, severity, metadata)
     VALUES ('SECURITY', $1, $2, $3, 'HIGH', $4)`,
    [action, ipAddress || null, deviceFingerprint || null, JSON.stringify(metadata)]
  ).catch(() => {});
}

/**
 * Mandatory Hidden Developer Control Center Auth Middleware:
 * Enforces isolated Developer JWT scope, active account, verified trusted device,
 * active unrevoked session, and verified TOTP MFA status.
 */
async function authenticateDeveloper(req, res, next) {
  try {
    const authHeader = req.headers.authorization || '';
    if (!authHeader.startsWith('Bearer ')) {
      return res.status(401).json({
        success: false,
        error: { code: 'DEVELOPER_UNAUTHORIZED', message: 'Developer authentication token is required.' }
      });
    }

    const token = authHeader.slice(7).trim();
    let decoded;
    try {
      decoded = verifyDeveloperToken(token);
    } catch (_) {
      await logDevSecurityFailure('DEVELOPER_TOKEN_REJECTED', req.ip, null, { path: req.originalUrl });
      return res.status(401).json({
        success: false,
        error: { code: 'DEVELOPER_INVALID_TOKEN', message: 'Invalid or expired developer control token.' }
      });
    }

    if (!decoded.mfaVerified) {
      await logDevSecurityFailure('DEVELOPER_MFA_MISSING', req.ip, null, { developerId: decoded.sub });
      return res.status(403).json({
        success: false,
        error: { code: 'DEVELOPER_MFA_REQUIRED', message: 'Multi-factor authentication is mandatory.' }
      });
    }

    const resSession = await query(
      `SELECT ds.id AS session_id, ds.mfa_verified, ds.expires_at, ds.revoked_at,
              da.id AS developer_id, da.email, da.full_name, da.account_status, da.mfa_enabled,
              dd.id AS device_id, dd.device_fingerprint, dd.device_label, dd.is_verified AS device_verified
       FROM developer_sessions ds
       JOIN developer_accounts da ON da.id = ds.developer_id
       JOIN developer_devices dd ON dd.id = ds.device_id
       WHERE ds.id = $1 AND ds.developer_id = $2 AND ds.device_id = $3`,
      [decoded.sessionId, decoded.sub, decoded.deviceId]
    );

    if (resSession.rows.length === 0) {
      await logDevSecurityFailure('DEVELOPER_SESSION_NOT_FOUND', req.ip, null, { sessionId: decoded.sessionId });
      return res.status(401).json({
        success: false,
        error: { code: 'DEVELOPER_SESSION_INVALID', message: 'Developer session does not exist.' }
      });
    }

    const row = resSession.rows[0];
    if (row.revoked_at || new Date(row.expires_at).getTime() <= Date.now()) {
      return res.status(401).json({
        success: false,
        error: { code: 'DEVELOPER_SESSION_EXPIRED', message: 'Developer session has expired or been revoked.' }
      });
    }

    if (row.account_status !== 'ACTIVE') {
      return res.status(403).json({
        success: false,
        error: { code: 'DEVELOPER_ACCOUNT_LOCKED', message: 'Developer account is locked.' }
      });
    }

    if (!row.device_verified) {
      await logDevSecurityFailure('DEVELOPER_UNVERIFIED_DEVICE_BLOCKED', req.ip, row.device_fingerprint, {
        developerId: row.developer_id,
        deviceId: row.device_id
      });
      return res.status(403).json({
        success: false,
        error: { code: 'DEVELOPER_DEVICE_UNVERIFIED', message: 'Developer device verification is required.' }
      });
    }

    req.developer = {
      id: row.developer_id,
      email: row.email,
      fullName: row.full_name,
      sessionId: row.session_id,
      deviceId: row.device_id,
      deviceFingerprint: row.device_fingerprint,
      deviceLabel: row.device_label,
      mfaVerified: Boolean(row.mfa_verified)
    };

    query('UPDATE developer_devices SET last_seen_at = NOW(), ip_address = $2 WHERE id = $1', [row.device_id, req.ip || null]).catch(() => {});

    return next();
  } catch (err) {
    return next(err);
  }
}

module.exports = {
  authenticateDeveloper
};
