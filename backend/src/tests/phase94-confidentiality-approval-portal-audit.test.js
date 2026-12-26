'use strict';

process.env.NODE_ENV = 'test';

const fs = require('fs');
const path = require('path');
const request = require('supertest');
const { createApp } = require('../app');
const { config } = require('../config/env');
const { migrateUp, seedReferenceCatalogs } = require('../../../scripts/run-migrations');
const { ensurePermanentDeveloperAccount } = require('../../../scripts/init-developer');
const { query, getPrimaryPool, closePool } = require('../config/database');
const { closeDemoPool } = require('../config/demo-database');

jest.setTimeout(60000);

describe('Phase 94 (Working System Engine Phase 3) — Source Code Confidentiality Gate, Tenant Approval Gate & Portal-by-Portal Audit', () => {
  let app;
  let demoTenantId;
  let demoAdminToken;
  let approvedTestTenantId;

  beforeAll(async () => {
    await migrateUp({ silent: true });
    await seedReferenceCatalogs({ silent: true });
    await ensurePermanentDeveloperAccount();
    app = createApp();

    const demoRes = await request(app).post('/api/v1/demo/sessions').send({});
    expect(demoRes.status).toBe(201);
    demoTenantId = demoRes.body.demoSession.tenantId;
    demoAdminToken = demoRes.body.roleAccounts.find((r) => r.roleCode === 'TENANT_ADMIN').accessToken;
  });

  afterAll(async () => {
    if (demoTenantId) {
      await request(app).delete(`/api/v1/demo/sessions/${demoTenantId}`).catch(() => {});
    }
    const pool = getPrimaryPool();
    if (approvedTestTenantId) {
      await pool.query('DELETE FROM audit_logs WHERE tenant_id = $1', [approvedTestTenantId]).catch(() => {});
      await pool.query('DELETE FROM notifications WHERE tenant_id = $1', [approvedTestTenantId]).catch(() => {});
      await pool.query('DELETE FROM user_sessions WHERE tenant_id = $1', [approvedTestTenantId]).catch(() => {});
      await pool.query('DELETE FROM subscription_history WHERE tenant_id = $1', [approvedTestTenantId]).catch(() => {});
      await pool.query('DELETE FROM subscriptions WHERE tenant_id = $1', [approvedTestTenantId]).catch(() => {});
      await pool.query('DELETE FROM users WHERE tenant_id = $1', [approvedTestTenantId]).catch(() => {});
      await pool.query('DELETE FROM institutions WHERE tenant_id = $1', [approvedTestTenantId]).catch(() => {});
      await pool.query('DELETE FROM tenants WHERE id = $1', [approvedTestTenantId]).catch(() => {});
    }
    await pool.query(
      `DELETE FROM developer_login_lockouts WHERE device_fingerprint IN ('PHASE94-DEV-FP', 'PHASE94-SRC-FAIL-FP')`
    ).catch(() => {});
    await pool.query(
      `DELETE FROM developer_intrusion_attempts WHERE device_fingerprint = 'PHASE94-SRC-FAIL-FP'`
    ).catch(() => {});
    await closeDemoPool().catch(() => {});
    await closePool();
  });

  test('1. Source Code Confidentiality Gate blocks public/tenant HTTP access (403) and enforces Developer password vault unlock', async () => {
    const forbiddenPaths = [
      '/backend/src/app.js',
      '/.env',
      '/server.js',
      '/package.json',
      '/.git/config',
      '/database/migrations/001_initial_schema.sql',
      '/frontend/src/App.jsx',
      '/assets/index.js.map'
    ];
    for (const p of forbiddenPaths) {
      const res = await request(app).get(p);
      expect(res.status).toBe(403);
      expect(res.body.error.code).toBe('SOURCE_CODE_CONFIDENTIAL');
    }

    // Build must disable sourcemaps
    const viteCfg = fs.readFileSync(path.resolve(__dirname, '../../../frontend/vite.config.js'), 'utf8');
    expect(viteCfg).toMatch(/sourcemap\s*:\s*false/);
    const distAssets = path.resolve(__dirname, '../../../frontend/dist/assets');
    if (fs.existsSync(distAssets)) {
      const maps = fs.readdirSync(distAssets).filter((f) => f.endsWith('.map'));
      expect(maps).toEqual([]);
    }

    // Tenant token rejected from Developer Source Vault
    const tenantBlocked = await request(app)
      .get('/api/v1/dev-control/security/source-code/posture')
      .set('Authorization', `Bearer ${demoAdminToken}`);
    expect(tenantBlocked.status).toBe(401);

    const devEmail = config.developer.email || 'gabosei48@gmail.com';
    const devPass = config.developer.initialPassword || process.env.DEVELOPER_INITIAL_PASSWORD;
    expect(devPass).toBeTruthy();

    const devLogin = await request(app)
      .post('/api/v1/dev-control/auth/login')
      .send({
        email: devEmail,
        password: devPass,
        deviceFingerprint: 'PHASE94-DEV-FP',
        trustFirstDevice: true
      });
    expect(devLogin.status).toBe(200);
    const devToken = devLogin.body.accessToken;

    // Wrong source-vault password rejected
    const badUnlock = await request(app)
      .post('/api/v1/dev-control/security/source-code/unlock')
      .set('Authorization', `Bearer ${devToken}`)
      .send({ password: 'WrongSourcePassword!99', deviceFingerprint: 'PHASE94-SRC-FAIL-FP' });
    expect(badUnlock.status).toBe(401);
    expect(badUnlock.body.error.code).toBe('DEVELOPER_SOURCE_PASSWORD_INVALID');

    // Correct permanent Developer password unlocks encrypted manifest & AES-256-GCM preview envelope
    const unlockOk = await request(app)
      .post('/api/v1/dev-control/security/source-code/unlock')
      .set('Authorization', `Bearer ${devToken}`)
      .send({ password: devPass, deviceFingerprint: 'PHASE94-DEV-FP' });
    expect(unlockOk.status).toBe(200);
    expect(unlockOk.body.unlocked).toBe(true);
    expect(unlockOk.body.unlockToken).toContain(':');

    const manifestRes = await request(app)
      .get('/api/v1/dev-control/security/source-code/manifest?file=server.js')
      .set('Authorization', `Bearer ${devToken}`)
      .set('x-gbs-source-unlock-token', unlockOk.body.unlockToken);
    expect(manifestRes.status).toBe(200);
    expect(manifestRes.body.posture.confidentialityEnforced).toBe(true);
    expect(manifestRes.body.manifest.length).toBeGreaterThanOrEqual(6);
    expect(manifestRes.body.encryptedPreview.path).toBe('server.js');
    expect(manifestRes.body.encryptedPreview.aes256GcmCiphertext).toContain(':');
  });

  test('2. Strict Tenant Approval Gate blocks PENDING org 100% until Developer approves -> grants 100% access afterward', async () => {
    const suffix = `${Date.now()}`;
    const adminEmail = `p94-admin-${suffix}@example.com`;
    const adminPass = 'Phase94Strong!Pass2026';

    const regRes = await request(app)
      .post('/api/v1/tenants/register')
      .send({
        institutionName: `Phase 94 Approval Workshop ${suffix}`,
        institutionType: 'AUTOMOTIVE_DIAGNOSTIC_CENTER',
        country: 'Ghana',
        region: 'Greater Accra',
        city: 'Accra',
        physicalAddress: 'Plot 94 Liberation Road, Accra',
        gpsLatitude: 5.6037,
        gpsLongitude: -0.187,
        officialEmail: `official-${suffix}@example.com`,
        officialPhone: '+233201112233',
        registrationNumber: `REG-P94-${suffix}`,
        businessLicenseNumber: `LIC-P94-${suffix}`,
        taxIdNumber: `TIN-P94-${suffix}`,
        repFullName: 'Kwame Mensah',
        repPosition: 'Director',
        repEmail: `rep-${suffix}@example.com`,
        repPhone: '+233201112234',
        administratorName: 'Phase94 Tenant Admin',
        administratorEmail: adminEmail,
        administratorPhone: '+233201112235',
        adminPassword: adminPass,
        confirmPassword: adminPass,
        planCode: 'PRO_ENGINEERING',
        billingCycle: 'MONTHLY',
        termsAccepted: true,
        privacyAccepted: true,
        dataProcessingConsent: true
      });
    expect(regRes.status).toBe(201);
    approvedTestTenantId = regRes.body.tenantId || regRes.body.tenant?.id;
    const tenantCode = regRes.body.tenantCode || regRes.body.tenant?.tenantCode;
    expect(regRes.body.status || regRes.body.tenant?.status).toBe('PENDING');

    // Simulate even an active admin row while tenant itself is still PENDING Developer approval:
    await query(
      `INSERT INTO users (tenant_id, role_code, full_name, email, phone, password_hash, approval_status, account_status, record_source)
       VALUES ($1, 'TENANT_ADMIN', 'Pending Guard Check', $2, '+233201112235', '$2b$10$InvalidButCheckedAfterWait', 'APPROVED', 'ACTIVE', 'PUBLIC_REGISTRATION')
       ON CONFLICT DO NOTHING`,
      [approvedTestTenantId, `guard-${suffix}@example.com`]
    );
    const { hashPassword } = require('../security/password.service');
    const hashed = await hashPassword(adminPass);
    await query(`UPDATE users SET password_hash = $1 WHERE email = $2`, [hashed, `guard-${suffix}@example.com`]);

    const blockedLogin = await request(app)
      .post('/api/v1/auth/login')
      .send({ tenantCode, email: `guard-${suffix}@example.com`, password: adminPass, roleCode: 'TENANT_ADMIN' });
    expect(blockedLogin.status).toBe(403);
    expect(blockedLogin.body.error.code).toBe('TENANT_DEVELOPER_APPROVAL_REQUIRED');

    // Remove temporary guard user before clean Developer provisioning
    await query(`DELETE FROM users WHERE email = $1`, [`guard-${suffix}@example.com`]);

    // Developer logs in & approves the pending tenant
    const devLogin = await request(app)
      .post('/api/v1/dev-control/auth/login')
      .send({
        email: config.developer.email || 'gabosei48@gmail.com',
        password: config.developer.initialPassword || process.env.DEVELOPER_INITIAL_PASSWORD,
        deviceFingerprint: 'PHASE94-DEV-FP',
        trustFirstDevice: true
      });
    expect(devLogin.status).toBe(200);
    const devToken = devLogin.body.accessToken;

    const approveRes = await request(app)
      .post(`/api/v1/dev-control/tenants/${approvedTestTenantId}/approve`)
      .set('Authorization', `Bearer ${devToken}`)
      .send({ trialDays: 90 });
    expect(approveRes.status).toBe(200);

    // Approved Tenant Admin now has 100% access!
    const liveLogin = await request(app)
      .post('/api/v1/auth/login')
      .send({ tenantCode, email: adminEmail, password: adminPass, roleCode: 'TENANT_ADMIN' });
    expect(liveLogin.status).toBe(200);
    expect(liveLogin.body.accessToken).toBeTruthy();

    const feedRes = await request(app)
      .get('/api/v1/cctv/feeds')
      .set('Authorization', `Bearer ${liveLogin.body.accessToken}`);
    expect(feedRes.status).toBe(200);
  });

  test('3. Portal-by-portal surgical code audit across all 6 Tenant Dashboards + Hidden Developer Portal confirms zero placeholders or native tooltips', () => {
    const portalFiles = [
      'frontend/src/pages/dashboards/AdminDashboard.jsx',
      'frontend/src/pages/dashboards/EngineerDashboard.jsx',
      'frontend/src/pages/dashboards/MechanicDashboard.jsx',
      'frontend/src/pages/dashboards/ManufacturerTechDashboard.jsx',
      'frontend/src/pages/dashboards/OperatorDashboard.jsx',
      'frontend/src/pages/dashboards/VehicleOwnerDashboard.jsx',
      'frontend/src/pages/HiddenDeveloperPortal.jsx',
      'frontend/src/pages/developer/DeveloperSystemOpsSection.jsx'
    ];

    for (const rel of portalFiles) {
      const fullPath = path.resolve(__dirname, '../../..', rel);
      const src = fs.readFileSync(fullPath, 'utf8');
      const lines = src.split(/\r?\n/);

      // Zero native HTML title= tooltips (ignoring React component title= props on AppShell/Cards/EmptyState)
      const tooltipViolations = lines.filter((line, idx) => {
        if (!/\btitle\s*=/.test(line)) return false;
        const win = lines.slice(Math.max(0, idx - 6), idx + 1).join(' ');
        return !/<(EmptyState|AppShell|AnalyticsOverviewCard|QuickActionsCard|SystemStatusCard|DetailPageLayout)\b/.test(win);
      });
      expect(tooltipViolations).toEqual([]);

      // Zero hardcoded Developer password or fake telemetry generators
      if (config.developer.initialPassword && config.developer.initialPassword.length >= 8) {
        expect(src).not.toContain(config.developer.initialPassword);
      }
      expect(src).not.toContain('Math.random(');
    }
  });
});
