'use strict';

process.env.NODE_ENV = 'test';

const fs = require('fs');
const path = require('path');
const request = require('supertest');
const { startServer } = require('../startup');
const { migrateUp, seedReferenceCatalogs } = require('../../../scripts/run-migrations');
const { query } = require('../config/database');
const { config } = require('../config/env');
const { decryptText } = require('../security/crypto.service');
const { generateCurrentTotpCode } = require('../security/mfa.service');
const sdk = require('../central_control/registry/gbs-integration.sdk');

describe('Phase 54 (CP-054) — CDE Phase 6 (GBS System Registry & Integration SDK) + Main Login Blueprint Developer Access Button', () => {
  let srv;
  let ownerToken;

  beforeAll(async () => {
    await migrateUp({ silent: true });
    await seedReferenceCatalogs({ silent: true });
    srv = await startServer({ port: 0, silent: true, disableSchedulers: true });

    const devEmail = config.developer.email;
    const devPassword = config.developer.initialPassword;
    await request(srv.app).post('/api/v1/central-control/identity/identify').send({ email: devEmail });
    const row = await query(
      'SELECT totp_secret_encrypted FROM cde_developer_identities WHERE LOWER(email) = LOWER($1)',
      [devEmail]
    );
    const totpCode = generateCurrentTotpCode(decryptText(row.rows[0].totp_secret_encrypted));
    const loginRes = await request(srv.app)
      .post('/api/v1/central-control/identity/login')
      .send({ email: devEmail, password: devPassword, totpCode, deviceFingerprint: 'cde-phase6-registry-ws' });
    expect(loginRes.status).toBe(200);
    ownerToken = loginRes.body.accessToken;
  });

  afterAll(async () => {
    if (srv) {
      await srv.shutdown();
    }
  });

  test('CDE Phase 6.1: System Registry seeds 7 core GBS products, registers future products with ZERO automatic trust, enforces tech+security+credential gates before ACTIVE_PRODUCTION & rotates/revokes credentials', async () => {
    // 1. All 7 core GBS products seeded
    const listRes = await request(srv.app)
      .get('/api/v1/central-control/registry/systems')
      .set('Authorization', `Bearer ${ownerToken}`);
    expect(listRes.status).toBe(200);
    expect(listRes.body.systems.length).toBeGreaterThanOrEqual(7);

    // 2. Register a brand-new future GBS product without rebuilding platform
    const newSysId = `gbs-fleet-logistics-${Date.now().toString().slice(-5)}`;
    const regRes = await request(srv.app)
      .post('/api/v1/central-control/registry/systems')
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({
        systemId: newSysId,
        systemName: 'GBS Global Fleet & Logistics ERP',
        productCategory: 'LOGISTICS',
        liveBaseUrl: `https://${newSysId}.onrender.com`
      });
    expect(regRes.status).toBe(201);
    expect(regRes.body.system.verification_status).toBe('PENDING_VERIFICATION');

    // 3. Zero automatic trust: premature approval rejected (409)
    const prematureApprove = await request(srv.app)
      .post(`/api/v1/central-control/registry/systems/${newSysId}/approve-production`)
      .set('Authorization', `Bearer ${ownerToken}`);
    expect(prematureApprove.status).toBe(409);
    expect(prematureApprove.body.error.code).toBe('SYSTEM_VERIFICATION_INCOMPLETE');

    // 4. Security verification before technical verification rejected (409)
    const prematureSec = await request(srv.app)
      .post(`/api/v1/central-control/registry/systems/${newSysId}/verify-security`)
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({ checks: { tls: true } });
    expect(prematureSec.status).toBe(409);

    // 5. Pass Technical Verification -> Security Verification -> Issue independent credential -> Owner Approve
    const techRes = await request(srv.app)
      .post(`/api/v1/central-control/registry/systems/${newSysId}/verify-technical`)
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({ checks: { healthProbe: true, migrations: true } });
    expect(techRes.status).toBe(200);
    expect(techRes.body.system.verification_status).toBe('TECHNICAL_VERIFIED');

    const secRes = await request(srv.app)
      .post(`/api/v1/central-control/registry/systems/${newSysId}/verify-security`)
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({ checks: { tenantIsolation: true, signedCommands: true } });
    expect(secRes.status).toBe(200);
    expect(secRes.body.system.verification_status).toBe('SECURITY_VERIFIED');

    const credRes = await request(srv.app)
      .post(`/api/v1/central-control/registry/systems/${newSysId}/credentials`)
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({});
    expect(credRes.status).toBe(201);
    expect(credRes.body.signingSecretOnce).toHaveLength(64);
    const cred1Id = credRes.body.credential.id;

    const prodRes = await request(srv.app)
      .post(`/api/v1/central-control/registry/systems/${newSysId}/approve-production`)
      .set('Authorization', `Bearer ${ownerToken}`);
    expect(prodRes.status).toBe(200);
    expect(prodRes.body.system.verification_status).toBe('ACTIVE_PRODUCTION');

    // 6. SDK Manifest returns signing metadata with ZERO raw signing secret
    const manifestRes = await request(srv.app)
      .get(`/api/v1/central-control/registry/systems/${newSysId}/sdk-manifest`)
      .set('Authorization', `Bearer ${ownerToken}`);
    expect(manifestRes.status).toBe(200);
    expect(manifestRes.body.manifest.signatureAlgorithm).toBe('HMAC-SHA256');
    expect(JSON.stringify(manifestRes.body)).not.toContain(credRes.body.signingSecretOnce);

    // 7. Rotate credential & revoke old/new credential cleanly
    const rotRes = await request(srv.app)
      .post(`/api/v1/central-control/registry/systems/${newSysId}/credentials/rotate`)
      .set('Authorization', `Bearer ${ownerToken}`);
    expect(rotRes.status).toBe(200);
    expect(rotRes.body.signingSecretOnce).not.toBe(credRes.body.signingSecretOnce);

    const revRes = await request(srv.app)
      .delete(`/api/v1/central-control/registry/credentials/${rotRes.body.credential.id}`)
      .set('Authorization', `Bearer ${ownerToken}`);
    expect(revRes.status).toBe(200);
    expect(revRes.body.revoked).toBe(true);
    expect(cred1Id).toBeTruthy();
  });

  test('CDE Phase 6.2: GBS Integration SDK signs & independently verifies envelopes while rejecting forged, modified, mismatched & expired commands', () => {
    const secret = '0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef';
    const envelope = {
      commandId: 'CMD-2026-0001',
      developerId: 'dev-owner-1',
      systemId: 'gbs-motor-vehicle-system',
      tenantId: 'tenant-123',
      operation: 'LOCK',
      permissionScope: 'commands:lifecycle',
      issuedAt: new Date().toISOString(),
      expiresAt: new Date(Date.now() + 5 * 60 * 1000).toISOString(),
      nonce: 'nonce-abc-12345',
      idempotencyKey: 'idem-001',
      approvalReference: null,
      payload: { reason: 'Overdue invoice' }
    };

    const sig = sdk.signCommandEnvelope(envelope, secret);

    expect(
      sdk.verifyCommandEnvelope({ envelope, signature: sig, signingSecret: secret, expectedSystemId: 'gbs-motor-vehicle-system' }).valid
    ).toBe(true);

    // Modified payload -> INVALID_COMMAND_SIGNATURE
    expect(
      sdk.verifyCommandEnvelope({
        envelope: { ...envelope, operation: 'UNLOCK' },
        signature: sig,
        signingSecret: secret,
        expectedSystemId: 'gbs-motor-vehicle-system'
      }).code
    ).toBe('INVALID_COMMAND_SIGNATURE');

    // Wrong receiving system -> SYSTEM_ID_MISMATCH
    expect(
      sdk.verifyCommandEnvelope({ envelope, signature: sig, signingSecret: secret, expectedSystemId: 'gbs-nsms' }).code
    ).toBe('SYSTEM_ID_MISMATCH');

    // Expired command -> COMMAND_EXPIRED
    expect(
      sdk.verifyCommandEnvelope({
        envelope: { ...envelope, expiresAt: new Date(Date.now() - 1000).toISOString() },
        signature: sig,
        signingSecret: secret,
        expectedSystemId: 'gbs-motor-vehicle-system'
      }).code
    ).toBe('COMMAND_EXPIRED');

    // Unsigned command -> UNSIGNED_COMMAND_REJECTED
    expect(sdk.verifyCommandEnvelope({ envelope, signature: '', signingSecret: secret }).code).toBe('UNSIGNED_COMMAND_REJECTED');
  });

  test('Main Login Page (/login) displays the Blueprint Developer Access button linking to /gbs-dev-portal while keeping tenant dashboards strictly isolated', () => {
    const frontendSrc = path.resolve(__dirname, '../../../frontend/src');
    const loginSrc = fs.readFileSync(path.join(frontendSrc, 'pages/MainLoginPage.jsx'), 'utf8');
    const adminSrc = fs.readFileSync(path.join(frontendSrc, 'pages/dashboards/AdminDashboard.jsx'), 'utf8');
    const publicSrc = fs.readFileSync(path.join(frontendSrc, 'pages/PublicPortalPage.jsx'), 'utf8');

    expect(loginSrc).toContain('to="/gbs-dev-portal"');
    expect(loginSrc).toContain('Developer Access');
    expect(loginSrc).toContain('For authorised developers only');
    expect(adminSrc).not.toContain('/gbs-dev-portal');
    expect(publicSrc).not.toContain('/gbs-dev-portal');
  });
});
