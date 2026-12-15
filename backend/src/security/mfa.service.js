'use strict';

const { authenticator } = require('otplib');
const { config } = require('../config/env');

authenticator.options = {
  step: 30,
  window: 1
};

function generateTotpSecret(accountEmail) {
  const secret = authenticator.generateSecret();
  const otpauthUrl = authenticator.keyuri(accountEmail, config.developer.totpIssuer, secret);
  return { secret, otpauthUrl };
}

function verifyTotpCode(code, secret) {
  if (!code || !secret) {
    return false;
  }
  return authenticator.check(String(code).trim(), String(secret));
}

function generateCurrentTotpCode(secret) {
  return authenticator.generate(String(secret));
}

module.exports = {
  generateTotpSecret,
  verifyTotpCode,
  generateCurrentTotpCode
};
