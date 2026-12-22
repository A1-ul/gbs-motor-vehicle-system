'use strict';

const crypto = require('crypto');
const bcrypt = require('bcryptjs');
const { config } = require('../config/env');

const HAS_NATIVE_ARGON2 = typeof crypto.argon2Sync === 'function';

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

/**
 * Enterprise Password Hashing:
 * Uses native OpenSSL Argon2id (RFC 9106 PHC format) on Node 24+, falling back to
 * cryptographic scrypt only on older runtimes without native crypto.argon2Sync,
 * while transparently verifying legacy bcrypt ($2a$/$2b$) hashes for zero-downtime upgrades.
 */
async function hashPassword(plaintext) {
  const input = String(plaintext);
  if (HAS_NATIVE_ARGON2) {
    const memory = config.isTest ? 8192 : 32768; // KiB (32 MiB prod, 8 MiB fast test)
    const passes = config.isTest ? 2 : 3;
    const parallelism = 1;
    const salt = crypto.randomBytes(16);
    const derived = crypto.argon2Sync('argon2id', {
      message: input,
      nonce: salt,
      parallelism,
      tagLength: 32,
      memory,
      passes
    });
    return `$argon2id$v=19$m=${memory},t=${passes},p=${parallelism}$${salt.toString('base64')}$${derived.toString('base64')}`;
  }

  const salt = crypto.randomBytes(16);
  const derived = await new Promise((resolve, reject) => {
    crypto.scrypt(input, salt, 32, { N: config.isTest ? 1024 : 16384, r: 8, p: 1 }, (err, key) => {
      if (err) reject(err);
      else resolve(key);
    });
  });
  const nVal = config.isTest ? 1024 : 16384;
  return `$scrypt$N=${nVal},r=8,p=1$${salt.toString('base64')}$${derived.toString('base64')}`;
}

async function verifyPassword(plaintext, passwordHash) {
  if (!plaintext || !passwordHash) {
    return false;
  }
  const input = String(plaintext);
  const stored = String(passwordHash);

  if (stored.startsWith('$argon2id$')) {
    if (!HAS_NATIVE_ARGON2) return false;
    const parts = stored.split('$');
    // ['', 'argon2id', 'v=19', 'm=...,t=...,p=...', saltB64, hashB64]
    if (parts.length !== 6) return false;
    const params = Object.fromEntries(parts[3].split(',').map((kv) => kv.split('=')));
    const memory = Number(params.m);
    const passes = Number(params.t);
    const parallelism = Number(params.p);
    const salt = Buffer.from(parts[4], 'base64');
    const expected = Buffer.from(parts[5], 'base64');
    if (!memory || !passes || !parallelism || expected.length === 0) return false;
    const derived = crypto.argon2Sync('argon2id', {
      message: input,
      nonce: salt,
      parallelism,
      tagLength: expected.length,
      memory,
      passes
    });
    return derived.length === expected.length && crypto.timingSafeEqual(derived, expected);
  }

  if (stored.startsWith('$scrypt$')) {
    const parts = stored.split('$');
    if (parts.length !== 5) return false;
    const params = Object.fromEntries(parts[2].split(',').map((kv) => kv.split('=')));
    const N = Number(params.N) || 16384;
    const r = Number(params.r) || 8;
    const p = Number(params.p) || 1;
    const salt = Buffer.from(parts[3], 'base64');
    const expected = Buffer.from(parts[4], 'base64');
    const derived = await new Promise((resolve, reject) => {
      crypto.scrypt(input, salt, expected.length, { N, r, p }, (err, key) => {
        if (err) reject(err);
        else resolve(key);
      });
    });
    return derived.length === expected.length && crypto.timingSafeEqual(derived, expected);
  }

  // Backward compatibility with legacy bcrypt ($2a$/$2b$) hashes
  if (stored.startsWith('$2a$') || stored.startsWith('$2b$') || stored.startsWith('$2y$')) {
    return bcrypt.compare(input, stored);
  }

  return false;
}

function needsRehash(passwordHash) {
  const stored = String(passwordHash || '');
  if (HAS_NATIVE_ARGON2) {
    return !stored.startsWith('$argon2id$');
  }
  return !stored.startsWith('$scrypt$');
}

function getActivePasswordAlgorithm() {
  return HAS_NATIVE_ARGON2 ? 'argon2id' : 'scrypt';
}

module.exports = {
  validatePasswordStrength,
  hashPassword,
  verifyPassword,
  needsRehash,
  getActivePasswordAlgorithm
};
