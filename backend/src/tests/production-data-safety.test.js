'use strict';

process.env.NODE_ENV = 'test';

const request = require('supertest');
const { startServer } = require('../startup');
const { query } = require('../config/database');
const { config } = require('../config/env');
const {
  resolveAppEnvironment,
  stampDatabaseEnvironment,
  getEnvironmentStatus
} = require('../config/environment');
const {
  isSeparateDemoDatabaseConfigured,
  runWithDemoDatabase
} = require('../config/demo-database');
const { buildDataAuditReport } = require('../monitoring/data-audit.service');
const { createEncryptedDatabaseBackup } = require('../queues/backup.worker');
const { verifyAndTestRestoreBackup } = require('../../../scripts/verify-backup');
const { migrateUp, migrateDown, seedReferenceCatalogs } = require('../../../scripts/run-migrations');
const { ensurePermanentDeveloperAccount } = require('../../../scripts/init-developer');
const { generateCurrentTotpCode } = require('../security/mfa.service');
const { formatStartupBanner, runStartupVerification } = require('../../../scripts/startup-verifier');

describe('Phase 13 — Production Safety Baseline, Environment Identity, Provenance, Real DB Backups & Protected Restore', () => {
  let srv;
  const devEmail = 'phase13-dev@gbs-uimdes.internal';
  const devPass = 'DevSafetyPass#2026!';
  const deviceFp = 'DEV-PHASE13-SAFETY-FP01';
  let totpSecret;
  let devToken;

  beforeAll(async () => {
    await migrateUp({ silent: true });
    await seedReferenceCatalogs({ silent: true });
    await stampDatabaseEnvironment();

    await query('DELETE FROM developer_audit_logs WHERE developer_id IN (SELECT id FROM developer_accounts WHERE email = $1)', [devEmail]);
    await query('DELETE FROM developer_sessions WHERE developer_id IN (SELECT id FROM developer_accounts WHERE email = $1)', [devEmail]);
    await query('DELETE FROM developer_devices WHERE developer_id IN (SELECT id FROM developer_accounts WHERE email = $1)', [devEmail]);
    await query('DELETE FROM restore_operations WHERE requested_by_developer_id IN (SELECT id FROM developer_accounts WHERE email = $1)', [devEmail]);
    await query('DELETE FROM recovery_validations WHERE validated_by_developer_id IN (SELECT id FROM developer_accounts WHERE email = $1)', [devEmail]);
    await query('DELETE FROM backup_records WHERE created_by_developer_id IN (SELECT id FROM developer_accounts WHERE email = $1)', [devEmail]);
    await query("DELETE FROM public.system_controls WHERE control_key LIKE 'P13_RESTORE_ROUNDTRIP_MARKER%'");
    await query('DELETE FROM developer_accounts WHERE email = $1', [devEmail]);

    const devInit = await ensurePermanentDeveloperAccount({
      email: devEmail,
      password: devPass,
      returnSecretForBootstrap: true
    });
    totpSecret = devInit.bootstrapTotpSecret;

    srv = await startServer({ port: 0, silent: true, disableSchedulers: true });

    const loginRes = await request(srv.app)
      .post('/api/v1/dev-control/auth/login')
      .send({
        email: devEmail,
        password: devPass,
        totpCode: generateCurrentTotpCode(totpSecret),
        deviceFingerprint: deviceFp,
        deviceLabel: 'Phase 13 Test Console',
        trustFirstDevice: true
      });
    expect(loginRes.status).toBe(200);
    devToken = loginRes.body.accessToken;
  });

  afterAll(async () => {
    // Ensure test DB stamp is restored to TEST even if an assertion failed mid-test
    await query("UPDATE public.system_environment SET environment = 'TEST', last_boot_environment = 'TEST' WHERE id = 1").catch(() => {});
    if (srv) {
      await srv.shutdown();
    }
  });

  test('REQ-060 & REQ-061: Environment resolution, DB stamping, PRODUCTION mismatch guard & migrateDown refusal', async () => {
    const prevAppEnv = process.env.APP_ENV;
    try {
      delete process.env.APP_ENV;
      expect(resolveAppEnvironment()).toBe('TEST');
      process.env.APP_ENV = 'production';
      expect(resolveAppEnvironment()).toBe('PRODUCTION');
      process.env.APP_ENV = 'TEST';
      expect(resolveAppEnvironment()).toBe('TEST');
    } finally {
      if (prevAppEnv === undefined) delete process.env.APP_ENV;
      else process.env.APP_ENV = prevAppEnv;
    }

    const status = await getEnvironmentStatus();
    expect(status.appEnvironment).toBe('TEST');
    expect(status.databaseEnvironment).toBe('TEST');
    expect(status.matched).toBe(true);
    expect(status.hostFingerprint).toMatch(/^[a-f0-9]{12}$/);

    // Temporarily stamp PRODUCTION -> TEST runtime MUST refuse both boot stamp & migrateDown
    await query("UPDATE public.system_environment SET environment = 'PRODUCTION' WHERE id = 1");
    try {
      await expect(stampDatabaseEnvironment()).rejects.toMatchObject({ code: 'ENVIRONMENT_MISMATCH' });
      await expect(migrateDown({ all: false, silent: true })).rejects.toThrow(/Refusing rollback: database is stamped PRODUCTION/);
    } finally {
      await query("UPDATE public.system_environment SET environment = 'TEST' WHERE id = 1");
    }

    // Verify Developer /environment endpoint exposes safe identity without secrets
    const envRes = await request(srv.app)
      .get('/api/v1/dev-control/environment')
      .set('Authorization', `Bearer ${devToken}`);
    expect(envRes.status).toBe(200);
    expect(envRes.body.environment.appEnvironment).toBe('TEST');
    expect(envRes.body.environment.databaseEnvironment).toBe('TEST');
    expect(JSON.stringify(envRes.body)).not.toContain('Admin123');
  });

  test('REQ-062 & REQ-056: Provenance defaults for new rows, DEMO_SANDBOX tagging & read-only Data Audit report', async () => {
    // Direct insert gets APPLICATION + stamped TEST environment automatically
    const tRes = await query(
      `INSERT INTO public.tenants (tenant_uid, tenant_code, institution_uid, subscription_uid, name, status)
       VALUES ('TEN-P13-0001', 'GBS-P13-0001', 'INS-P13-0001', 'SUB-P13-0001', 'Phase 13 Provenance Test Org', 'PENDING')
       RETURNING id, record_source, app_environment`
    );
    expect(tRes.rows[0].record_source).toBe('APPLICATION');
    expect(tRes.rows[0].app_environment).toBe('TEST');
    const provTenantId = tRes.rows[0].id;

    // Demo session rows are tagged DEMO_SANDBOX / DEMO inside isolated Demo DB (and NEVER pollute primary DB!)
    const demoCreate = await request(srv.app).post('/api/v1/demo/sessions').send({});
    expect(demoCreate.status).toBe(201);
    const demoTenantId = demoCreate.body.demoSession.tenantId;

    if (isSeparateDemoDatabaseConfigured()) {
      const primaryCheck = await query('SELECT id FROM public.tenants WHERE id = $1', [demoTenantId]);
      expect(primaryCheck.rows.length).toBe(0);
    }

    const demoTenantRow = await runWithDemoDatabase(() =>
      query('SELECT record_source, app_environment FROM public.tenants WHERE id = $1', [demoTenantId])
    );
    expect(demoTenantRow.rows[0]).toEqual({ record_source: 'DEMO_SANDBOX', app_environment: 'DEMO' });

    const demoUsers = await runWithDemoDatabase(() =>
      query('SELECT DISTINCT record_source, app_environment FROM public.users WHERE tenant_id = $1', [demoTenantId])
    );
    expect(demoUsers.rows).toEqual([{ record_source: 'DEMO_SANDBOX', app_environment: 'DEMO' }]);

    // Read-only data audit API & service report (on Demo DB or primary DB)
    const audit = await runWithDemoDatabase(() => buildDataAuditReport());
    expect(audit.policy).toContain('READ_ONLY');
    expect(audit.tenants.demoCount).toBeGreaterThanOrEqual(1);
    expect(audit.reviewCandidates.countsByTable.tenants).toBeGreaterThanOrEqual(1);

    const apiAudit = await request(srv.app)
      .get('/api/v1/dev-control/data-audit')
      .set('Authorization', `Bearer ${devToken}`);
    expect(apiAudit.status).toBe(200);
    expect(apiAudit.body.audit.policy).toContain('READ_ONLY');

    // Clean up test rows
    await request(srv.app).delete(`/api/v1/demo/sessions/${demoTenantId}`);
    await query('DELETE FROM public.tenants WHERE id = $1', [provTenantId]);
  });

  test('REQ-064: Real V2 DB-archived encrypted backup, scratch-schema test-restore, download & TOTP-protected live restore round-trip', async () => {
    const backup = await createEncryptedDatabaseBackup({
      backupType: 'DATABASE',
      triggerMode: 'MANUAL',
      developerId: null
    });
    expect(backup.storage_location).toBe('DATABASE_ARCHIVE');
    expect(backup.payload_format).toBe('GBS_UIMDES_ENCRYPTED_BACKUP_V2');
    expect(Number(backup.total_row_count)).toBeGreaterThan(0);
    expect(Number(backup.table_count)).toBeGreaterThanOrEqual(90);

    const arcRes = await query('SELECT octet_length(encrypted_payload) AS sz FROM public.backup_archives WHERE backup_id = $1', [backup.id]);
    expect(arcRes.rows.length).toBe(1);
    expect(Number(arcRes.rows[0].sz)).toBeGreaterThan(100);

    // Download encrypted bytes via Developer endpoint
    const dlRes = await request(srv.app)
      .get(`/api/v1/dev-control/backups/${backup.id}/download`)
      .set('Authorization', `Bearer ${devToken}`);
    expect(dlRes.status).toBe(200);
    expect(dlRes.headers['content-type']).toContain('application/octet-stream');
    expect(dlRes.headers['x-backup-sha256']).toBe(backup.sha256_checksum);

    // Restore MUST be refused before verification
    const unverifiedRestore = await request(srv.app)
      .post(`/api/v1/dev-control/backups/${backup.id}/restore`)
      .set('Authorization', `Bearer ${devToken}`)
      .send({
        totpCode: generateCurrentTotpCode(totpSecret),
        confirmationPhrase: `RESTORE ${backup.id.slice(0, 8)}`,
        reason: 'Attempt before verification should fail'
      });
    expect(unverifiedRestore.status).toBe(409);
    expect(unverifiedRestore.body.error.code).toBe('BACKUP_NOT_VERIFIED');

    // Run real scratch-schema test-restore verification
    const verified = await verifyAndTestRestoreBackup(backup.id);
    expect(verified.verificationStatus).toBe('VERIFIED');
    expect(verified.validation.checksum_matched).toBe(true);
    expect(verified.validation.decryption_verified).toBe(true);
    expect(verified.validation.restore_test_passed).toBe(true);
    expect(verified.restoredRowCount).toBe(Number(backup.total_row_count));

    // Restore refused with wrong confirmation phrase
    const badPhrase = await request(srv.app)
      .post(`/api/v1/dev-control/backups/${backup.id}/restore`)
      .set('Authorization', `Bearer ${devToken}`)
      .send({
        totpCode: generateCurrentTotpCode(totpSecret),
        confirmationPhrase: 'WRONG PHRASE',
        reason: 'Testing confirmation phrase protection'
      });
    expect(badPhrase.status).toBe(400);
    expect(badPhrase.body.error.code).toBe('INVALID_CONFIRMATION_PHRASE');

    // Restore refused with bad TOTP
    const badTotp = await request(srv.app)
      .post(`/api/v1/dev-control/backups/${backup.id}/restore`)
      .set('Authorization', `Bearer ${devToken}`)
      .send({
        totpCode: '000000',
        confirmationPhrase: `RESTORE ${backup.id.slice(0, 8)}`,
        reason: 'Testing TOTP MFA enforcement on restore'
      });
    expect(badTotp.status).toBe(401);
    expect(badTotp.body.error.code).toBe('INVALID_MFA_CODE');

    // Insert a post-backup marker row in system_controls -> execute authorized restore -> marker MUST vanish!
    const markerKey = `P13_RESTORE_ROUNDTRIP_MARKER_${Date.now()}`;
    await query(
      `INSERT INTO public.system_controls (control_key, control_value)
       VALUES ($1, '{"marker":true}'::jsonb)
       ON CONFLICT (control_key) DO UPDATE SET control_value = EXCLUDED.control_value`,
      [markerKey]
    );
    const beforeRestore = await query('SELECT * FROM public.system_controls WHERE control_key = $1', [markerKey]);
    expect(beforeRestore.rows.length).toBe(1);

    const okRestore = await request(srv.app)
      .post(`/api/v1/dev-control/backups/${backup.id}/restore`)
      .set('Authorization', `Bearer ${devToken}`)
      .send({
        totpCode: generateCurrentTotpCode(totpSecret),
        confirmationPhrase: `RESTORE ${backup.id.slice(0, 8)}`,
        reason: 'Verified Phase 13 automated round-trip restore test'
      });
    expect(okRestore.status).toBe(200);
    expect(okRestore.body.status).toBe('COMPLETED');
    expect(okRestore.body.preRestoreBackupId).toBeTruthy();
    expect(okRestore.body.tablesRestored).toBeGreaterThanOrEqual(80);

    const afterRestore = await query('SELECT * FROM public.system_controls WHERE control_key = $1', [markerKey]);
    expect(afterRestore.rows.length).toBe(0);

    // Confirm restore_operations recorded both REFUSED and COMPLETED events
    const opsRes = await query(
      'SELECT status, COUNT(*)::int AS cnt FROM public.restore_operations WHERE backup_id = $1 GROUP BY status',
      [backup.id]
    );
    const byStatus = Object.fromEntries(opsRes.rows.map((r) => [r.status, r.cnt]));
    expect(byStatus.REFUSED).toBeGreaterThanOrEqual(3);
    expect(byStatus.COMPLETED).toBe(1);
  });

  test('REQ-093 & Localhost Startup Banner: Truthful queueEngine when REDIS_URL unset and clickable local/LAN banner', async () => {
    const prevRedisUrl = config.redis.url;
    try {
      config.redis.url = '';
      const healthRes = await request(srv.app).get('/api/v1/health');
      expect(healthRes.status).toBe(200);
      expect(healthRes.body.services.queueEngine).toBe('POSTGRESQL_DURABLE_QUEUE');
      expect(healthRes.body.environment).toEqual({
        app: 'TEST',
        database: 'TEST',
        matched: true
      });

      const report = await runStartupVerification({ socketInfo: { status: 'READY', namespaces: ['/telemetry'] } });
      const banner = formatStartupBanner(report, { host: '0.0.0.0', port: 5000 });
      expect(banner).toContain('11. Environment & Database Identity');
      expect(banner).toContain('12. HTTP & WebSocket Server Listener');
      expect(banner).toContain('http://localhost:5000');
      expect(banner).toContain('/gbs-dev-portal');
      expect(banner).toContain('POSTGRESQL_DURABLE_QUEUE (active)');
    } finally {
      config.redis.url = prevRedisUrl;
    }
  });
});
