'use strict';

process.env.NODE_ENV = 'test';

const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const request = require('supertest');
const { startServer } = require('../startup');
const { migrateUp, seedReferenceCatalogs } = require('../../../scripts/run-migrations');
const { query } = require('../config/database');
const { config } = require('../config/env');
const { decryptText } = require('../security/crypto.service');
const { generateCurrentTotpCode } = require('../security/mfa.service');

describe('Phase 52 (CP-052) — CDE Phase 4 (Live Camera Quality Gate, WebAuthn Passkeys, Hardware Keys & Step-Up Re-Auth) + VCI Live Stream Upgrade', () => {
  let srv;
  let ownerToken;
  let ownerTotpSecret;

  beforeAll(async () => {
    await migrateUp({ silent: true });
    await seedReferenceCatalogs({ silent: true });
    srv = await startServer({ port: 0, silent: true, disableSchedulers: true });

    const devEmail = config.developer.email;
    const devPassword = config.developer.initialPassword;

    await request(srv.app)
      .post('/api/v1/central-control/identity/identify')
      .send({ email: devEmail });

    const devRow = await query(
      'SELECT totp_secret_encrypted FROM cde_developer_identities WHERE LOWER(email) = LOWER($1)',
      [devEmail]
    );
    ownerTotpSecret = decryptText(devRow.rows[0].totp_secret_encrypted);
    const totpCode = generateCurrentTotpCode(ownerTotpSecret);

    const loginRes = await request(srv.app)
      .post('/api/v1/central-control/identity/login')
      .send({
        email: devEmail,
        password: devPassword,
        totpCode,
        deviceFingerprint: 'cde-phase4-bio-workstation'
      });
    expect(loginRes.status).toBe(200);
    ownerToken = loginRes.body.accessToken;
  });

  afterAll(async () => {
    if (srv) {
      await srv.shutdown();
    }
  });

  test('CDE Phase 4.1: Camera Quality Gate rejects missing consent (400), rejects blurry/dark frames (IMAGE UNCLEAR - PLEASE RETAKE) & accepts sharp centered frames (IMAGE QUALITY ACCEPTED) with zero raw photo storage', async () => {
    // 1. Missing consent -> 400 BIOMETRIC_CONSENT_REQUIRED
    const noConsent = await request(srv.app)
      .post('/api/v1/central-control/verification/camera/assess')
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({
        consentRecorded: false,
        width: 640,
        height: 480,
        faceVisible: true,
        faceCenteredScore: 0.85,
        lightingScore: 0.65,
        focusSharpnessScore: 0.78,
        obstructionDetected: false,
        frameComplete: true
      });
    expect(noConsent.status).toBe(400);
    expect(noConsent.body.error.code).toBe('BIOMETRIC_CONSENT_REQUIRED');

    // 2. Blurry / dark / obstructed capture -> 422 IMAGE UNCLEAR - PLEASE RETAKE
    const unclear = await request(srv.app)
      .post('/api/v1/central-control/verification/camera/assess')
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({
        consentRecorded: true,
        width: 640,
        height: 480,
        faceVisible: true,
        faceCenteredScore: 0.30,
        lightingScore: 0.15,
        focusSharpnessScore: 0.22,
        obstructionDetected: true,
        frameComplete: true
      });
    expect(unclear.status).toBe(422);
    expect(unclear.body.displayStatus).toBe('IMAGE UNCLEAR - PLEASE RETAKE');
    expect(unclear.body.verdict).toBe('IMAGE_UNCLEAR_PLEASE_RETAKE');
    expect(unclear.body.cameraVerificationToken).toBeNull();
    expect(unclear.body.failedReasons.length).toBeGreaterThanOrEqual(3);

    // 3. Clear, well-lit, centered capture -> 200 IMAGE QUALITY ACCEPTED + ephemeral token
    const accepted = await request(srv.app)
      .post('/api/v1/central-control/verification/camera/assess')
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({
        consentRecorded: true,
        width: 1280,
        height: 720,
        faceVisible: true,
        faceCenteredScore: 0.88,
        lightingScore: 0.62,
        focusSharpnessScore: 0.81,
        obstructionDetected: false,
        frameComplete: true
      });
    expect(accepted.status).toBe(200);
    expect(accepted.body.displayStatus).toBe('IMAGE QUALITY ACCEPTED');
    expect(accepted.body.verdict).toBe('IMAGE_QUALITY_ACCEPTED');
    expect(accepted.body.qualityScore).toBe(100);
    expect(accepted.body.cameraVerificationToken).toBeTruthy();

    // 4. Verify truthful Biometric Provider status (zero raw face storage)
    const statusRes = await request(srv.app).get('/api/v1/central-control/verification/biometric-provider/status');
    expect(statusRes.status).toBe(200);
    expect(statusRes.body.biometricProvider.rawFacePhotoStoredInRepoOrDb).toBe(false);
    expect(statusRes.body.biometricProvider.deviceBoundWebAuthnSupported).toBe(true);
  });

  test('CDE Phase 4.2: WebAuthn Passkey / Hardware Key ECDSA P-256 cryptographic registration, signed assertion, cloned sign-count replay rejection & revocation', async () => {
    // Generate genuine ECDSA P-256 authenticator key pair
    const { publicKey, privateKey } = crypto.generateKeyPairSync('ec', { namedCurve: 'prime256v1' });
    const publicKeySpki = publicKey.export({ type: 'spki', format: 'pem' });
    const credentialId = `cred-yubikey-${Date.now()}`;

    // 1. Begin registration -> single-use cryptographic challenge
    const optRes = await request(srv.app)
      .post('/api/v1/central-control/verification/passkeys/register/options')
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({ rpId: 'gbs-motor-vehicle-system.onrender.com' });
    expect(optRes.status).toBe(200);
    expect(optRes.body.options.challengeId).toBeTruthy();

    // 2. Complete registration with SPKI public key
    const regRes = await request(srv.app)
      .post('/api/v1/central-control/verification/passkeys/register/verify')
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({
        challengeId: optRes.body.options.challengeId,
        credentialId,
        publicKeySpki,
        deviceName: 'Developer YubiKey 5C NFC',
        transports: ['usb', 'nfc'],
        isHardwareKey: true
      });
    expect(regRes.status).toBe(201);
    const credRowId = regRes.body.credential.id;

    // 3. Begin assertion & sign challenge with privateKey (signCount = 1)
    const authOpt1 = await request(srv.app)
      .post('/api/v1/central-control/verification/passkeys/authenticate/options')
      .set('Authorization', `Bearer ${ownerToken}`);
    expect(authOpt1.status).toBe(200);
    const { challengeId: cid1, challenge: ch1 } = authOpt1.body.options;
    const sig1 = crypto.sign('sha256', Buffer.from(`${ch1}:${credentialId}:1`, 'utf8'), privateKey).toString('base64');

    const verify1 = await request(srv.app)
      .post('/api/v1/central-control/verification/passkeys/authenticate/verify')
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({ challengeId: cid1, credentialId, signatureBase64: sig1, signCount: 1 });
    expect(verify1.status).toBe(200);
    expect(verify1.body.passkeyVerified).toBe(true);

    // 4. Replay with non-advancing signCount (1 <= 1) MUST be rejected as cloned authenticator (401)
    const authOpt2 = await request(srv.app)
      .post('/api/v1/central-control/verification/passkeys/authenticate/options')
      .set('Authorization', `Bearer ${ownerToken}`);
    const { challengeId: cid2, challenge: ch2 } = authOpt2.body.options;
    const sigReplay = crypto.sign('sha256', Buffer.from(`${ch2}:${credentialId}:1`, 'utf8'), privateKey).toString('base64');

    const replayRes = await request(srv.app)
      .post('/api/v1/central-control/verification/passkeys/authenticate/verify')
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({ challengeId: cid2, credentialId, signatureBase64: sigReplay, signCount: 1 });
    expect(replayRes.status).toBe(401);
    expect(replayRes.body.error.code).toBe('PASSKEY_SIGN_COUNT_REPLAY');

    // 5. Revoke passkey cleanly
    const revRes = await request(srv.app)
      .delete(`/api/v1/central-control/verification/passkeys/${credRowId}`)
      .set('Authorization', `Bearer ${ownerToken}`);
    expect(revRes.status).toBe(200);
    expect(revRes.body.revoked).toBe(true);
  });

  test('CDE Phase 4.3: Risk-Based Step-Up Re-Authentication evaluates session risk & updates last_reauth_at on valid TOTP + UI panels wired cleanly', async () => {
    const riskRes = await request(srv.app)
      .post('/api/v1/central-control/verification/reauth/evaluate')
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({ operationCode: 'CONTROLLED_DELETION' });
    expect(riskRes.status).toBe(200);
    expect(typeof riskRes.body.riskScore).toBe('number');
    expect(riskRes.body.factorsPresent.cameraVerified).toBe(true);
    expect(riskRes.body.factorsPresent.passkeyVerified).toBe(true);

    const freshTotp = generateCurrentTotpCode(ownerTotpSecret);
    const reauthRes = await request(srv.app)
      .post('/api/v1/central-control/verification/reauth/verify')
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({ totpCode: freshTotp });
    expect(reauthRes.status).toBe(200);
    expect(reauthRes.body.reauthenticated).toBe(true);

    // Verify DeveloperBiometricAuthPanel & upgraded WorkshopVciBridgePanel exist with required controls
    const frontendSrc = path.resolve(__dirname, '../../../frontend/src');
    const bioPanel = fs.readFileSync(path.join(frontendSrc, 'components/DeveloperBiometricAuthPanel.jsx'), 'utf8');
    const vciPanel = fs.readFileSync(path.join(frontendSrc, 'components/WorkshopVciBridgePanel.jsx'), 'utf8');
    expect(bioPanel).toContain('IMAGE QUALITY ACCEPTED');
    expect(bioPanel).toContain('IMAGE UNCLEAR - PLEASE RETAKE');
    expect(bioPanel).toContain('Explicit Informed Consent');
    expect(vciPanel).toContain('Start Live Engine Stream');
    expect(vciPanel).toContain('start-gbs-vci-bridge.bat');
    expect(vciPanel).toContain('Inspect &amp; Fix');
  });
});
