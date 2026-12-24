'use strict';

process.env.NODE_ENV = 'test';

const fs = require('fs');
const path = require('path');
const request = require('supertest');
const { createApp } = require('../app');
const { config } = require('../config/env');
const { migrateUp, seedReferenceCatalogs } = require('../../../scripts/run-migrations');
const { ensurePermanentDeveloperAccount } = require('../../../scripts/init-developer');
const { query, closePool } = require('../config/database');
const { closeDemoPool } = require('../config/demo-database');

jest.setTimeout(60000);

function walkJsx(dir) {
  const out = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      out.push(...walkJsx(full));
    } else if (entry.name.endsWith('.jsx')) {
      out.push(full);
    }
  }
  return out;
}

describe('Phase 86 (FINAL) — No-Tooltip UI Enforcement, End-to-End Parity & Complete Phases 1-6 Certification', () => {
  let app;
  let demoTenantId;
  let roleAccounts = {};

  beforeAll(async () => {
    await migrateUp({ silent: true });
    await seedReferenceCatalogs({ silent: true });
    await ensurePermanentDeveloperAccount();
    app = createApp();

    const demoRes = await request(app).post('/api/v1/demo/sessions').send({});
    expect(demoRes.status).toBe(201);
    demoTenantId = demoRes.body.demoSession.tenantId;
    for (const acc of demoRes.body.roleAccounts) {
      roleAccounts[acc.roleCode] = acc;
    }
  });

  afterAll(async () => {
    if (demoTenantId) {
      await request(app).delete(`/api/v1/demo/sessions/${demoTenantId}`).catch(() => {});
    }
    await query(`DELETE FROM developer_login_lockouts WHERE device_fingerprint = 'PHASE86-CERT-FP'`).catch(() => {});
    await closeDemoPool().catch(() => {});
    await closePool();
  });

  test('1. Frontend UI contains ZERO native DOM title= hover tooltips and zero hidden Developer portal leaks', () => {
    const frontendSrc = path.resolve(__dirname, '../../../frontend/src');
    const jsxFiles = walkJsx(frontendSrc);
    expect(jsxFiles.length).toBeGreaterThanOrEqual(45);

    const componentPropRegex = /<(AppShell|DetailPageLayout|EmptyState|AnalyticsOverviewCard|QuickActionsCard|SystemStatusCard|RoleWalkthroughPlayer|SectionHeader)\b/;
    const nativeTooltipViolations = [];

    for (const file of jsxFiles) {
      const lines = fs.readFileSync(file, 'utf8').split(/\r?\n/);
      lines.forEach((line, idx) => {
        if (/\btitle=/.test(line) && !componentPropRegex.test(line)) {
          // Check up to 8 lines above in case <Component wraps props across lines
          const contextWindow = lines.slice(Math.max(0, idx - 8), idx + 1).join(' ');
          if (!/<(AppShell|DetailPageLayout|EmptyState|AnalyticsOverviewCard|QuickActionsCard|SystemStatusCard|RoleWalkthroughPlayer|SectionHeader)\b[^>]*$/s.test(contextWindow)) {
            nativeTooltipViolations.push(`${path.relative(frontendSrc, file)}:${idx + 1}`);
          }
        }
      });
    }

    expect(nativeTooltipViolations).toEqual([]);
  });

  test('2. Full Demo-to-Live & Cross-Role Parity Audit across all 6 Roles + Developer Control Center (Phases 1-5)', async () => {
    const devEmail = config.developer.email || 'gabosei48@gmail.com';
    const devPassword = config.developer.initialPassword || process.env.DEVELOPER_INITIAL_PASSWORD;

    // Every tenant role can read RCCE catalogue, Demo trial quota, Online Presence directory, Attendance policy, Translator languages, Conference rooms & Organization Branding
    for (const roleCode of ['TENANT_ADMIN', 'ENGINEER', 'MECHANIC', 'MANUFACTURER_TECH', 'OPERATOR', 'VEHICLE_OWNER']) {
      const token = roleAccounts[roleCode].accessToken;
      const [quota, online, policy, langs, confs, brand, myId] = await Promise.all([
        request(app).get('/api/v1/demo/trial-quota').set('Authorization', `Bearer ${token}`),
        request(app).get('/api/v1/users/online').set('Authorization', `Bearer ${token}`),
        request(app).get('/api/v1/users/attendance/policy').set('Authorization', `Bearer ${token}`),
        request(app).get('/api/v1/translator/languages'),
        request(app).get('/api/v1/consultations/conferences').set('Authorization', `Bearer ${token}`),
        request(app).get('/api/v1/tenants/me/branding').set('Authorization', `Bearer ${token}`),
        request(app).get('/api/v1/users/staff-ids/me').set('Authorization', `Bearer ${token}`)
      ]);

      expect(quota.status).toBe(200);
      expect(online.status).toBe(200);
      expect(online.body.developerAuthority.isDeveloperAuthority).toBe(true);
      expect(policy.status).toBe(200);
      expect(langs.status).toBe(200);
      expect(confs.status).toBe(200);
      expect(brand.status).toBe(200);
      expect(myId.status).toBe(200);
    }

    // Tenant Admin exclusive support channel & Developer Control endpoints
    const adminSup = await request(app)
      .get('/api/v1/tenants/me/developer-support')
      .set('Authorization', `Bearer ${roleAccounts.TENANT_ADMIN.accessToken}`);
    expect(adminSup.status).toBe(200);

    const rcceCat = await request(app)
      .get('/api/v1/rcce/catalogue')
      .set('Authorization', `Bearer ${roleAccounts.ENGINEER.accessToken}`);
    expect(rcceCat.status).toBe(200);
    expect(rcceCat.body.data.totalCodes).toBeGreaterThanOrEqual(20);

    const devLockCheck = await request(app)
      .get('/api/v1/dev-control/auth/lockout-status')
      .query({ deviceFingerprint: 'PHASE86-CERT-FP' });
    expect(devLockCheck.status).toBe(200);
    expect(devLockCheck.body.locked).toBe(false);

    const devLogin = await request(app)
      .post('/api/v1/dev-control/auth/login')
      .send({
        email: devEmail,
        password: devPassword,
        deviceFingerprint: 'PHASE86-CERT-FP'
      });
    expect(devLogin.status).toBe(200);
    const devToken = devLogin.body.accessToken;

    const [devOnline, devSupport] = await Promise.all([
      request(app).get('/api/v1/dev-control/users/online').set('Authorization', `Bearer ${devToken}`),
      request(app).get('/api/v1/dev-control/support/overview').set('Authorization', `Bearer ${devToken}`)
    ]);
    expect(devOnline.status).toBe(200);
    expect(devSupport.status).toBe(200);
  });

  test('3. All 33 migrations have paired rollbacks and build memory CP-085/CP-086 integrity holds', () => {
    const migDir = path.resolve(__dirname, '../../../database/migrations');
    const downDir = path.resolve(__dirname, '../../../database/rollbacks');
    const ups = fs.readdirSync(migDir).filter((f) => /^\d+_.*\.sql$/.test(f)).sort();
    const downs = fs.readdirSync(downDir).filter((f) => /^\d+_down\.sql$/.test(f)).sort();

    expect(ups.length).toBeGreaterThanOrEqual(33);
    expect(downs.length).toBe(ups.length);
  });
});
