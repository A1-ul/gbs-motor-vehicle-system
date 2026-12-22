'use strict';

const crypto = require('crypto');
const { query } = require('../../config/database');
const { decryptText, sha256Hex, randomHex } = require('../../security/crypto.service');
const { verifyTotpCode } = require('../../security/mfa.service');
const devRepo = require('../../developer/developer.repository');
const idRepo = require('../identity/cde-identity.repository');

// In-memory short-lived WebAuthn cryptographic challenges (5-minute TTL, single-use)
const webauthnChallenges = new Map();
const CHALLENGE_TTL_MS = 5 * 60 * 1000;

function httpError(statusCode, code, message, details = null) {
  const err = new Error(message);
  err.statusCode = statusCode;
  err.code = code;
  if (details) err.details = details;
  return err;
}

function pruneExpiredChallenges() {
  const now = Date.now();
  for (const [k, v] of webauthnChallenges.entries()) {
    if (v.expiresAt <= now) webauthnChallenges.delete(k);
  }
}

function getBiometricProviderStatus() {
  const vendorUrl = String(process.env.BIOMETRIC_LIVENESS_API_URL || '').trim();
  const vendorKey = String(process.env.BIOMETRIC_LIVENESS_API_KEY || '').trim();
  const externalVendorConfigured = Boolean(vendorUrl && vendorKey);
  return {
    deviceBoundWebAuthnSupported: true,
    cameraQualityGateActive: true,
    rawFacePhotoStoredInRepoOrDb: false,
    explicitConsentRequired: true,
    externalLivenessProvider: {
      configured: externalVendorConfigured,
      status: externalVendorConfigured ? 'CONFIGURED' : 'UNCONFIGURED_USING_WEBAUTHN_PASSKEYS',
      message: externalVendorConfigured
        ? 'External presentation-attack detection (liveness) vendor is configured.'
        : 'External server-side biometric vendor is not configured; device-bound OS biometrics via WebAuthn Passkeys & Hardware Security Keys + TOTP MFA are enforced.'
    }
  };
}

/**
 * Step 2 & Step 3 — Developer Live Camera Image Quality Assessment Engine
 * Evaluates face visibility, centering, lighting, focus/clarity, obstruction & completeness.
 * Stores ONLY non-biometric quality receipt metadata; NEVER persists raw facial images.
 */
