'use strict';

process.env.NODE_ENV = 'test';

const fs = require('fs');
const path = require('path');
const request = require('supertest');
const { startServer } = require('../startup');
const { query } = require('../config/database');
const { ensurePermanentDeveloperAccount } = require('../../../scripts/init-developer');
const { generateCurrentTotpCode } = require('../security/mfa.service');
const { buildInfrastructureAlerts } = require('../monitoring/telemetry.service');

const ROOT_DIR = path.resolve(__dirname, '../../..');

describe('Phase 32 — Centralized Developer Infrastructure & Pool Monitoring Dashboard', () => {
  let srv;
  let devToken;
  const devEmail = 'phase32-mon-dev@gbs-uimdes.internal';
  const devPass = 'DevPhase32Mon#2026!';
  const deviceFp = 'DEV-PHASE32-MON-FP01';

  beforeAll(async () => {
    await query('UPDATE system_controls SET updated_by_developer_id = NULL WHERE updated_by_developer_id IN (SELECT id FROM developer_accounts WHERE email = $1)', [devEmail]);
    await query('DELETE FROM developer_audit_logs WHERE developer_id IN (SELECT id FROM developer_accounts WHERE email = $1)', [devEmail]);
    await query('DELETE FROM developer_sessions WHERE developer_id IN (SELECT id FROM developer_accounts WHERE email = $1)', [devEmail]);
    await query('DELETE FROM developer_devices WHERE developer_id IN (SELECT id FROM developer_accounts WHERE email = $1)', [devEmail]);
    await query('DELETE FROM developer_accounts WHERE email = $1', [devEmail]);

    const devInfo = await ensurePermanentDeveloperAccount({
      email: devEmail,
      password: devPass,
      fullName: 'Phase 32 Telemetry Auditor',
      returnSecretForBootstrap: true
    });

    srv = await startServer({ port: 0, silent: true, disableSchedulers: true });
    const loginRes = await request(srv.app)
      .post('/api/v1/dev-control/auth/login')
      .send({
        email: devEmail,
        password: devPass,
        totpCode: generateCurrentTotpCode(devInfo.bootstrapTotpSecret),
        deviceFingerprint: deviceFp,
        deviceLabel: 'Phase 32 Workstation',
        trustFirstDevice: true
      });
    expect(loginRes.status).toBe(200);
    devToken = loginRes.body.accessToken;
  });

  afterAll(async () => {
    await query('UPDATE system_controls SET updated_by_developer_id = NULL WHERE updated_by_developer_id IN (SELECT id FROM developer_accounts WHERE email = $1)', [devEmail]).catch(() => {});
    await query('DELETE FROM developer_audit_logs WHERE developer_id IN (SELECT id FROM developer_accounts WHERE email = $1)', [devEmail]).catch(() => {});
    await query('DELETE FROM developer_sessions WHERE developer_id IN (SELECT id FROM developer_accounts WHERE email = $1)', [devEmail]).catch(() => {});
    await query('DELETE FROM developer_devices WHERE developer_id IN (SELECT id FROM developer_accounts WHERE email = $1)', [devEmail]).catch(() => {});
    await query('DELETE FROM developer_accounts WHERE email = $1', [devEmail]).catch(() => {});
    if (srv) {
      await srv.shutdown();
    }
  });

  test('Centralized alert aggregator raises WARNING and CRITICAL alerts accurately across RAM, DB Pool, Storage, Jobs & 5xx errors', () => {
    const ok = buildInfrastructureAlerts({
      hostMemPct: 45,
      pools: { activeAlerts: [] },
      storageAndQueue: { databaseStorage: { alertLevel: 'HEALTHY' }, backgroundJobs: { failed: 0 } },
      http: { totalRequests: 100, serverErrorRatePercent: 0 }
    });
    expect(ok.overallStatus).toBe('HEALTHY');
    expect(ok.alerts).toHaveLength(0);

    const crit = buildInfrastructureAlerts({
      hostMemPct: 95,
      pools: { activeAlerts: [{ pool: 'primary', level: 'CRITICAL', utilizationPercent: 96, activeConnections: 15, maxConnections: 15, waitingRequests: 4 }] },
      storageAndQueue: { databaseStorage: { alertLevel: 'WARNING', utilizationPercent: 80, usedMB: 410, quotaMB: 512 }, backgroundJobs: { failed: 2 } },
      http: { totalRequests: 50, serverErrorRatePercent: 10 }
    });
    expect(crit.overallStatus).toBe('CRITICAL');
    expect(crit.alerts.length).toBe(5);
  });

  test('GET /api/v1/dev-control/telemetry returns unified CPU/RAM, Pools, Storage, HTTP Latency, Jobs, Backups & Alerts with zero leaked secrets', async () => {
    const res = await request(srv.app)
      .get('/api/v1/dev-control/telemetry')
      .set('Authorization', `Bearer ${devToken}`);

    expect(res.status).toBe(200);
    expect(res.body.success).toBe(true);
    const live = res.body.live;
    expect(live).toBeTruthy();
    expect(typeof live.uptimeSeconds).toBe('number');
    expect(typeof live.process.cpuPercent).toBe('number');
    expect(typeof live.process.rssMB).toBe('number');
    expect(live.pools.pools.primary).toBeTruthy();
    expect(live.storageAndQueue.databaseStorage.usedBytes).toBeGreaterThan(0);
    expect(live.http.totalRequests).toBeGreaterThanOrEqual(1);
    expect(Array.isArray(live.alerts)).toBe(true);
    expect(['HEALTHY', 'WARNING', 'CRITICAL']).toContain(live.overallStatus);

    const serialized = JSON.stringify(res.body);
    expect(serialized).not.toMatch(/postgres(?:ql)?:\/\/[^:\s]+:[^@\s]+@/i);
  });

  test('DeveloperSystemOpsSection.jsx renders visual Infrastructure & Pool Monitoring widgets', () => {
    const ui = fs.readFileSync(path.join(ROOT_DIR, 'frontend', 'src', 'pages', 'developer', 'DeveloperSystemOpsSection.jsx'), 'utf8');
    expect(ui).toContain('Centralized Infrastructure &amp; Pool Monitoring');
    expect(ui).toContain('PostgreSQL Connection Pools');
    expect(ui).toContain('PostgreSQL &amp; Media Storage Capacity');
    expect(ui).toContain('API Latency &amp; Errors');
    expect(ui).toContain('Active Resource Alerts');
  });
});
