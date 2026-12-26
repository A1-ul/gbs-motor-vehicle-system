'use strict';

process.env.NODE_ENV = 'test';

const fs = require('fs');
const path = require('path');
const request = require('supertest');
const { createApp } = require('../app');
const { query, closePool } = require('../config/database');
const { closeDemoPool } = require('../config/demo-database');
const { config } = require('../config/env');
const { migrateUp, seedReferenceCatalogs } = require('../../../scripts/run-migrations');
const { hashPassword } = require('../security/password.service');
const { ensurePermanentDeveloperAccount } = require('../../../scripts/init-developer');

describe('Phase 122 — Command 12 (Developer Engine Master Blueprint): Root Re-Enable, Privacy-Inspect Gate, Intrusion Forwarding, LIVE_PRODUCTION Headers & Portal Hygiene', () => {
  let app;
  let testTenantId;
  let testUserId;
  const devEmail = config.developer.email || 'gabosei48@gmail.com';
  const devPassword = config.developer.initialPassword || process.env.DEVELOPER_INITIAL_PASSWORD;

  beforeAll(async () => {
    await migrateUp({ silent: true });
    await seedReferenceCatalogs({ silent: true });
    await ensurePermanentDeveloperAccount();

    await query("DELETE FROM notifications WHERE tenant_id IN (SELECT id FROM tenants WHERE tenant_code = 'GBS-P122-T')");
    await query("DELETE FROM users WHERE tenant_id IN (SELECT id FROM tenants WHERE tenant_code = 'GBS-P122-T')");
    await query("DELETE FROM subscriptions WHERE tenant_id IN (SELECT id FROM tenants WHERE tenant_code = 'GBS-P122-T')");
    await query("DELETE FROM tenants WHERE tenant_code = 'GBS-P122-T'");

    const tRes = await query(
      `INSERT INTO tenants (tenant_uid, tenant_code, institution_uid, subscription_uid, name, status)
       VALUES ('TEN-2026-P122', 'GBS-P122-T', 'INS-2026-P122', 'SUB-2026-P122', 'Phase 122 Audit Org', 'ACTIVE_PAID')
       RETURNING id`
    );
    testTenantId = tRes.rows[0].id;
    const passHash = await hashPassword('Phase122Pass#2026');
    const uRes = await query(
      `INSERT INTO users (tenant_id, role_code, full_name, email, phone, password_hash, email_verified, approval_status, account_status)
       VALUES ($1, 'TENANT_ADMIN', 'Audit Tenant Admin', 'admin@p122.local', '0244556677', $2, TRUE, 'APPROVED', 'ACTIVE')
       RETURNING id`,
      [testTenantId, passHash]
    );
    testUserId = uRes.rows[0].id;

    app = createApp();
  });

  afterAll(async () => {
    await query("DELETE FROM developer_login_lockouts WHERE device_fingerprint = 'P122-LOCK-FP'").catch(() => {});
    await query("DELETE FROM developer_intrusion_attempts WHERE device_fingerprint = 'P122-LOCK-FP'").catch(() => {});
    await query("DELETE FROM notifications WHERE tenant_id = $1", [testTenantId]).catch(() => {});
    await query("DELETE FROM users WHERE tenant_id = $1", [testTenantId]).catch(() => {});
    await query("DELETE FROM tenants WHERE id = $1", [testTenantId]).catch(() => {});
    await closeDemoPool().catch(() => {});
    await closePool();
  });

  test('1. Lockout recovery via POST /security/re-enable, POST /security/reset-lockout, intrusion forwarding & audited privacy-inspect', async () => {
    // Trigger 2-attempt lockout on P122-LOCK-FP
    await request(app).post('/api/v1/dev-control/auth/login').send({
      email: devEmail,
      password: 'WrongPassword1!',
      deviceFingerprint: 'P122-LOCK-FP'
    });
    const lockRes = await request(app).post('/api/v1/dev-control/auth/login').send({
      email: devEmail,
      password: 'WrongPassword2!',
      deviceFingerprint: 'P122-LOCK-FP'
    });
    expect(lockRes.statusCode).toBe(423);

    // Wrong creds to /security/re-enable are rejected with 401
    const badReEnable = await request(app).post('/api/v1/dev-control/security/re-enable').send({
      email: devEmail,
      password: 'StillWrongPassword!',
      deviceFingerprint: 'P122-LOCK-FP'
    });
    expect(badReEnable.statusCode).toBe(401);

    // Exact authorized root credentials to /security/re-enable clear lockout & grant 200 OK
    const goodReEnable = await request(app).post('/api/v1/dev-control/security/re-enable').send({
      email: devEmail,
      password: devPassword,
      deviceFingerprint: 'P122-LOCK-FP'
    });
    expect(goodReEnable.statusCode).toBe(200);
    expect(goodReEnable.body.accessToken).toBeTruthy();
    const devToken = goodReEnable.body.accessToken;

    // Reset lockout endpoint works for authenticated Developer
    const resetRes = await request(app)
      .post('/api/v1/dev-control/security/reset-lockout')
      .set('Authorization', `Bearer ${devToken}`)
      .send({ deviceFingerprint: 'P122-LOCK-FP' });
    expect(resetRes.statusCode).toBe(200);

    // Forward intrusion evidence to target tenant admin
    const listInt = await request(app)
      .get('/api/v1/dev-control/security/intrusion-attempts?limit=10')
      .set('Authorization', `Bearer ${devToken}`);
    expect(listInt.statusCode).toBe(200);
    const matchedEvt = listInt.body.attempts.find((a) => a.device_fingerprint === 'P122-LOCK-FP');
    expect(matchedEvt).toBeTruthy();

    const fwdRes = await request(app)
      .post(`/api/v1/dev-control/security/intrusions/${matchedEvt.id}/send-to-tenant-admin`)
      .set('Authorization', `Bearer ${devToken}`)
      .send({ targetTenantId: testTenantId, note: 'Verify workstation access immediately.' });
    expect(fwdRes.statusCode).toBe(200);
    expect(fwdRes.body.forwarded).toBe(true);

    // Privacy-by-default inspection: short reason rejected (400), valid reason returns masked summary + writes immutable audit log
    const shortReason = await request(app)
      .post('/api/v1/dev-control/privacy-inspect')
      .set('Authorization', `Bearer ${devToken}`)
      .send({ userId: testUserId, reason: 'hi' });
    expect(shortReason.statusCode).toBe(400);

    const inspectRes = await request(app)
      .post('/api/v1/dev-control/privacy-inspect')
      .set('Authorization', `Bearer ${devToken}`)
      .send({ userId: testUserId, reason: 'Verifying tenant executive onboarding status for support ticket' });
    expect(inspectRes.statusCode).toBe(200);
    expect(inspectRes.body.auditLogged).toBe(true);
    expect(inspectRes.body.auditAction).toBe('SENSITIVE_RECORD_INSPECTED');
    expect(inspectRes.body.redactedSummary.emailMasked).toContain('***@p122.local');
    expect(JSON.stringify(inspectRes.body)).not.toContain('password_hash');
    expect(JSON.stringify(inspectRes.body)).not.toContain('Phase122Pass');
  });

  test('2. Frontend Developer Portal enforces LIVE_PRODUCTION headers, 401 eviction, isolation attributes, zero native dialogs, zero title= tooltips & zero hardcoded passwords', () => {
    const root = path.resolve(__dirname, '../../..');
    const apiSrc = fs.readFileSync(path.join(root, 'frontend/src/services/api.js'), 'utf8');
    const portalSrc = fs.readFileSync(path.join(root, 'frontend/src/pages/HiddenDeveloperPortal.jsx'), 'utf8');
    const appSrc = fs.readFileSync(path.join(root, 'frontend/src/App.jsx'), 'utf8');

    expect(apiSrc).toContain("'LIVE_PRODUCTION'");
    expect(apiSrc).toContain('X-System-Mode');
    expect(apiSrc).toContain('gbs:developer-unauthorized');
    expect(apiSrc).toContain('__gbsInFlightRequests');

    expect(portalSrc).toContain('data-gbs-developer-portal="true"');
    expect(portalSrc).toContain('data-gbs-no-translate="true"');
    expect(portalSrc).toContain('translate="no"');
    expect(portalSrc).toContain('gbs_open_dashboard_tab');
    expect(portalSrc).toContain('Lock Console');
    expect(portalSrc).not.toMatch(/window\.(confirm|prompt|alert)\(/);
    expect(portalSrc).not.toMatch(/<[a-z][^>]*\stitle=/);
    expect(portalSrc).not.toContain('0543294615Gab');

    expect(appSrc).toContain('/developer-control-center/login');
  });
});
