'use strict';

const jwt = require('jsonwebtoken');
const { config } = require('../config/env');
const { randomHex, sha256Hex } = require('./crypto.service');

function signAccessToken(payload) {
  return jwt.sign(
    {
      sub: payload.userId,
      tenantId: payload.tenantId,
      roleCode: payload.roleCode,
      competenceTier: payload.competenceTier,
      isDemoSandbox: Boolean(payload.isDemoSandbox),
      scope: 'TENANT_USER'
    },
    config.security.jwtAccessSecret,
    { expiresIn: config.security.jwtAccessExpiresIn, issuer: 'gbs-uimdes' }
  );
}

function verifyAccessToken(token) {
  const decoded = jwt.verify(token, config.security.jwtAccessSecret, { issuer: 'gbs-uimdes' });
  if (decoded.scope !== 'TENANT_USER') {
    throw new Error('Invalid token scope.');
  }
  return decoded;
}

function signDeveloperToken(payload) {
  return jwt.sign(
    {
      sub: payload.developerId,
      sessionId: payload.sessionId,
      deviceId: payload.deviceId,
      roleCode: 'DEVELOPER',
      mfaVerified: Boolean(payload.mfaVerified),
      scope: 'DEVELOPER_CONTROL'
    },
    config.security.developerJwtSecret,
    { expiresIn: '2h', issuer: 'gbs-uimdes-dev' }
  );
}

function verifyDeveloperToken(token) {
  const decoded = jwt.verify(token, config.security.developerJwtSecret, { issuer: 'gbs-uimdes-dev' });
  if (decoded.scope !== 'DEVELOPER_CONTROL' || decoded.roleCode !== 'DEVELOPER') {
    throw new Error('Invalid developer token scope.');
  }
  return decoded;
}

function generateRefreshToken() {
  const rawToken = randomHex(48);
  const tokenHash = sha256Hex(rawToken);
  const expiresAt = new Date(Date.now() + 7 * 24 * 60 * 60 * 1000);
  return { rawToken, tokenHash, expiresAt };
}

module.exports = {
  signAccessToken,
  verifyAccessToken,
  signDeveloperToken,
  verifyDeveloperToken,
  generateRefreshToken
};