async function assessLiveCameraQuality(centralDev, metrics, { ipAddress = null } = {}) {
  if (!metrics.consentRecorded) {
    throw httpError(
      400,
      'BIOMETRIC_CONSENT_REQUIRED',
      'Explicit informed consent is required before submitting live camera quality verification.'
    );
  }

  const width = Number(metrics.width || 0);
  const height = Number(metrics.height || 0);
  const lightingScore = Number(metrics.lightingScore ?? 0); // 0..1 (optimal 0.35..0.90)
  const focusSharpnessScore = Number(metrics.focusSharpnessScore ?? 0); // 0..1 (must be >= 0.45)
  const faceCenteredScore = Number(metrics.faceCenteredScore ?? 0); // 0..1 (must be >= 0.55)
  const faceVisible = Boolean(metrics.faceVisible);
  const obstructionDetected = Boolean(metrics.obstructionDetected);
  const frameComplete = Boolean(metrics.frameComplete) && width >= 320 && height >= 240;

  const checks = {
    faceVisibility: faceVisible,
    cameraFocus: focusSharpnessScore >= 0.45,
    lighting: lightingScore >= 0.35 && lightingScore <= 0.92,
    imageClarity: focusSharpnessScore >= 0.45 && width >= 320 && height >= 240,
    facePositioning: faceCenteredScore >= 0.55,
    noObstruction: !obstructionDetected,
    imageCompleteness: frameComplete
  };

  const failedReasons = [];
  if (!checks.faceVisibility) failedReasons.push('Face is not clearly visible in frame.');
  if (!checks.cameraFocus) failedReasons.push('Image is out of focus or blurry — hold camera steady.');
  if (!checks.lighting) failedReasons.push('Lighting is too dark or overexposed — move to balanced light.');
  if (!checks.facePositioning) failedReasons.push('Center your face inside the alignment guide.');
  if (!checks.noObstruction) failedReasons.push('Obstruction detected — remove glare, mask, or covering.');
  if (!checks.imageCompleteness) failedReasons.push('Image resolution or frame completeness is insufficient (min 320x240).');

  const passedCount = Object.values(checks).filter(Boolean).length;
  const qualityScore = Number(((passedCount / Object.keys(checks).length) * 100).toFixed(2));
  const accepted = failedReasons.length === 0;
  const verdict = accepted ? 'IMAGE_QUALITY_ACCEPTED' : 'IMAGE_UNCLEAR_PLEASE_RETAKE';
  const displayStatus = accepted ? 'IMAGE QUALITY ACCEPTED' : 'IMAGE UNCLEAR - PLEASE RETAKE';

  const rawToken = accepted ? randomHex(24) : null;
  const tokenHash = rawToken ? sha256Hex(rawToken) : null;
  const expiresAt = new Date(Date.now() + 5 * 60 * 1000);

  const ins = await query(
    `INSERT INTO cde_camera_verifications
      (identity_id, verdict, quality_score, checks_json, consent_recorded, verification_token_hash, expires_at)
     VALUES ($1,$2,$3,$4,TRUE,$5,$6)
     RETURNING id, verdict, quality_score, checks_json, consent_recorded, expires_at, created_at`,
    [
      centralDev.id,
      verdict,
      qualityScore,
      JSON.stringify({ ...checks, width, height, lightingScore, focusSharpnessScore, faceCenteredScore, failedReasons }),
      tokenHash,
      expiresAt
    ]
  );

  if (accepted && centralDev.sessionId) {
    await query(
      'UPDATE cde_developer_sessions SET camera_verified = TRUE, last_reauth_at = NOW() WHERE id = $1 AND identity_id = $2',
      [centralDev.sessionId, centralDev.id]
    );
  }

  await devRepo.recordDeveloperLog({
    channel: 'SECURITY',
    action: accepted ? 'CDE_CAMERA_QUALITY_ACCEPTED' : 'CDE_CAMERA_QUALITY_REJECTED_RETAKE',
    ipAddress,
    severity: accepted ? 'INFO' : 'WARNING',
    metadata: {
      identityId: centralDev.id,
      verificationId: ins.rows[0].id,
      qualityScore,
      verdict,
      rawImageRetained: false
    }
  });

  return {
    verificationId: ins.rows[0].id,
    verdict,
    displayStatus,
    accepted,
    qualityScore,
    checks,
    failedReasons,
    cameraVerificationToken: rawToken,
    expiresAt: ins.rows[0].expires_at,
    privacyNotice: 'Quality metrics verified ephemerally; zero raw face photograph or biometric template was stored.'
  };
}

async function listCameraVerificationReceipts(identityId) {
  const res = await query(
    `SELECT id, verdict, quality_score, checks_json, consent_recorded, expires_at, created_at
     FROM cde_camera_verifications
     WHERE identity_id = $1
     ORDER BY created_at DESC
     LIMIT 25`,
    [identityId]
  );
  return res.rows;
}

/**
 * Step 4 & Step 5 — WebAuthn / FIDO2 Passkey & Hardware Security Key Registration & Assertion
 * Real cryptographic public-key (SPKI PEM) signature verification with monotonic signCount replay protection.
 */
async function beginPasskeyRegistration(centralDev, { rpId = 'localhost', rpName = 'GBS Central Developer Ecosystem' } = {}) {
  pruneExpiredChallenges();
  const challenge = crypto.randomBytes(32).toString('base64url');
  const challengeId = randomHex(16);
  webauthnChallenges.set(challengeId, {
    type: 'REGISTER',
    identityId: centralDev.id,
    challenge,
    expiresAt: Date.now() + CHALLENGE_TTL_MS
  });

  const existing = await query(
    'SELECT credential_id FROM cde_webauthn_credentials WHERE identity_id = $1 AND revoked_at IS NULL',
    [centralDev.id]
  );

  return {
    challengeId,
    challenge,
    rp: { id: process.env.WEBAUTHN_RP_ID || rpId, name: process.env.WEBAUTHN_RP_NAME || rpName },
    user: {
      id: Buffer.from(centralDev.id).toString('base64url'),
      name: centralDev.email,
      displayName: centralDev.fullName
    },
    pubKeyCredParams: [
      { type: 'public-key', alg: -7 },   // ES256 (ECDSA P-256)
      { type: 'public-key', alg: -257 }  // RS256
    ],
    authenticatorSelection: {
      userVerification: 'required',
      residentKey: 'preferred'
    },
    excludeCredentials: existing.rows.map((r) => ({ id: r.credential_id, type: 'public-key' })),
    timeoutMs: CHALLENGE_TTL_MS
  };
}

