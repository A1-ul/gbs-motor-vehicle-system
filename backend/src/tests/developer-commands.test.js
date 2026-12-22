'use strict';

process.env.NODE_ENV = 'test';

const fs = require('fs');
const path = require('path');
const request = require('supertest');
const { startServer } = require('../startup');
const { query } = require('../config/database');
const { migrateUp, seedReferenceCatalogs } = require('../../../scripts/run-migrations');
const { ensurePermanentDeveloperAccount } = require('../../../scripts/init-developer');
const { generateCurrentTotpCode } = require('../security/mfa.service');
const { bootstrapDatabaseOnBoot } = require('../../../server');

describe('Phase 16 — Developer Control Center Perfection (REQ-061 UI, REQ-069 All Commands, REQ-074 Official Developer Account)', () => {
  let srv;
  const devEmail = 'phase16-dev@gbs-uimdes.internal';
  const devPass = 'DevPhase16Pass#2026!';
  const deviceFp = 'DEV-PHASE16-CMD-FP01';
  let totpSecret;
  let devToken;

  beforeAll(async () => {
    await migrateUp({ silent: true });
    await seedReferenceCatalogs({ silent: true });
    await bootstrapDatabaseOnBoot();

    await query('UPDATE system_controls SET updated_by_developer_id = NULL WHERE updated_by_developer_id IN (SELECT id FROM developer_accounts WHERE email = $1)', [devEmail]);
    await query('DELETE FROM developer_audit_logs WHERE developer_id IN (SELECT id FROM developer_accounts WHERE email = $1)', [devEmail]);
    await query('DELETE FROM developer_sessions WHERE developer_id IN (SELECT id FROM developer_accounts WHERE email = $1)', [devEmail]);
    await query('DELETE FROM developer_devices WHERE developer_id IN (SELECT id FROM developer_accounts WHERE email = $1)', [devEmail]);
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
        deviceLabel: 'Phase 16 Command Center',
        trustFirstDevice: true
      });
    expect(loginRes.status).toBe(200);
    devToken = loginRes.body.accessToken;
  });

  afterAll(async () => {
    await query("DELETE FROM public.system_controls WHERE control_key = 'MAINTENANCE_MODE'").catch(() => {});
    if (srv) {
      await srv.shutdown();
    }
  });

  test('REQ-074 & REQ-061: Official developer email configured as gabosei48@gmail.com with zero hardcoded password & UI environment badge present', () => {
    const rootDir = path.resolve(__dirname, '../../..');
    const renderYaml = fs.readFileSync(path.join(rootDir, 'render.yaml'), 'utf8');
    const envJs = fs.readFileSync(path.join(rootDir, 'backend/src/config/env.js'), 'utf8');
    const devPortalJsx = fs.readFileSync(path.join(rootDir, 'frontend/src/pages/HiddenDeveloperPortal.jsx'), 'utf8');

    expect(renderYaml).toContain('gabosei48@gmail.com');
    expect(envJs).toContain('gabosei48@gmail.com');
    // NEVER store plaintext passwords in source files
    const runtimeSecret = process.env.DEVELOPER_INITIAL_PASSWORD || '';
    if (runtimeSecret.length >= 8) {
      expect(renderYaml).not.toContain(runtimeSecret);
      expect(envJs).not.toContain(runtimeSecret);
      expect(devPortalJsx).not.toContain(runtimeSecret);
    }

    // UI displays active environment identity badge from /dev-control/environment
    expect(devPortalJsx).toContain('/dev-control/environment');
    expect(devPortalJsx).toContain('envInfo?.appEnvironment');
    expect(devPortalJsx).toContain('envInfo?.databaseEnvironment');
  });

  test('REQ-069: Every Developer Command responds with verified real database feedback (deployments, maintenance, remote actions, lifecycle commands)', async () => {
    // 1. Deployments & migrations endpoint
    const depRes = await request(srv.app)
      .get('/api/v1/dev-control/deployments')
      .set('Authorization', `Bearer ${devToken}`);
    expect(depRes.status).toBe(200);
    expect(depRes.body.migrationsAppliedCount).toBeGreaterThanOrEqual(11);
    expect(depRes.body.deployment.activeModulesCount).toBe(43);

    // 2. Maintenance mode GET + POST toggle round-trip
    const mGet0 = await request(srv.app)
      .get('/api/v1/dev-control/remote/maintenance-mode')
      .set('Authorization', `Bearer ${devToken}`);
    expect(mGet0.status).toBe(200);
    expect(mGet0.body.maintenanceMode.enabled).toBe(false);

    const mOn = await request(srv.app)
      .post('/api/v1/dev-control/remote/maintenance-mode')
      .set('Authorization', `Bearer ${devToken}`)
      .send({ enabled: true, message: 'Phase 16 test maintenance' });
    expect(mOn.status).toBe(200);
    expect(mOn.body.maintenanceMode.enabled).toBe(true);

    const mOff = await request(srv.app)
      .post('/api/v1/dev-control/remote/maintenance-mode')
      .set('Authorization', `Bearer ${devToken}`)
      .send({ enabled: false });
    expect(mOff.status).toBe(200);
    expect(mOff.body.maintenanceMode.enabled).toBe(false);

    // 3. Remote actions & diagnostics
    for (const action of ['OPTIMIZE_DB', 'ROTATE_LOGS', 'RUN_HEALTH_CHECK', 'RESTART_SCHEDULER']) {
      const actRes = await request(srv.app)
        .post('/api/v1/dev-control/remote/action')
        .set('Authorization', `Bearer ${devToken}`)
        .send({ action });
      expect(actRes.status).toBe(200);
      expect(actRes.body.action).toBe(action);
    }

    // 4. Tenant lifecycle commands: Register -> Verify -> Approve -> Suspend -> Reactivate -> Extend Sub -> Archive -> Restore -> Reset Admin
    const suffix = Date.now().toString().slice(-5);
    const reg = await request(srv.app)
      .post('/api/v1/tenants/register')
      .send({
        institutionName: `Takoradi Heavy Engineering ${suffix}`,
        institutionType: 'HEAVY_EQUIPMENT_DEALER',
        country: 'Ghana',
        region: 'Western',
        city: 'Takoradi',
        physicalAddress: '10 Harbour Ave',
        officialEmail: `p16-org-${suffix}@heavy.local`,
        officialPhone: '+233-31-200-1100',
        registrationNumber: `REG-P16-${suffix}`,
        businessLicenseNumber: `LIC-P16-${suffix}`,
        taxIdNumber: `TAX-P16-${suffix}`,
        repFullName: 'Kojo Mensah',
        repPosition: 'Director',
        repEmail: `p16-org-${suffix}@heavy.local`,
        repPhone: '+233-31-200-1100',
        administratorName: 'Esi Admin',
        administratorEmail: `p16-adm-${suffix}@heavy.local`,
        administratorPhone: '+233-31-200-2200',
        adminPassword: 'InitAdmin#2026Strong!',
        confirmPassword: 'InitAdmin#2026Strong!',
        termsAccepted: true,
        privacyAccepted: true,
        dataProcessingConsent: true
      });
    expect(reg.status).toBe(201);
    const tid = reg.body.tenantId;

    const ver = await request(srv.app)
      .patch(`/api/v1/dev-control/tenants/${tid}/verify-contacts`)
      .set('Authorization', `Bearer ${devToken}`)
      .send({ emailVerified: true, phoneVerified: true });
    expect(ver.status).toBe(200);

    const appv = await request(srv.app)
      .post(`/api/v1/dev-control/tenants/${tid}/approve`)
      .set('Authorization', `Bearer ${devToken}`)
      .send({ trialDays: 30 });
    expect(appv.status).toBe(200);

    for (const [cmd, body, expectedStatus] of [
      ['SUSPEND', { reason: 'Phase 16 test suspend' }, 'SUSPENDED'],
      ['REACTIVATE', { reason: 'Phase 16 test reactivate' }, 'ACTIVE_TRIAL'],
      ['EXTEND_SUBSCRIPTION', { days: 60, reason: 'Phase 16 paid grant' }, 'ACTIVE_PAID'],
      ['ARCHIVE', { reason: 'Phase 16 archive check' }, 'ARCHIVED'],
      ['RESTORE', { reason: 'Phase 16 restore check' }, 'ACTIVE_PAID']
    ]) {
      const r = await request(srv.app)
        .post(`/api/v1/dev-control/tenants/${tid}/commands/${cmd}`)
        .set('Authorization', `Bearer ${devToken}`)
        .send(body);
      expect(r.status).toBe(200);
      expect(r.body.tenant.status).toBe(expectedStatus);
    }

    const resetAdm = await request(srv.app)
      .post(`/api/v1/dev-control/tenants/${tid}/commands/RESET_ADMIN`)
      .set('Authorization', `Bearer ${devToken}`)
      .send({ newPassword: 'ResetAdmin#2026Strong!', reason: 'Phase 16 admin reset test' });
    expect(resetAdm.status).toBe(200);

    // Cleanup test tenant cleanly
    await query('DELETE FROM location_history WHERE tenant_id = $1', [tid]);
    await query('DELETE FROM tenant_locations WHERE tenant_id = $1', [tid]);
    await query('DELETE FROM subscription_history WHERE tenant_id = $1', [tid]);
    await query('DELETE FROM subscriptions WHERE tenant_id = $1', [tid]);
    await query('DELETE FROM audit_logs WHERE tenant_id = $1', [tid]);
    await query('DELETE FROM security_events WHERE tenant_id = $1', [tid]);
    await query('DELETE FROM notifications WHERE tenant_id = $1', [tid]);
    await query('DELETE FROM user_sessions WHERE tenant_id = $1', [tid]);
    await query('DELETE FROM users WHERE tenant_id = $1', [tid]);
    await query('DELETE FROM departments WHERE tenant_id = $1', [tid]);
    await query('DELETE FROM institutions WHERE tenant_id = $1', [tid]);
    await query('DELETE FROM developer_audit_logs WHERE target_tenant_id = $1', [tid]);
    await query('DELETE FROM tenants WHERE id = $1', [tid]);
  });
});
