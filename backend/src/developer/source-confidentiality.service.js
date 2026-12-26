'use strict';

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { query } = require('../config/database');
const { verifyPassword } = require('../security/password.service');
const { encryptText, decryptText } = require('../security/crypto.service');
const devRepo = require('./developer.repository');
const lockoutSvc = require('./developer-security-lockout.service');

const REPO_ROOT = path.resolve(__dirname, '../../..');
const VAULT_TTL_MS = 10 * 60 * 1000;

const PROTECTED_CORE_FILES = [
  'server.js',
  'backend/src/app.js',
  'backend/src/config/env.js',
  'backend/src/authentication/auth.service.js',
  'backend/src/middleware/security-hardening.middleware.js',
  'backend/src/developer/source-confidentiality.service.js',
  'frontend/vite.config.js'
];

function createHttpError(statusCode, code, message, details = null) {
  const err = new Error(message);
  err.statusCode = statusCode;
  err.code = code;
  if (details) err.details = details;
  return err;
}

async function unlockDeveloperSourceVault({ developer, password, ipAddress, deviceFingerprint, userAgent }) {
  if (!developer || !developer.id) {
    throw createHttpError(401, 'DEVELOPER_AUTH_REQUIRED', 'Developer session required.');
  }
  const suppliedPassword = String(password || '');
  if (!suppliedPassword) {
    throw createHttpError(400, 'PASSWORD_REQUIRED', 'Your permanent Developer password is required to unlock the encrypted source code vault.');
  }

  const res = await query(
    `SELECT id, email, password_hash, account_status
     FROM public.developer_accounts
     WHERE id = $1
     LIMIT 1`,
    [developer.id]
  );
  const dev = res.rows[0];
  if (!dev || dev.account_status !== 'ACTIVE') {
    throw createHttpError(403, 'DEVELOPER_ACCOUNT_LOCKED', 'Developer account is inactive.');
  }

  const valid = await verifyPassword(suppliedPassword, dev.password_hash);
  if (!valid) {
    await devRepo.recordDeveloperLog({
      developerId: dev.id,
      channel: 'SECURITY',
      action: 'SOURCE_VAULT_INVALID_PASSWORD',
      ipAddress,
      deviceFingerprint,
      severity: 'HIGH'
    }).catch(() => {});

    const evalRes = await lockoutSvc.recordIntrusionAndEvaluateLockout({
      submittedEmail: dev.email,
      ipAddress,
      deviceFingerprint,
      userAgent,
      attemptOutcome: 'SOURCE_VAULT_BAD_PASSWORD'
    }).catch(() => ({ locked: false, remainingAttemptsBeforeLockout: 1 }));

    if (evalRes.locked) {
      throw createHttpError(423, 'DEVELOPER_LOGIN_LOCKED_30M', 'Repeated invalid source-vault password attempts triggered a 30-minute security lockout.', evalRes);
    }
    throw createHttpError(401, 'DEVELOPER_SOURCE_PASSWORD_INVALID', 'Invalid Developer password for source code decryption.', {
      remainingAttemptsBeforeLockout: evalRes.remainingAttemptsBeforeLockout
    });
  }

  const issuedAt = Date.now();
  const expiresAt = issuedAt + VAULT_TTL_MS;
  const unlockToken = encryptText(JSON.stringify({
    devId: dev.id,
    email: dev.email,
    scope: 'GBS_SOURCE_VAULT',
    issuedAt,
    expiresAt
  }));

  await Promise.all([
    devRepo.recordDeveloperLog({
      developerId: dev.id,
      channel: 'SECURITY',
      action: 'SOURCE_VAULT_UNLOCKED',
      ipAddress,
      deviceFingerprint,
      severity: 'INFO',
      metadata: { expiresAt: new Date(expiresAt).toISOString() }
    }),
    devRepo.recordDeveloperLog({
      developerId: dev.id,
      channel: 'AUDIT',
      action: 'SOURCE_VAULT_UNLOCKED',
      ipAddress,
      deviceFingerprint,
      severity: 'INFO',
      metadata: { protectedFilesCount: PROTECTED_CORE_FILES.length }
    })
  ]).catch(() => {});

  return {
    unlocked: true,
    unlockToken,
    expiresAt: new Date(expiresAt).toISOString(),
    protectedFilesCount: PROTECTED_CORE_FILES.length
  };
}