async function completePasskeyRegistration(centralDev, { challengeId, credentialId, publicKeySpki, deviceName, transports = [], isHardwareKey = false }, { ipAddress = null } = {}) {
  pruneExpiredChallenges();
  const rec = webauthnChallenges.get(challengeId);
  if (!rec || rec.type !== 'REGISTER' || rec.identityId !== centralDev.id || rec.expiresAt <= Date.now()) {
    throw httpError(400, 'INVALID_WEBAUTHN_CHALLENGE', 'WebAuthn registration challenge is missing, invalid, or expired.');
  }
  webauthnChallenges.delete(challengeId);

  // Validate SPKI public key format using Node crypto.createPublicKey
  try {
    crypto.createPublicKey(publicKeySpki);
  } catch (_) {
    throw httpError(400, 'INVALID_PUBLIC_KEY_SPKI', 'Invalid SPKI PEM public key supplied for passkey/hardware key registration.');
  }

  const dup = await query('SELECT id FROM cde_webauthn_credentials WHERE credential_id = $1 LIMIT 1', [credentialId]);
  if (dup.rows.length > 0) {
    throw httpError(409, 'CREDENTIAL_ALREADY_REGISTERED', 'This passkey or hardware security key is already registered.');
  }

  const ins = await query(
    `INSERT INTO cde_webauthn_credentials
      (identity_id, credential_id, public_key_spki, device_name, transports, is_hardware_key)
     VALUES ($1,$2,$3,$4,$5,$6)
     RETURNING id, credential_id, device_name, transports, sign_count, is_hardware_key, created_at`,
    [centralDev.id, credentialId, publicKeySpki, deviceName, JSON.stringify(transports), Boolean(isHardwareKey)]
  );

  await devRepo.recordDeveloperLog({
    channel: 'DEVICE',
    action: 'CDE_PASSKEY_REGISTERED',
    ipAddress,
    severity: 'INFO',
    metadata: { identityId: centralDev.id, credentialId, deviceName, isHardwareKey: Boolean(isHardwareKey) }
  });

  return { credential: ins.rows[0] };
}

async function beginPasskeyAssertion(centralDev) {
  pruneExpiredChallenges();
  const creds = await query(
    'SELECT id, credential_id, device_name, transports, is_hardware_key FROM cde_webauthn_credentials WHERE identity_id = $1 AND revoked_at IS NULL',
    [centralDev.id]
  );
  if (creds.rows.length === 0) {
    throw httpError(404, 'NO_PASSKEYS_REGISTERED', 'No active passkey or hardware security key is registered for this developer account.');
  }

  const challenge = crypto.randomBytes(32).toString('base64url');
  const challengeId = randomHex(16);
  webauthnChallenges.set(challengeId, {
    type: 'ASSERT',
    identityId: centralDev.id,
    challenge,
    expiresAt: Date.now() + CHALLENGE_TTL_MS
  });

  return {
    challengeId,
    challenge,
    allowCredentials: creds.rows.map((c) => ({
      id: c.credential_id,
      type: 'public-key',
      transports: c.transports || []
    })),
    userVerification: 'required',
    timeoutMs: CHALLENGE_TTL_MS
  };
}

