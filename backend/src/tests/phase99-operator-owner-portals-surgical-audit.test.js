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

describe('Phase 99 (Working System Engine Phase 8) — Portals 5 & 6 (OperatorDashboard & VehicleOwnerDashboard) Cross-Check', () => {
  let app;
  let demoTenantId;
  let operatorToken;
  let ownerToken;
  let machineId;

  beforeAll(async () => {
    await migrateUp({ silent: true });
    await seedReferenceCatalogs({ silent: true });
    app = createApp();

    const demoRes = await request(app).post('/api/v1/demo/sessions').send({});
    expect(demoRes.status).toBe(201);
    demoTenantId = demoRes.body.demoSession.tenantId;
    operatorToken = demoRes.body.roleAccounts.find((r) => r.roleCode === 'OPERATOR').accessToken;
    ownerToken = demoRes.body.roleAccounts.find((r) => r.roleCode === 'VEHICLE_OWNER').accessToken;

    const machList = await request(app)
      .get('/api/v1/machines')
      .set('Authorization', `Bearer ${operatorToken}`);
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

  test('1. Portal 5 (Operator) & Portal 6 (VehicleOwner) live endpoints and RBAC isolation verify cleanly', async () => {
    const [
      opMach, opFaults, opNotif, opCables, opHd, opCons, opAtt, opCctv,
      ownMach, ownFaults, ownRep, ownHist, ownNotif, ownParts, ownCons
    ] = await Promise.all([
      request(app).get('/api/v1/machines').set('Authorization', `Bearer ${operatorToken}`),
      request(app).get(`/api/v1/diagnostics/faults?machineId=${machineId}`).set('Authorization', `Bearer ${operatorToken}`),
      request(app).get('/api/v1/notifications').set('Authorization', `Bearer ${operatorToken}`),
      request(app).get('/api/v1/devices/cables').set('Authorization', `Bearer ${operatorToken}`),
      request(app).get(`/api/v1/heavy-duty/machines/${machineId}/dashboard`).set('Authorization', `Bearer ${operatorToken}`),
      request(app).get('/api/v1/consultations').set('Authorization', `Bearer ${operatorToken}`),
      request(app).get('/api/v1/users/attendance/policy').set('Authorization', `Bearer ${operatorToken}`),
      request(app).get('/api/v1/cctv/feeds').set('Authorization', `Bearer ${operatorToken}`),

      request(app).get('/api/v1/machines').set('Authorization', `Bearer ${ownerToken}`),
      request(app).get(`/api/v1/diagnostics/faults?machineId=${machineId}`).set('Authorization', `Bearer ${ownerToken}`),
      request(app).get(`/api/v1/reports?machineId=${machineId}`).set('Authorization', `Bearer ${ownerToken}`),
      request(app).get(`/api/v1/maintenance/machines/${machineId}/service-history`).set('Authorization', `Bearer ${ownerToken}`),
      request(app).get('/api/v1/notifications').set('Authorization', `Bearer ${ownerToken}`),
      request(app).get('/api/v1/parts/catalog').set('Authorization', `Bearer ${ownerToken}`),
      request(app).get('/api/v1/consultations').set('Authorization', `Bearer ${ownerToken}`)
    ]);

    for (const r of [
      opMach, opFaults, opNotif, opCables, opHd, opCons, opAtt, opCctv,
      ownMach, ownFaults, ownRep, ownHist, ownNotif, ownParts, ownCons
    ]) {
      expect(r.status).toBe(200);
    }

    // Strict RBAC negative checks: Operator & VehicleOwner cannot view Tenant Admin role counts; VehicleOwner blocked from workshop CCTV
    const [opBlockedRc, ownBlockedRc, ownBlockedCctv] = await Promise.all([
      request(app).get('/api/v1/users/role-counts').set('Authorization', `Bearer ${operatorToken}`),
      request(app).get('/api/v1/users/role-counts').set('Authorization', `Bearer ${ownerToken}`),
      request(app).get('/api/v1/cctv/feeds').set('Authorization', `Bearer ${ownerToken}`)
    ]);
    expect(opBlockedRc.status).toBe(403);
    expect(ownBlockedRc.status).toBe(403);
    expect(ownBlockedCctv.status).toBe(403);
  });

  test('2. OperatorDashboard.jsx & VehicleOwnerDashboard.jsx mount all NAV tabs, Socket.IO sync & zero native HTML tooltips', () => {
    const opPath = path.resolve(__dirname, '../../../frontend/src/pages/dashboards/OperatorDashboard.jsx');
    const ownPath = path.resolve(__dirname, '../../../frontend/src/pages/dashboards/VehicleOwnerDashboard.jsx');
    const opSrc = fs.readFileSync(opPath, 'utf8');
    const ownSrc = fs.readFileSync(ownPath, 'utf8');

    for (const tabId of ['safety', 'diagnostics', 'aiMedia', 'heavy', 'consultation', 'attendance', 'cctv']) {
      expect(opSrc).toContain(`id: '${tabId}'`);
      expect(opSrc).toContain(`tab === '${tabId}'`);
    }
    for (const tabId of ['summary', 'aiMedia', 'repair', 'reports', 'consultation']) {
      expect(ownSrc).toContain(`id: '${tabId}'`);
      expect(ownSrc).toContain(`tab === '${tabId}'`);
    }

    expect(opSrc).toContain("connectNamespace('/telemetry'");
    expect(ownSrc).toContain("connectNamespace('/telemetry'");
    expect(ownSrc).not.toContain("'Not yet scanned'}%");

    for (const src of [opSrc, ownSrc]) {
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