function verifySourceUnlockToken(unlockToken, developerId) {
  if (!unlockToken || typeof unlockToken !== 'string') {
    throw createHttpError(403, 'SOURCE_VAULT_LOCKED', 'Encrypted source code vault is locked. Re-enter the Developer password to inspect protected manifests.');
  }
  let parsed;
  try {
    parsed = JSON.parse(decryptText(unlockToken));
  } catch (_) {
    throw createHttpError(403, 'SOURCE_VAULT_LOCKED', 'Source code unlock token is invalid or tampered.');
  }
  if (!parsed || parsed.scope !== 'GBS_SOURCE_VAULT' || parsed.devId !== developerId || Date.now() > Number(parsed.expiresAt || 0)) {
    throw createHttpError(403, 'SOURCE_VAULT_EXPIRED', 'Source code unlock session expired. Verify your Developer password again.');
  }
  return parsed;
}

function getConfidentialityPostureSummary() {
  const viteConfigPath = path.join(REPO_ROOT, 'frontend/vite.config.js');
  const viteSrc = fs.existsSync(viteConfigPath) ? fs.readFileSync(viteConfigPath, 'utf8') : '';
  const sourceMapsDisabled = /sourcemap\s*:\s*false/.test(viteSrc);

  const distAssetsDir = path.join(REPO_ROOT, 'frontend/dist/assets');
  let distMapFilesCount = 0;
  if (fs.existsSync(distAssetsDir)) {
    distMapFilesCount = fs.readdirSync(distAssetsDir).filter((f) => f.endsWith('.map')).length;
  }

  return {
    confidentialityEnforced: true,
    publicHttpSourceBlocked: true,
    sourceMapsDisabled,
    distMapFilesCount,
    protectedFilesCount: PROTECTED_CORE_FILES.length
  };
}

function getProtectedSourceManifest({ developer, unlockToken, filePath = null }) {
  verifySourceUnlockToken(unlockToken, developer.id);

  const manifest = PROTECTED_CORE_FILES.map((relPath) => {
    const absPath = path.join(REPO_ROOT, relPath);
    if (!fs.existsSync(absPath)) {
      return { path: relPath, exists: false, sizeBytes: 0, sha256: null };
    }
    const content = fs.readFileSync(absPath);
    return {
      path: relPath,
      exists: true,
      sizeBytes: content.length,
      sha256: crypto.createHash('sha256').update(content).digest('hex'),
      encryptedEnvelopeAlgorithm: 'AES-256-GCM'
    };
  });

  let encryptedPreview = null;
  if (filePath) {
    const cleanRel = String(filePath).replace(/\\/g, '/').replace(/^\/+/, '');
    if (!PROTECTED_CORE_FILES.includes(cleanRel)) {
      throw createHttpError(403, 'SOURCE_FILE_NOT_ALLOWLISTED', 'Requested file is outside the allowlisted source integrity manifest.');
    }
    const raw = fs.readFileSync(path.join(REPO_ROOT, cleanRel), 'utf8');
    encryptedPreview = {
      path: cleanRel,
      linesCount: raw.split(/\r?\n/).length,
      integritySha256: crypto.createHash('sha256').update(raw, 'utf8').digest('hex'),
      aes256GcmCiphertext: encryptText(raw.slice(0, 4000))
    };
  }

  return {
    posture: getConfidentialityPostureSummary(),
    manifest,
    encryptedPreview
  };
}

module.exports = {
  PROTECTED_CORE_FILES,
  unlockDeveloperSourceVault,
  getConfidentialityPostureSummary,
  getProtectedSourceManifest
};