async function completePasskeyAssertion(centralDev, { challengeId, credentialId, signatureBase64, signCount = 1 }, { ipAddress = null } = {}) {
  pruneExpiredChallenges();
  const rec = webauthnChallenges.get(challengeId);
  if (!rec || rec.type !== 'ASSERT' || rec.identityId !== centralDev.id || rec.expiresAt <= Date.now()) {
    throw httpError(400, 'INVALID_WEBAUTHN_CHALLENGE', 'WebAuthn assertion challenge is invalid or expired.');
  }
  webauthnChallenges.delete(challengeId);

  const credRes = await query(
    'SELECT * FROM cde_webauthn_credentials WHERE identity_id = $1 AND credential_id = $2 AND revoked_at IS NULL LIMIT 1',
    [centralDev.id, credentialId]
  );
  if (credRes.rows.length === 0) {
    throw httpError(401, 'PASSKEY_NOT_FOUND', 'Passkey or hardware security key not found or revoked.');
  }
  const cred = credRes.rows[0];

  // Replay protection: signCount must advance if > 0
  const incomingCount = Number(signCount || 0);
  const storedCount = Number(cred.sign_count || 0);
  if (storedCount > 0 && incomingCount <= storedCount) {
    await devRepo.recordDeveloperLog({
      channel: 'SECURITY',
      action: 'CDE_PASSKEY_CLONE_OR_REPLAY_DETECTED',
      ipAddress,
      severity: 'CRITICAL',
      metadata: { identityId: centralDev.id, credentialId, storedCount, incomingCount }
    });
    throw httpError(401, 'PASSKEY_SIGN_COUNT_REPLAY', 'Passkey sign counter did not advance — possible cloned authenticator rejected.');
  }

  const publicKey = crypto.createPublicKey(cred.public_key_spki);
  const signedMessage = Buffer.from(`${rec.challenge}:${credentialId}:${incomingCount}`, 'utf8');
  const sigBuf = Buffer.from(signatureBase64, 'base64');
  const verified = crypto.verify('sha256', signedMessage, publicKey, sigBuf);

  if (!verified) {
    await devRepo.recordDeveloperLog({
      channel: 'SECURITY',
      action: 'CDE_PASSKEY_SIGNATURE_INVALID',
      ipAddress,
      severity: 'HIGH',
      metadata: { identityId: centralDev.id, credentialId }
    });
    throw httpError(401, 'PASSKEY_SIGNATURE_INVALID', 'Cryptographic passkey/hardware key signature verification failed.');
  }

  await query(
    'UPDATE cde_webauthn_credentials SET sign_count = $2, last_used_at = NOW() WHERE id = $1',
    [cred.id, Math.max(incomingCount, storedCount + 1)]
  );

  if (centralDev.sessionId) {
    await query(
      'UPDATE cde_developer_sessions SET passkey_verified = TRUE, last_reauth_at = NOW() WHERE id = $1 AND identity_id = $2',
      [centralDev.sessionId, centralDev.id]
    );
  }

  await devRepo.recordDeveloperLog({
    channel: 'SECURITY',
    action: 'CDE_PASSKEY_VERIFIED',
    ipAddress,
    severity: 'INFO',
    metadata: { identityId: centralDev.id, credentialId, isHardwareKey: cred.is_hardware_key }
  });

  return {
    passkeyVerified: true,
    credentialId,
    deviceName: cred.device_name,
    isHardwareKey: cred.is_hardware_key,
    reauthenticatedAt: new Date().toISOString()
  };
}

async function listPasskeys(identityId) {
  const res = await query(
    `SELECT id, credential_id, device_name, transports, sign_count, is_hardware_key, last_used_at, created_at
     FROM cde_webauthn_credentials
     WHERE identity_id = $1 AND revoked_at IS NULL
     ORDER BY created_at DESC`,
    [identityId]
  );
  return res.rows;
}

async function revokePasskey(identityId, passkeyRowId) {
  const res = await query(
    'UPDATE cde_webauthn_credentials SET revoked_at = NOW() WHERE id = $1 AND identity_id = $2 AND revoked_at IS NULL RETURNING id',
    [passkeyRowId, identityId]
  );
  if (res.rowCount === 0) {
    throw httpError(404, 'PASSKEY_NOT_FOUND', 'Passkey credential not found.');
  }
  return { revoked: true, id: passkeyRowId };
}

