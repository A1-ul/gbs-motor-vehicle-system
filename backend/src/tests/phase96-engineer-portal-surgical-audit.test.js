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

describe('Phase 96 (Working System Engine Phase 5) — Portal 2 (EngineerDashboard) 100% Zero-Omission End-to-End Cross-Check', () => {
  let app;
  let demoTenantId;
  let engineerToken;
  let machineId;

  beforeAll(async () => {
    await migrateUp({ silent: true });
    await seedReferenceCatalogs({ silent: true });
    app = createApp();

    const demoRes = await request(app).post('/api/v1/demo/sessions').send({});
    expect(demoRes.status).toBe(201);
    demoTenantId = demoRes.body.demoSession.tenantId;
    engineerToken = demoRes.body.roleAccounts.find((r) => r.roleCode === 'ENGINEER').accessToken;
    const machList = await request(app)
      .get('/api/v1/machines')
      .set('Authorization', `Bearer ${engineerToken}`);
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

  test('1. All EngineerDashboard & child panel backend endpoints respond truthfully across all 11 tabs', async () => {
    const [
      machRes, faultsRes, notifRes, cablesRes, protRes, hwRes,
      ptRes, ffRes, knRes, covRes, fleetRes, hdRes, twinRes,
      casesRes, partsRes, reportsRes, consRes, confRes, attRes, cctvRes
    ] = await Promise.all([
      request(app).get('/api/v1/machines').set('Authorization', `Bearer ${engineerToken}`),
      request(app).get(`/api/v1/diagnostics/faults?machineId=${machineId}`).set('Authorization', `Bearer ${engineerToken}`),
      request(app).get('/api/v1/notifications').set('Authorization', `Bearer ${engineerToken}`),
      request(app).get('/api/v1/devices/cables').set('Authorization', `Bearer ${engineerToken}`),
      request(app).get('/api/v1/devices/protocols').set('Authorization', `Bearer ${engineerToken}`),
      request(app).get('/api/v1/devices/hardware').set('Authorization', `Bearer ${engineerToken}`),
      request(app).get('/api/v1/engineering/physical-tests/protocols').set('Authorization', `Bearer ${engineerToken}`),
      request(app).get('/api/v1/engineering/fault-families').set('Authorization', `Bearer ${engineerToken}`),
      request(app).get('/api/v1/engineering/knowledge').set('Authorization', `Bearer ${engineerToken}`),
      request(app).get('/api/v1/engineering/coverage-matrix').set('Authorization', `Bearer ${engineerToken}`),
      request(app).get('/api/v1/engineering/fleet/history').set('Authorization', `Bearer ${engineerToken}`),
      request(app).get(`/api/v1/heavy-duty/machines/${machineId}/dashboard`).set('Authorization', `Bearer ${engineerToken}`),
      request(app).get(`/api/v1/anatomy/machines/${machineId}/3d-model`).set('Authorization', `Bearer ${engineerToken}`),
      request(app).get(`/api/v1/repair/cases?machineId=${machineId}`).set('Authorization', `Bearer ${engineerToken}`),
      request(app).get('/api/v1/parts/catalog').set('Authorization', `Bearer ${engineerToken}`),
      request(app).get(`/api/v1/reports?machineId=${machineId}`).set('Authorization', `Bearer ${engineerToken}`),
      request(app).get('/api/v1/consultations').set('Authorization', `Bearer ${engineerToken}`),
      request(app).get('/api/v1/consultations/conferences').set('Authorization', `Bearer ${engineerToken}`),
      request(app).get('/api/v1/users/attendance/policy').set('Authorization', `Bearer ${engineerToken}`),
      request(app).get('/api/v1/cctv/feeds').set('Authorization', `Bearer ${engineerToken}`)
    ]);

    for (const r of [
      machRes, faultsRes, notifRes, cablesRes, protRes, hwRes,
      ptRes, ffRes, knRes, covRes, fleetRes, hdRes, twinRes,
      casesRes, partsRes, reportsRes, consRes, confRes, attRes, cctvRes
    ]) {
      expect(r.status).toBe(200);
    }

    // Engineer can execute 15-Point Heavy-Duty Excavator diagnostic sweep
    const CANONICAL_15_POINTS = [
      'ENGINE_AND_ECM', 'MAIN_HYDRAULIC_PUMP', 'HYDRAULIC_CYLINDERS', 'BOOM_AND_ARM_MOVEMENT',
      'BUCKET_OPERATION', 'SWING_MOTOR_AND_BEARING', 'TRAVEL_MOTORS', 'TRACK_CHAINS_AND_ROLLERS',
      'COOLING_SYSTEM', 'FUEL_INJECTION_SYSTEM', 'ELECTRICAL_CONTROL_SYSTEM', 'JOYSTICK_AND_OPERATOR_CONTROLS',
      'PRESSURE_AND_TEMP_SENSORS', 'HYDRAULIC_FILTERS_AND_OIL', 'SAFETY_AND_WARNING_SYSTEMS'
    ];
    const hdScanRes = await request(app)
      .post(`/api/v1/heavy-duty/machines/${machineId}/excavator-15pt`)
      .set('Authorization', `Bearer ${engineerToken}`)
      .send({
        summary: 'Phase 96 Engineer Excavator 15-pt verification sweep.',
        items: CANONICAL_15_POINTS.map((pointCode) => ({
          pointCode,
          status: 'NORMAL',
          severity: 'LOW',
          notes: `${pointCode} operating within OEM tolerance`
        }))
      });
    expect(hdScanRes.status).toBe(201);
  });

  test('2. EngineerDashboard.jsx & HeavyDutyPanel.jsx mount all 11 NAV tabs, live telemetry listeners & zero native HTML tooltips', () => {
    const engPath = path.resolve(__dirname, '../../../frontend/src/pages/dashboards/EngineerDashboard.jsx');
    const hdPath = path.resolve(__dirname, '../../../frontend/src/components/HeavyDutyPanel.jsx');
    const engSrc = fs.readFileSync(engPath, 'utf8');
    const hdSrc = fs.readFileSync(hdPath, 'utf8');

    for (const tabId of [
      'home', 'diagnostics', 'engineering', 'aiMedia', 'fleetHistory',
      'heavy', 'anatomy', 'repair', 'consultation', 'attendance', 'cctv'
    ]) {
      expect(engSrc).toContain(`id: '${tabId}'`);
      expect(engSrc).toContain(`tab === '${tabId}'`);
    }
    expect(engSrc).toContain("connectNamespace('/telemetry'");
    expect(engSrc).toContain('telemetry:repair-verified');
    expect(hdSrc).toContain('dashErr');

    for (const src of [engSrc, hdSrc]) {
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
