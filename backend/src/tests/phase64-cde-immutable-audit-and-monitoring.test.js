'use strict';

process.env.NODE_ENV = 'test';

const request = require('supertest');
const { createApp } = require('../app');
const { query, closePool } = require('../config/database');
const { config } = require('../config/env');
const { migrateUp, seedReferenceCatalogs } = require('../../../scripts/run-migrations');
const { ensurePermanentDeveloperAccount } = require('../../../scripts/init-developer');

describe('Phase 64 — CDE Phase 16: Tamper-Evident Hash-Chained Append-Only Audit Ledger & Central Live Multi-System Monitoring', () => {
  const app = createApp();
  const DEV_EMAIL = config.developer.email;
  const DEV_PASS = config.developer.initialPassword;

  let ownerToken;
  let createdAlertIds = [];
  let createdSnapshotIds = [];

  beforeAll(async () => {
    await migrateUp({ silent: true });
    await seedReferenceCatalogs({ silent: true });
    await ensurePermanentDeveloperAccount({ silent: true });

    const login = await request(app)
      .post('/api/v1/central-control/identity/login')
      .send({ email: DEV_EMAIL, password: DEV_PASS });
    expect(login.status).toBe(200);
    ownerToken = login.body.accessToken;
  });

  afterAll(async () => {
    if (createdAlertIds.length > 0) {
      await query('DELETE FROM cde_monitoring_alerts WHERE id = ANY($1::uuid[])', [createdAlertIds]).catch(() => {});
    }
    if (createdSnapshotIds.length > 0) {
      await query('DELETE FROM cde_system_health_snapshots WHERE id = ANY($1::uuid[])', [createdSnapshotIds]).catch(() => {});
    }
    await closePool();
  });

  test('Appends SHA-256 hash-chained immutable audit records, blocks UPDATE/DELETE at PostgreSQL trigger level, verifies chain integrity & produces signed compliance exports', async () => {
    const a1 = await request(app)
      .post('/api/v1/central-control/observability/audit')
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({
        systemId: 'gbs-motor-vehicle-system',
        operation: 'GOVERNANCE_POLICY_CHANGE',
        previousState: { level: 'STANDARD' },
        newState: { level: 'ZERO_TRUST_STRICT' },
        result: 'SUCCESS'
      });
    expect(a1.status).toBe(201);
    expect(a1.body.entry.entry_hash).toMatch(/^[0-9a-f]{64}$/);

    const a2 = await request(app)
      .post('/api/v1/central-control/observability/audit')
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({
        systemId: 'gbs-motor-vehicle-system',
        operation: 'LICENSE_AUDIT_CHECK',
        previousState: { checked: false },
        newState: { checked: true },
        result: 'SUCCESS'
      });
    expect(a2.status).toBe(201);
    expect(a2.body.entry.prev_hash).toBe(a1.body.entry.entry_hash);

    // PostgreSQL BEFORE UPDATE / BEFORE DELETE trigger MUST block tampering!
    await expect(
      query("UPDATE cde_immutable_audit_ledger SET result = 'FAILED' WHERE audit_uid = $1", [a1.body.entry.audit_uid])
    ).rejects.toThrow(/IMMUTABLE_AUDIT_VIOLATION/);

    await expect(
      query('DELETE FROM cde_immutable_audit_ledger WHERE audit_uid = $1', [a1.body.entry.audit_uid])
    ).rejects.toThrow(/IMMUTABLE_AUDIT_VIOLATION/);

    // Integrity verification confirms entire hash chain is intact
    const ver = await request(app)
      .get('/api/v1/central-control/observability/audit/verify-integrity')
      .set('Authorization', `Bearer ${ownerToken}`);
    expect(ver.status).toBe(200);
    expect(ver.body.integrity.intact).toBe(true);
    expect(ver.body.integrity.verifiedCount).toBeGreaterThanOrEqual(2);

    // Authorized compliance export includes SHA-256 digest & integrity proof
    const exp = await request(app)
      .get('/api/v1/central-control/observability/audit/export?regulation=GHANA_DATA_PROTECTION_ACT_843')
      .set('Authorization', `Bearer ${ownerToken}`);
    expect(exp.status).toBe(200);
    expect(exp.body.report.exportSha256).toMatch(/^[0-9a-f]{64}$/);
    expect(exp.body.report.chainIntegrity.intact).toBe(true);
  });

  test('Monitors all registered GBS systems without fabricating green statuses, probes genuine host telemetry, and raises/resolves outage alerts', async () => {
    // 1. Probe genuine local host telemetry
    const probe = await request(app)
      .post('/api/v1/central-control/observability/monitoring/probe-host')
      .set('Authorization', `Bearer ${ownerToken}`);
    expect(probe.status).toBe(201);
    createdSnapshotIds.push(probe.body.snapshot.id);
    expect(probe.body.snapshot.database_available).toBe(true);

    // 2. Dashboard truthfully reports NOT_REPORTED_AWAITING_HEARTBEAT for unreported external systems (zero fake green!)
    const dashBefore = await request(app)
      .get('/api/v1/central-control/observability/monitoring/dashboard')
      .set('Authorization', `Bearer ${ownerToken}`);
    expect(dashBefore.status).toBe(200);
    const realEstateSys = dashBefore.body.dashboard.systems.find((s) => s.systemId === 'gbs-real-estate');
    expect(realEstateSys.monitoringState).toBe('NOT_REPORTED_AWAITING_HEARTBEAT');
    expect(realEstateSys.fabricatedGreenForbidden).toBe(true);

    // 3. Ingest degraded/outage snapshot for gbs-nsms -> triggers CRITICAL & HIGH alerts automatically
    const outage = await request(app)
      .post('/api/v1/central-control/observability/monitoring/snapshots')
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({
        systemId: 'gbs-nsms',
        apiHealth: 'DOWN',
        serverHealth: 'DEGRADED',
        databaseAvailable: false,
        responseTimeMs: 3200,
        errorRatePercent: 18.5,
        cpuPercent: 92,
        memoryPercent: 88,
        storagePercent: 60,
        sslValid: false,
        backgroundJobsFailed: 3
      });
    expect(outage.status).toBe(201);
    createdSnapshotIds.push(outage.body.snapshot.id);
    expect(outage.body.overallStatus).toBe('OUTAGE_CRITICAL');
    expect(outage.body.alertsOpened.length).toBeGreaterThanOrEqual(5);

    for (const a of outage.body.alertsOpened) createdAlertIds.push(a.id);

    // 4. Acknowledge & resolve an alert
    const firstAlert = outage.body.alertsOpened[0];
    const resolveRes = await request(app)
      .post(`/api/v1/central-control/observability/monitoring/alerts/${firstAlert.alert_uid}`)
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({ status: 'RESOLVED' });
    expect(resolveRes.status).toBe(200);
    expect(resolveRes.body.alert.status).toBe('RESOLVED');
  });
});
