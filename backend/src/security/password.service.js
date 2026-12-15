'use strict';

const bcrypt = require('bcryptjs');
const { config } = require('../config/env');

function validatePasswordStrength(password) {
  const issues = [];
  if (typeof password !== 'string' || password.length < 8) {
    issues.push('Password must be at least 8 characters long.');
  }
  if (!/[A-Z]/.test(password || '')) {
    issues.push('Password must contain at least one uppercase letter.');
  }
  if (!/[a-z]/.test(password || '')) {
    issues.push('Password must contain at least one lowercase letter.');
  }
  if (!/[0-9]/.test(password || '')) {
    issues.push('Password must contain at least one number.');
  }
  return { valid: issues.length === 0, issues };
}

async function hashPassword(plaintext) {
  const rounds = config.isTest ? 6 : Math.max(10, config.security.bcryptRounds);
  return bcrypt.hash(String(plaintext), rounds);
}

async function verifyPassword(plaintext, passwordHash) {
  if (!plaintext || !passwordHash) {
    return false;
  }
  return bcrypt.compare(String(plaintext), String(passwordHash));
}

module.exports = {
  validatePasswordStrength,
  hashPassword,
  verifyPassword
};
