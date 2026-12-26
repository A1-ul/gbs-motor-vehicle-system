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

describe('Phase 98 (Working System Engine Phase 7) — Portal 4 (ManufacturerTechDashboard) 100% Zero-Omission End-to-End Cross-Check', () => {
  let app;
  let demoTenantId;
  let oemToken;
  let machineId;

  beforeAll(async () => {
    await migrateUp({ silent: true });
    await seedReferenceCatalogs({ silent: true });
    app = createApp();

    const demoRes = await request(app).post('/api/v1/demo/sessions').send({});
    expect(demoRes.status).toBe(201);
    demoTenantId = demoRes.body.demoSession.tenantId;
    oemToken = demoRes.body.roleAccounts.find((r) => r.roleCode === 'MANUFACTURER_TECH').accessToken;

    const machList = await request(app)
      .get('/api/v1/machines')
      .set('Authorization', `Bearer ${oemToken}`);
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

  test('1. All ManufacturerTechDashboard endpoints, Firmware Safety Gate & Heavy-Duty OEM tools respond truthfully', async () => {
    const [
      machRes, faultsRes, notifRes, protRes, cablesRes, knRes, covRes,
      fwHistRes, hdRes, twinRes, consRes, attRes, cctvRes
    ] = await Promise.all([
      request(app).get('/api/v1/machines').set('Authorization', `Bearer ${oemToken}`),
      request(app).get(`/api/v1/diagnostics/faults?machineId=${machineId}`).set('Authorization', `Bearer ${oemToken}`),
      request(app).get('/api/v1/notifications').set('Authorization', `Bearer ${oemToken}`),
      request(app).get('/api/v1/devices/protocols').set('Authorization', `Bearer ${oemToken}`),
      request(app).get('/api/v1/devices/cables').set('Authorization', `Bearer ${oemToken}`),
      request(app).get('/api/v1/engineering/knowledge').set('Authorization', `Bearer ${oemToken}`),
      request(app).get('/api/v1/engineering/coverage-matrix').set('Authorization', `Bearer ${oemToken}`),
      request(app).get(`/api/v1/firmware/machines/${machineId}`).set('Authorization', `Bearer ${oemToken}`),
      request(app).get(`/api/v1/heavy-duty/machines/${machineId}/dashboard`).set('Authorization', `Bearer ${oemToken}`),
      request(app).get(`/api/v1/anatomy/machines/${machineId}/3d-model`).set('Authorization', `Bearer ${oemToken}`),
      request(app).get('/api/v1/consultations').set('Authorization', `Bearer ${oemToken}`),
      request(app).get('/api/v1/users/attendance/policy').set('Authorization', `Bearer ${oemToken}`),
      request(app).get('/api/v1/cctv/feeds').set('Authorization', `Bearer ${oemToken}`)
    ]);

    for (const r of [
      machRes, faultsRes, notifRes, protRes, cablesRes, knRes, covRes,
      fwHistRes, hdRes, twinRes, consRes, attRes, cctvRes
    ]) {
      expect(r.status).toBe(200);
    }

    // Firmware Flash Gate passes cleanly at safe 13.4V supply and persists update log
    const fwPass = await request(app)
      .post(`/api/v1/firmware/machines/${machineId}/updates`)
      .set('Authorization', `Bearer ${oemToken}`)
      .send({
        ecuModuleName: 'Main Powertrain ECM',
        targetVersion: 'OEM-FW-2026.9',
        precheckBatteryVoltageV: 13.4,
        compatibilityVerified: true,
        applyImmediately: true
      });
    expect(fwPass.status).toBe(201);
    expect(fwPass.body.updateLog.status).toBe('APPLIED_VERIFIED');

    const fwHistAfter = await request(app)
      .get(`/api/v1/firmware/machines/${machineId}`)
      .set('Authorization', `Bearer ${oemToken}`);
    expect(fwHistAfter.status).toBe(200);
    expect(fwHistAfter.body.updateLogs.some((l) => l.target_version === 'OEM-FW-2026.9')).toBe(true);

    // OEM Tech strictly blocked from Tenant Admin governance
    const rcBlocked = await request(app)
      .get('/api/v1/users/role-counts')
      .set('Authorization', `Bearer ${oemToken}`);
    expect(rcBlocked.status).toBe(403);
  });

  test('2. ManufacturerTechDashboard.jsx & RepairAndVerificationPanel.jsx mount all 10 NAV tabs, Firmware History & zero native tooltips', () => {
    const oemPath = path.resolve(__dirname, '../../../frontend/src/pages/dashboards/ManufacturerTechDashboard.jsx');
    const repPath = path.resolve(__dirname, '../../../frontend/src/components/RepairAndVerificationPanel.jsx');
    const oemSrc = fs.readFileSync(oemPath, 'utf8');
    const repSrc = fs.readFileSync(repPath, 'utf8');

    for (const tabId of [
      'home', 'protocols', 'engineering', 'aiMedia', 'firmware',
      'heavy', 'anatomy', 'consultation', 'attendance', 'cctv'
    ]) {
      expect(oemSrc).toContain(`id: '${tabId}'`);
      expect(oemSrc).toContain(`tab === '${tabId}'`);
    }
    expect(oemSrc).toContain("connectNamespace('/telemetry'");
    expect(oemSrc).toContain('telemetry:repair-verified');
    expect(repSrc).toContain('firmwareLogs');
    expect(repSrc).toContain('/firmware/machines/');

    for (const src of [oemSrc, repSrc]) {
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
