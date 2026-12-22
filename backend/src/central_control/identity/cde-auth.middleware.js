'use strict';

const repo = require('./cde-identity.repository');
const { verifyCentralAccessToken, CDE_REFRESH_COOKIE_NAME } = require('./cde-identity.service');

function parseCookies(cookieHeader) {
  const out = {};
  const raw = String(cookieHeader || '');
  if (!raw) return out;
  for (const part of raw.split(';')) {
    const idx = part.indexOf('=');
    if (idx <= 0) continue;
    const key = part.slice(0, idx).trim();
    const val = part.slice(idx + 1).trim();
    try {
      out[key] = decodeURIComponent(val);
    } catch (_) {
      out[key] = val;
    }
  }
  return out;
}

async function authenticateCentralDeveloper(req, res, next) {
  try {
    const authHeader = String(req.headers.authorization || '');
    const token = authHeader.startsWith('Bearer ') ? authHeader.slice(7).trim() : '';
    if (!token) {
      return res.status(401).json({
        success: false,
        error: { code: 'CENTRAL_AUTH_REQUIRED', message: 'Central Developer access token required.' }
      });
    }

    const decoded = verifyCentralAccessToken(token);
    const session = await repo.findSessionById(decoded.sessionId);
    if (!session || session.revoked_at || new Date(session.expires_at) <= new Date()) {
      return res.status(401).json({
        success: false,
        error: { code: 'CENTRAL_SESSION_REVOKED', message: 'Central Developer session is revoked or expired.' }
      });
    }

    const identity = await repo.findIdentityById(decoded.sub);
    if (!identity || identity.account_status !== 'ACTIVE') {
      return res.status(403).json({
        success: false,
        error: { code: 'CENTRAL_IDENTITY_INACTIVE', message: 'Central Developer account is not active.' }
      });
    }

    req.centralDev = {
      id: identity.id,
      email: identity.email,
      fullName: identity.full_name,
      roleCode: identity.role_code,
      permissions: identity.role_permissions || [],
      canApproveDualControl: Boolean(identity.can_approve_dual_control),
      sessionId: session.id
    };
    return next();
  } catch (err) {
    return res.status(401).json({
      success: false,
      error: { code: 'CENTRAL_TOKEN_INVALID', message: 'Invalid or expired Central Developer access token.' }
    });
  }
}

function getRefreshCookie(req) {
  const cookies = parseCookies(req.headers.cookie);
  return cookies[CDE_REFRESH_COOKIE_NAME] || '';
}

module.exports = {
  parseCookies,
  getRefreshCookie,
  authenticateCentralDeveloper
};
