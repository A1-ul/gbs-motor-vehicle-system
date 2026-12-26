'use strict';

process.env.NODE_ENV = 'test';

const fs = require('fs');
const path = require('path');
const request = require('supertest');
const { createApp } = require('../app');
const { migrateUp, seedReferenceCatalogs } = require('../../../scripts/run-migrations');
const { closePool } = require('../config/database');
const { closeDemoPool } = require('../config/demo-database');

jest.setTimeout(60000);

describe('Phase 95 (Working System Engine Phase 4) — Portal 1 (AdminDashboard) 100% Zero-Omission End-to-End Cross-Check', () => {
  let app;
  let demoTenantId;
  let adminToken;
  let mechanicToken;

  beforeAll(async () => {
    await migrateUp({ silent: true });
    await seedReferenceCatalogs({ silent: true });
    app = createApp();

    const demoRes = await request(app).post('/api/v1/demo/sessions').send({});
    expect(demoRes.status).toBe(201);
    demoTenantId = demoRes.body.demoSession.tenantId;
    adminToken = demoRes.body.roleAccounts.find((r) => r.roleCode === 'TENANT_ADMIN').accessToken;
    mechanicToken = demoRes.body.roleAccounts.find((r) => r.roleCode === 'MECHANIC').accessToken;
  });

  afterAll(async () => {
    if (demoTenantId) {
      await request(app).delete(`/api/v1/demo/sessions/${demoTenantId}`).catch(() => {});
    }
    await closeDemoPool().catch(() => {});
    await closePool();
  });

  test('1. All AdminDashboard core & module endpoints return live DB-backed payloads with online_status & machine plate support', async () => {
    // 1. Overview KPI & Directory endpoints
    const [rcRes, usrRes, machRes, catRes, subRes, auditRes, notifRes] = await Promise.all([
      request(app).get('/api/v1/users/role-counts').set('Authorization', `Bearer ${adminToken}`),
      request(app).get('/api/v1/users').set('Authorization', `Bearer ${adminToken}`),
      request(app).get('/api/v1/machines').set('Authorization', `Bearer ${adminToken}`),
      request(app).get('/api/v1/machines/catalog').set('Authorization', `Bearer ${adminToken}`),
      request(app).get('/api/v1/tenants/me/subscription').set('Authorization', `Bearer ${adminToken}`),
      request(app).get('/api/v1/audit').set('Authorization', `Bearer ${adminToken}`),
      request(app).get('/api/v1/notifications').set('Authorization', `Bearer ${adminToken}`)
    ]);

    expect(rcRes.status).toBe(200);
    expect(usrRes.status).toBe(200);
    expect(usrRes.body.users[0]).toHaveProperty('online_status');
    expect(machRes.status).toBe(200);
    expect(catRes.status).toBe(200);
    expect(subRes.status).toBe(200);
    expect(subRes.body.tenant).toBeTruthy();
    expect(auditRes.status).toBe(200);
    expect(notifRes.status).toBe(200);

    // Non-admin strictly blocked from Admin-only role-counts
    const mechBlocked = await request(app)
      .get('/api/v1/users/role-counts')
      .set('Authorization', `Bearer ${mechanicToken}`);
    expect(mechBlocked.status).toBe(403);

    // 2. Register Machine with registrationPlate + generationId
    const gen = catRes.body.generations[0];
    const regMachineRes = await request(app)
      .post('/api/v1/machines')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        generationId: gen.id,
        vinOrSerial: `P95-ADMIN-VIN-${Date.now()}`,
        registrationPlate: 'GR-9500-GBS',
        productionYear: Number(gen.year_start) || 2024
      });
    expect(regMachineRes.status).toBe(201);
    expect(regMachineRes.body.machine.registration_plate).toBe('GR-9500-GBS');

    // 3. Remaining Admin child panel backend feeds
    const [fleetHist, cables, fleetGuides, branding, staffIds, attendancePol, cctvFeeds, devSupport, migJobs] = await Promise.all([
      request(app).get('/api/v1/engineering/fleet/history').set('Authorization', `Bearer ${adminToken}`),
      request(app).get('/api/v1/devices/cables').set('Authorization', `Bearer ${adminToken}`),
      request(app).get('/api/v1/guides').set('Authorization', `Bearer ${adminToken}`),
      request(app).get('/api/v1/tenants/me/branding').set('Authorization', `Bearer ${adminToken}`),
      request(app).get('/api/v1/users/staff-ids').set('Authorization', `Bearer ${adminToken}`),
      request(app).get('/api/v1/users/attendance/policy').set('Authorization', `Bearer ${adminToken}`),
      request(app).get('/api/v1/cctv/feeds').set('Authorization', `Bearer ${adminToken}`),
      request(app).get('/api/v1/tenants/me/developer-support').set('Authorization', `Bearer ${adminToken}`),
      request(app).get('/api/v1/migrations/jobs').set('Authorization', `Bearer ${adminToken}`)
    ]);

    for (const r of [fleetHist, cables, fleetGuides, branding, staffIds, attendancePol, cctvFeeds, devSupport, migJobs]) {
      expect(r.status).toBe(200);
    }
  });

  test('2. AdminDashboard.jsx mounts all 14 NAV tabs, Registration Plate input & zero native HTML tooltips', () => {
    const adminPath = path.resolve(__dirname, '../../../frontend/src/pages/dashboards/AdminDashboard.jsx');
    const src = fs.readFileSync(adminPath, 'utf8');
    const lines = src.split(/\r?\n/);

    for (const tabId of [
      'overview', 'fleet', 'fleetHistory', 'diagnostics', 'engineering', 'aiMedia',
      'anatomy', 'repair', 'attendance', 'cctv', 'brandingIds', 'support', 'migration', 'billing'
    ]) {
      expect(src).toContain(`id: '${tabId}'`);
      expect(src).toContain(`tab === '${tabId}'`);
    }
    expect(src).toContain('Registration Plate');
    expect(src).toContain('online_status');

    const tooltipViolations = lines.filter((line, idx) => {
      if (!/\btitle\s*=/.test(line)) return false;
      const win = lines.slice(Math.max(0, idx - 6), idx + 1).join(' ');
      return !/<(EmptyState|AppShell|AnalyticsOverviewCard|QuickActionsCard|SystemStatusCard)\b/.test(win);
    });
    expect(tooltipViolations).toEqual([]);
  });
});
