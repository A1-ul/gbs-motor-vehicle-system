'use strict';

const svc = require('./cde-identity.service');
const { getRefreshCookie } = require('./cde-auth.middleware');

async function identify(req, res, next) {
  try {
    const out = await svc.identifyDeveloperAccount(req.body.email);
    res.status(200).json({ success: true, ...out });
  } catch (err) {
    next(err);
  }
}

async function login(req, res, next) {
  try {
    const out = await svc.loginCentralDeveloper({
      ...req.body,
      ipAddress: req.ip,
      userAgent: req.headers['user-agent'] || null
    });
    res.setHeader('Set-Cookie', out.refreshCookieHeader);
    res.status(200).json({
      success: true,
      accessToken: out.accessToken,
      accessTokenExpiresInSec: out.accessTokenExpiresInSec,
      mfaMethod: out.mfaMethod,
      session: out.session,
      developer: out.developer
    });
  } catch (err) {
    next(err);
  }
}

async function refresh(req, res, next) {
  try {
    const rawRefreshToken = getRefreshCookie(req);
    const out = await svc.rotateCentralSession({
      rawRefreshToken,
      ipAddress: req.ip,
      userAgent: req.headers['user-agent'] || null
    });
    res.setHeader('Set-Cookie', out.refreshCookieHeader);
    res.status(200).json({
      success: true,
      accessToken: out.accessToken,
      accessTokenExpiresInSec: out.accessTokenExpiresInSec,
      session: out.session
    });
  } catch (err) {
    next(err);
  }
}

async function logout(req, res, next) {
  try {
    const out = await svc.logoutCentralSession(req.centralDev?.sessionId);
    res.setHeader('Set-Cookie', out.clearCookieHeader);
    res.status(200).json({ success: true, message: 'Central Developer session revoked.' });
  } catch (err) {
    next(err);
  }
}

async function me(req, res, next) {
  try {
    const out = await svc.getCentralProfile(req.centralDev.id);
    res.status(200).json({ success: true, ...out });
  } catch (err) {
    next(err);
  }
}

async function revokeSession(req, res, next) {
  try {
    const out = await svc.revokeSessionForIdentity(req.centralDev.id, req.params.sessionId);
    res.status(200).json({ success: true, ...out });
  } catch (err) {
    next(err);
  }
}

async function revokeAllSessions(req, res, next) {
  try {
    const out = await svc.revokeAllMySessions(req.centralDev.id);
    res.setHeader('Set-Cookie', out.clearCookieHeader);
    res.status(200).json({ success: true, revokedCount: out.revokedCount });
  } catch (err) {
    next(err);
  }
}

async function generateRecoveryCodes(req, res, next) {
  try {
    const out = await svc.generateEmergencyRecoveryCodes(req.centralDev.id);
    res.status(201).json({ success: true, ...out });
  } catch (err) {
    next(err);
  }
}

async function googleOidcStatus(_req, res) {
  res.status(200).json({ success: true, googleOidc: svc.getGoogleOidcStatus() });
}

async function listIdentities(_req, res, next) {
  try {
    const identities = await svc.listDeveloperIdentities();
    res.status(200).json({ success: true, identities });
  } catch (err) {
    next(err);
  }
}

async function listRoles(_req, res, next) {
  try {
    const roles = await svc.listDeveloperRoles();
    res.status(200).json({ success: true, roles });
  } catch (err) {
    next(err);
  }
}

async function createIdentity(req, res, next) {
  try {
    const out = await svc.createIndividualDeveloper(req.centralDev, req.body);
    res.status(201).json({ success: true, ...out });
  } catch (err) {
    next(err);
  }
}

module.exports = {
  identify,
  login,
  refresh,
  logout,
  me,
  revokeSession,
  revokeAllSessions,
  generateRecoveryCodes,
  googleOidcStatus,
  listIdentities,
  listRoles,
  createIdentity
};