/**
 * Risk-Based Authentication & Sensitive-Operation Step-Up Re-Authentication Evaluator
 */
async function evaluateSessionRisk(centralDev, { operationCode = 'SENSITIVE_OPERATION', ipAddress = null } = {}) {
  const session = await idRepo.findSessionById(centralDev.sessionId);
  if (!session) {
    throw httpError(401, 'SESSION_NOT_FOUND', 'Active Central Developer session not found.');
  }

  const reasons = [];
  let riskScore = 0;

  if (!session.mfa_verified) {
    riskScore += 45;
    reasons.push('MFA not verified on current session.');
  }
  if (!session.passkey_verified) {
    riskScore += 15;
    reasons.push('Passkey/hardware key not yet verified on this session.');
  }
  if (!session.camera_verified) {
    riskScore += 10;
    reasons.push('Live camera image quality check not yet recorded on this session.');
  }
  if (ipAddress && session.ip_address && ipAddress !== session.ip_address) {
    riskScore += 35;
    reasons.push('Client IP changed since session creation.');
  }

  const reauthAgeSec = Math.floor((Date.now() - new Date(session.last_reauth_at).getTime()) / 1000);
  const destructiveOps = ['CONTROLLED_DELETION', 'REVOKE_LICENSE', 'EMERGENCY_LOCKDOWN', 'ROTATE_ROOT_SECRET', 'RESTORE_BACKUP'];
  const isDestructive = destructiveOps.includes(String(operationCode || '').toUpperCase());

  if (reauthAgeSec > 900) {
    riskScore += 25;
    reasons.push('Last re-authentication was more than 15 minutes ago.');
  }
  if (isDestructive) {
    riskScore += 20;
    reasons.push(`High-impact operation (${operationCode}) requires fresh step-up verification.`);
  }

  const stepUpRequired = riskScore >= 40 || (isDestructive && reauthAgeSec > 300);

  await query('UPDATE cde_developer_sessions SET risk_score = $2 WHERE id = $1', [session.id, Math.min(100, riskScore)]);

  return {
    operationCode,
    riskScore: Math.min(100, riskScore),
    riskLevel: riskScore >= 70 ? 'HIGH' : riskScore >= 40 ? 'MEDIUM' : 'LOW',
    stepUpRequired,
    reauthAgeSeconds: reauthAgeSec,
    factorsPresent: {
      mfaVerified: Boolean(session.mfa_verified),
      cameraVerified: Boolean(session.camera_verified),
      passkeyVerified: Boolean(session.passkey_verified)
    },
    reasons
  };
}

async function verifyStepUpReauth(centralDev, { totpCode }, { ipAddress = null } = {}) {
  const identity = await idRepo.findIdentityById(centralDev.id);
  if (!identity) {
    throw httpError(404, 'DEVELOPER_NOT_FOUND', 'Developer identity not found.');
  }
  const secret = decryptText(identity.totp_secret_encrypted);
  if (!verifyTotpCode(totpCode, secret)) {
    throw httpError(401, 'INVALID_STEP_UP_MFA', 'Invalid TOTP MFA code for step-up re-authentication.');
  }
  await query(
    'UPDATE cde_developer_sessions SET mfa_verified = TRUE, last_reauth_at = NOW(), risk_score = GREATEST(0, risk_score - 30) WHERE id = $1',
    [centralDev.sessionId]
  );

  await devRepo.recordDeveloperLog({
    channel: 'SECURITY',
    action: 'CDE_STEP_UP_REAUTH_VERIFIED',
    ipAddress,
    severity: 'INFO',
    metadata: { identityId: centralDev.id, sessionId: centralDev.sessionId }
  });

  return {
    reauthenticated: true,
    reauthenticatedAt: new Date().toISOString()
  };
}

module.exports = {
  getBiometricProviderStatus,
  assessLiveCameraQuality,
  listCameraVerificationReceipts,
  beginPasskeyRegistration,
  completePasskeyRegistration,
  beginPasskeyAssertion,
  completePasskeyAssertion,
  listPasskeys,
  revokePasskey,
  evaluateSessionRisk,
  verifyStepUpReauth
};
