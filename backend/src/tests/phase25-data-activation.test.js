'use strict';

process.env.NODE_ENV = 'test';

const request = require('supertest');
const { startServer } = require('../startup');
const { query } = require('../config/database');
const { ensurePermanentDeveloperAccount } = require('../../../scripts/init-developer');
const { generateCurrentTotpCode } = require('../security/mfa.service');

describe('Phase 25 — Live Production Data Identification, Provenance Everywhere & Safe Owner-Authorized Cleanup', () => {
  let srv;
  let devToken;
  let totpSecret;
  let prodTenantId;
  let testCandidateTenantId;
  const devEmail = 'phase25-audit-dev@gbs-uimdes.internal';
  const devPass = 'DevPhase25Audit#2026!';
  const deviceFp = 'DEV-PHASE25-AUDIT-FP01';

  beforeAll(async () => {
    await query('UPDATE system_controls SET updated_by_developer_id = NULL WHERE updated_by_developer_id IN (SELECT id FROM developer_accounts WHERE email = $1)', [devEmail]);
    await query('DELETE FROM developer_audit_logs WHERE developer_id IN (SELECT id FROM developer_accounts WHERE email = $1)', [devEmail]);
    await query('DELETE FROM developer_sessions WHERE developer_id IN (SELECT id FROM developer_accounts WHERE email = $1)', [devEmail]);
    await query('DELETE FROM developer_devices WHERE developer_id IN (SELECT id FROM developer_accounts WHERE email = $1)', [devEmail]);
    await query('DELETE FROM developer_accounts WHERE email = $1', [devEmail]);

    const devInfo = await ensurePermanentDeveloperAccount({
      email: devEmail,
      password: devPass,
      fullName: 'Phase 25 Data Activation Auditor',
      returnSecretForBootstrap: true
    });
    totpSecret = devInfo.bootstrapTotpSecret;

    srv = await startServer({ port: 0, silent: true, disableSchedulers: true });

    const loginRes = await request(srv.app)
      .post('/api/v1/dev-control/auth/login')
      .send({
        email: devEmail,
        password: devPass,
        totpCode: generateCurrentTotpCode(totpSecret),
        deviceFingerprint: deviceFp,
        deviceLabel: 'Phase 25 Workstation',
        trustFirstDevice: true
      });
    expect(loginRes.status).toBe(200);
    devToken = loginRes.body.accessToken;

    const suffix = Date.now().toString().slice(-6);
    const prodRes = await query(
      `INSERT INTO public.tenants (tenant_uid, tenant_code, institution_uid, subscription_uid, name, status, is_demo_sandbox, record_source, app_environment)
       VALUES ($1, $2, $3, $4, 'Genuine Production Fleet Ltd', 'ACTIVE_PAID', FALSE, 'PUBLIC_REGISTRATION', 'PRODUCTION')
       RETURNING id`,
      [`GBS-PROD-${suffix}`, `PROD${suffix}`, `INS-P-${suffix}`, `SUB-P-${suffix}`]
    );
    prodTenantId = prodRes.rows[0].id;

    const candRes = await query(
      `INSERT INTO public.tenants (tenant_uid, tenant_code, institution_uid, subscription_uid, name, status, is_demo_sandbox, record_source, app_environment)
       VALUES ($1, $2, $3, $4, 'Tagged Test Suite Org', 'PENDING', FALSE, 'TEST_SUITE', 'TEST')
       RETURNING id`,
      [`GBS-TEST-${suffix}`, `TEST${suffix}`, `INS-T-${suffix}`, `SUB-T-${suffix}`]
    );
    testCandidateTenantId = candRes.rows[0].id;
  });

  afterAll(async () => {
    if (prodTenantId) {
      await query('DELETE FROM public.tenants WHERE id = $1', [prodTenantId]).catch(() => {});
    }
    if (testCandidateTenantId) {
      await query('DELETE FROM public.tenants WHERE id = $1', [testCandidateTenantId]).catch(() => {});
    }
    await query('UPDATE system_controls SET updated_by_developer_id = NULL WHERE updated_by_developer_id IN (SELECT id FROM developer_accounts WHERE email = $1)', [devEmail]).catch(() => {});
    await query('DELETE FROM developer_audit_logs WHERE developer_id IN (SELECT id FROM developer_accounts WHERE email = $1)', [devEmail]).catch(() => {});
    await query('DELETE FROM developer_sessions WHERE developer_id IN (SELECT id FROM developer_accounts WHERE email = $1)', [devEmail]).catch(() => {});
    await query('DELETE FROM developer_devices WHERE developer_id IN (SELECT id FROM developer_accounts WHERE email = $1)', [devEmail]).catch(() => {});
    await query('DELETE FROM developer_accounts WHERE email = $1', [devEmail]).catch(() => {});
    if (srv) {
      await srv.shutdown();
    }
  });

  test('Read-only Data Audit lists protected production tenants separately from explicitly tagged non-production candidates without deleting anything', async () => {
    const res = await request(srv.app)
      .get('/api/v1/dev-control/data-audit')
      .set('Authorization', `Bearer ${devToken}`);

    expect(res.status).toBe(200);
    expect(res.body.success).toBe(true);
    const { audit } = res.body;

    const prodMatch = (audit.tenants.productionTenantsSummary || []).find((t) => t.id === prodTenantId);
    const candMatch = (audit.reviewCandidates.candidateTenants || []).find((t) => t.id === testCandidateTenantId);
    expect(prodMatch).toBeTruthy();
    expect(prodMatch.record_source).toBe('PUBLIC_REGISTRATION');
    expect(candMatch).toBeTruthy();
    expect(candMatch.record_source).toBe('TEST_SUITE');
  });

  test('Owner-authorized cleanup STRICTLY REFUSES (403) any genuine LIVE_PRODUCTION record even with valid TOTP & phrase', async () => {
    const res = await request(srv.app)
      .post('/api/v1/dev-control/data-audit/authorized-cleanup')
      .set('Authorization', `Bearer ${devToken}`)
      .send({
        tenantIds: [prodTenantId],
        totpCode: generateCurrentTotpCode(totpSecret),
        confirmationPhrase: 'CLEANUP AUTHORIZED TEST RECORDS',
        reason: 'Attempting cleanup against genuine production tenant must be blocked'
      });

    expect(res.status).toBe(403);
    expect(res.body.error.code).toBe('GENUINE_PRODUCTION_RECORD_PROTECTED');

    // Confirm genuine record is 100% untouched in PostgreSQL
    const check = await query('SELECT id FROM public.tenants WHERE id = $1', [prodTenantId]);
    expect(check.rows.length).toBe(1);
  });

  test('Owner-authorized cleanup rejects invalid TOTP (401) and wrong confirmation phrase (400)', async () => {
    const badPhrase = await request(srv.app)
      .post('/api/v1/dev-control/data-audit/authorized-cleanup')
      .set('Authorization', `Bearer ${devToken}`)
      .send({
        tenantIds: [testCandidateTenantId],
        totpCode: generateCurrentTotpCode(totpSecret),
        confirmationPhrase: 'WRONG PHRASE HERE',
        reason: 'Valid length authorization reason for test'
      });
    expect(badPhrase.status).toBe(400);

    const badTotp = await request(srv.app)
      .post('/api/v1/dev-control/data-audit/authorized-cleanup')
      .set('Authorization', `Bearer ${devToken}`)
      .send({
        tenantIds: [testCandidateTenantId],
        totpCode: '000000',
        confirmationPhrase: 'CLEANUP AUTHORIZED TEST RECORDS',
        reason: 'Valid length authorization reason for test'
      });
    expect(badTotp.status).toBe(401);
  });

  test('Owner-authorized cleanup succeeds ONLY for tagged TEST_SUITE candidate, captures encrypted PRE_RESTORE backup first & leaves genuine production intact', async () => {
    const res = await request(srv.app)
      .post('/api/v1/dev-control/data-audit/authorized-cleanup')
      .set('Authorization', `Bearer ${devToken}`)
      .send({
        tenantIds: [testCandidateTenantId],
        totpCode: generateCurrentTotpCode(totpSecret),
        confirmationPhrase: 'CLEANUP AUTHORIZED TEST RECORDS',
        reason: 'Owner-approved removal of tagged Phase 25 TEST_SUITE tenant record'
      });

    expect(res.status).toBe(200);
    expect(res.body.success).toBe(true);
    expect(res.body.preCleanupBackupId).toBeTruthy();
    expect(res.body.deletedCount).toBe(1);
    expect(res.body.deletedTenants[0].id).toBe(testCandidateTenantId);

    const candCheck = await query('SELECT id FROM public.tenants WHERE id = $1', [testCandidateTenantId]);
    expect(candCheck.rows.length).toBe(0);

    const prodCheck = await query('SELECT id FROM public.tenants WHERE id = $1', [prodTenantId]);
    expect(prodCheck.rows.length).toBe(1);

    // Clean up the test pre-cleanup backup record so test DB stays tidy
    await query('DELETE FROM public.backup_archives WHERE backup_id = $1', [res.body.preCleanupBackupId]).catch(() => {});
    await query('DELETE FROM public.backup_records WHERE id = $1', [res.body.preCleanupBackupId]).catch(() => {});
    testCandidateTenantId = null;
  });
});
