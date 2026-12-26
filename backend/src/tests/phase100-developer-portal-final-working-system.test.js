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

describe('Phase 100 (Working System Engine Phase 9 FINAL) — Portal 7 (HiddenDeveloperPortal) & Complete 100-Procedure Working System Certification', () => {
  let app;
  let demoTenantId;
  let roleAccounts = {};
  let devToken;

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

    const devLogin = await request(app)
      .post('/api/v1/dev-control/auth/login')
      .send({
        email: config.developer.email,
        password: config.developer.initialPassword,
        deviceFingerprint: 'PHASE100-CERT-FP',
        trustFirstDevice: true
      });
    expect(devLogin.status).toBe(200);
    devToken = devLogin.body.accessToken;
  });

  afterAll(async () => {
    if (demoTenantId) {
      await request(app).delete(`/api/v1/demo/sessions/${demoTenantId}`).catch(() => {});
    }
    await query(`DELETE FROM developer_login_lockouts WHERE device_fingerprint = 'PHASE100-CERT-FP'`).catch(() => {});
    await closeDemoPool().catch(() => {});
    await closePool();
  });

  test('1. All 18+ HiddenDeveloperPortal endpoints & Working System engine return live authoritative PostgreSQL payloads while rejecting all 6 tenant roles', async () => {
    const devEndpoints = [
      '/api/v1/dev-control/environment',
      '/api/v1/dev-control/tenants/summary',
      '/api/v1/dev-control/tenants',
      '/api/v1/dev-control/users?limit=50',
      '/api/v1/dev-control/users/online',
      '/api/v1/dev-control/security/intrusion-attempts?limit=20',
      '/api/v1/dev-control/security/source-code/posture',
      '/api/v1/dev-control/support/overview',
      '/api/v1/dev-control/countdowns',
      '/api/v1/dev-control/analytics',
      '/api/v1/dev-control/locations',
      '/api/v1/dev-control/telemetry',
      '/api/v1/dev-control/remote/maintenance-mode',
      '/api/v1/dev-control/crash-reports',
      '/api/v1/dev-control/deployments',
      '/api/v1/dev-control/backups',
      '/api/v1/dev-control/data-audit',
      '/api/v1/dev-control/logs?limit=50',
      '/api/v1/dev-control/devices',
      '/api/v1/dev-control/reliability/errors?limit=20',
      '/api/v1/dev-control/portfolio',
      '/api/v1/dev-control/onboarding/overview'
    ];

    const responses = await Promise.all(
      devEndpoints.map((url) => request(app).get(url).set('Authorization', `Bearer ${devToken}`))
    );
    for (const r of responses) {
      expect(r.status).toBe(200);
    }

    const summary = responses[1].body.summary;
    expect(summary).toHaveProperty('total_tenants');
    expect(summary).toHaveProperty('active_tenants');
    expect(summary).toHaveProperty('unverified_tenants');

    // All 6 Tenant Roles are strictly rejected from Hidden Developer endpoints
    for (const roleCode of ['TENANT_ADMIN', 'ENGINEER', 'MECHANIC', 'MANUFACTURER_TECH', 'OPERATOR', 'VEHICLE_OWNER']) {
      const denied = await request(app)
        .get('/api/v1/dev-control/tenants/summary')
        .set('Authorization', `Bearer ${roleAccounts[roleCode].accessToken}`);
      expect(denied.status).toBe(401);
    }

    // Working System endpoint certifies all 12 Phases, 20 Layers, 13 Response Conditions
    const wsRes = await request(app).get('/api/v1/health/working-system');
    expect(wsRes.status).toBe(200);
    expect(wsRes.body.overallWorkingStatus).toBe('VERIFIED_WORKING_MANAGEMENT_SYSTEM');
    expect(wsRes.body.twelvePhasesVerified).toBe(12);
    expect(wsRes.body.layersCount).toBe(20);
    expect(wsRes.body.supportedResponseConditions).toHaveLength(13);
  });

  test('2. HiddenDeveloperPortal & all 9 Developer sections fix active_tenants/unverified_tenants KPI, cleanup Leaflet, and have zero native tooltips; 35 migrations paired', () => {
    const devPortalPath = path.resolve(__dirname, '../../../frontend/src/pages/HiddenDeveloperPortal.jsx');
    const devMapPath = path.resolve(__dirname, '../../../frontend/src/pages/developer/DeveloperMapSection.jsx');
    const portalSrc = fs.readFileSync(devPortalPath, 'utf8');
    const mapSrc = fs.readFileSync(devMapPath, 'utf8');

    expect(portalSrc).toContain('active_tenants');
    expect(portalSrc).toContain('unverified_tenants');
    expect(portalSrc).not.toContain('activeTenants');
    expect(portalSrc).toContain('Promise.allSettled');
    expect(mapSrc).toContain('mapRef.current.remove()');

    for (const tabId of ['tenants', 'onboarding', 'users', 'countdowns', 'map', 'ops', 'backups', 'audit']) {
      expect(portalSrc).toContain(`id: '${tabId}'`);
      expect(portalSrc).toContain(`activeTab === '${tabId}'`);
    }

    const devFiles = [
      'frontend/src/pages/HiddenDeveloperPortal.jsx',
      'frontend/src/pages/developer/DeveloperTenantsSection.jsx',
      'frontend/src/pages/developer/DeveloperOnboardingSection.jsx',
      'frontend/src/pages/developer/DeveloperUsersSection.jsx',
      'frontend/src/pages/developer/DeveloperCountdownsSection.jsx',
      'frontend/src/pages/developer/DeveloperMapSection.jsx',
      'frontend/src/pages/developer/DeveloperSystemOpsSection.jsx',
      'frontend/src/pages/developer/DeveloperBackupsSection.jsx',
      'frontend/src/pages/developer/DeveloperDataAuditSection.jsx',
      'frontend/src/pages/developer/DeveloperSupportPanel.jsx'
    ];

    for (const rel of devFiles) {
      const fullPath = path.resolve(__dirname, '../../..', rel);
      const lines = fs.readFileSync(fullPath, 'utf8').split(/\r?\n/);
      const tooltipViolations = lines.filter((line, idx) => {
        if (!/\btitle\s*=/.test(line)) return false;
        const win = lines.slice(Math.max(0, idx - 6), idx + 1).join(' ');
        return !/<(EmptyState|AppShell|AnalyticsOverviewCard|QuickActionsCard|SystemStatusCard)\b/.test(win);
      });
      expect(tooltipViolations).toEqual([]);
    }

    const migDir = path.resolve(__dirname, '../../../database/migrations');
    const downDir = path.resolve(__dirname, '../../../database/rollbacks');
    const ups = fs.readdirSync(migDir).filter((f) => /^\d+_.*\.sql$/.test(f)).sort();
    const downs = fs.readdirSync(downDir).filter((f) => /^\d+_down\.sql$/.test(f)).sort();
    expect(ups.length).toBeGreaterThanOrEqual(35);
    expect(downs.length).toBe(ups.length);
  });
});
