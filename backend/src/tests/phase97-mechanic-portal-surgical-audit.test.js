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

describe('Phase 97 (Working System Engine Phase 6) — Portal 3 (MechanicDashboard) 100% Zero-Omission End-to-End Cross-Check', () => {
  let app;
  let demoTenantId;
  let mechanicToken;
  let machineId;

  beforeAll(async () => {
    await migrateUp({ silent: true });
    await seedReferenceCatalogs({ silent: true });
    app = createApp();

    const demoRes = await request(app).post('/api/v1/demo/sessions').send({});
    expect(demoRes.status).toBe(201);
    demoTenantId = demoRes.body.demoSession.tenantId;
    mechanicToken = demoRes.body.roleAccounts.find((r) => r.roleCode === 'MECHANIC').accessToken;

    const machList = await request(app)
      .get('/api/v1/machines')
      .set('Authorization', `Bearer ${mechanicToken}`);
    expect(machList.status).toBe(200);
    machineId = machList.body.machines?.[0]?.id;
    expect(machineId).toBeTruthy();
  });

  afterAll(async () => {
    if (demoTenantId) {
      await request(app).delete(`/api/v1/demo/sessions/${demoTenantId}`).catch(() => {});
    }
    await closeDemoPool().catch(() => {});
    await closePool();
  });

  test('1. All MechanicDashboard & child panel backend endpoints respond truthfully while admin-only routes return 403', async () => {
    const [
      machRes, faultsRes, notifRes, cablesRes, matchRes, protRes,
      ptRes, knRes, twinRes, casesRes, partsRes, consRes, attRes, cctvRes
    ] = await Promise.all([
      request(app).get('/api/v1/machines').set('Authorization', `Bearer ${mechanicToken}`),
      request(app).get(`/api/v1/diagnostics/faults?machineId=${machineId}`).set('Authorization', `Bearer ${mechanicToken}`),
      request(app).get('/api/v1/notifications').set('Authorization', `Bearer ${mechanicToken}`),
      request(app).get('/api/v1/devices/cables').set('Authorization', `Bearer ${mechanicToken}`),
      request(app).get(`/api/v1/devices/cables/match?machineId=${machineId}`).set('Authorization', `Bearer ${mechanicToken}`),
      request(app).get('/api/v1/devices/protocols').set('Authorization', `Bearer ${mechanicToken}`),
      request(app).get('/api/v1/engineering/physical-tests/protocols').set('Authorization', `Bearer ${mechanicToken}`),
      request(app).get('/api/v1/engineering/knowledge').set('Authorization', `Bearer ${mechanicToken}`),
      request(app).get(`/api/v1/anatomy/machines/${machineId}/3d-model`).set('Authorization', `Bearer ${mechanicToken}`),
      request(app).get(`/api/v1/repair/cases?machineId=${machineId}`).set('Authorization', `Bearer ${mechanicToken}`),
      request(app).get('/api/v1/parts/catalog').set('Authorization', `Bearer ${mechanicToken}`),
      request(app).get('/api/v1/consultations').set('Authorization', `Bearer ${mechanicToken}`),
      request(app).get('/api/v1/users/attendance/policy').set('Authorization', `Bearer ${mechanicToken}`),
      request(app).get('/api/v1/cctv/feeds').set('Authorization', `Bearer ${mechanicToken}`)
    ]);

    for (const r of [
      machRes, faultsRes, notifRes, cablesRes, matchRes, protRes,
      ptRes, knRes, twinRes, casesRes, partsRes, consRes, attRes, cctvRes
    ]) {
      expect(r.status).toBe(200);
    }

    // Mechanic strictly blocked from Tenant Admin-only governance routes
    const [rcBlocked, brandBlocked] = await Promise.all([
      request(app).get('/api/v1/users/role-counts').set('Authorization', `Bearer ${mechanicToken}`),
      request(app).put('/api/v1/tenants/me/branding').set('Authorization', `Bearer ${mechanicToken}`).send({ organizationName: 'Attempt' })
    ]);
    expect(rcBlocked.status).toBe(403);
    expect(brandBlocked.status).toBe(403);
  });

  test('2. MechanicDashboard.jsx & Machine3DViewer.jsx mount all 9 NAV tabs, live telemetry listeners & zero native HTML tooltips', () => {
    const mechPath = path.resolve(__dirname, '../../../frontend/src/pages/dashboards/MechanicDashboard.jsx');
    const viewerPath = path.resolve(__dirname, '../../../frontend/src/components/Machine3DViewer.jsx');
    const mechSrc = fs.readFileSync(mechPath, 'utf8');
    const viewerSrc = fs.readFileSync(viewerPath, 'utf8');

    for (const tabId of [
      'home', 'cables', 'engineering', 'aiMedia', 'repair',
      'anatomy', 'consultation', 'attendance', 'cctv'
    ]) {
      expect(mechSrc).toContain(`id: '${tabId}'`);
      expect(mechSrc).toContain(`tab === '${tabId}'`);
    }
    expect(mechSrc).toContain("connectNamespace('/telemetry'");
    expect(mechSrc).toContain('telemetry:repair-verified');
    expect(viewerSrc).toContain('loadErr');

    for (const src of [mechSrc, viewerSrc]) {
      const lines = src.split(/\r?\n/);
      const tooltipViolations = lines.filter((line, idx) => {
        if (!/\btitle\s*=/.test(line)) return false;
        const win = lines.slice(Math.max(0, idx - 6), idx + 1).join(' ');
        return !/<(EmptyState|AppShell|AnalyticsOverviewCard|QuickActionsCard|SystemStatusCard)\b/.test(win);
      });
      expect(tooltipViolations).toEqual([]);
    }
  });
});
