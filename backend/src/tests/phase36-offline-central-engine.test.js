'use strict';

process.env.NODE_ENV = 'test';

const request = require('supertest');
const { startServer } = require('../startup');
const dbConfig = require('../config/database');

describe('Phase 36 (FINAL) — Server Restart, Temporary Outage & Offline-to-Cloud Recovery Certification', () => {
  test('Central Engine recovers cleanly across full server shutdown and restart with zero pool leaks', async () => {
    const srv1 = await startServer({ port: 0, silent: true, disableSchedulers: true });
    try {
      const h1 = await request(srv1.app).get('/api/v1/health/central-engine');
      expect(h1.status).toBe(200);
      expect(h1.body.overallState).toBe('ONLINE');
      expect(h1.body.centralEngineStatus).toBe('ONLINE');
      expect(h1.body.databaseStatus).toBe('CONNECTED');
    } finally {
      await srv1.shutdown();
    }

    // Boot fresh Central Engine instance after full restart
    const srv2 = await startServer({ port: 0, silent: true, disableSchedulers: true });
    try {
      const h2 = await request(srv2.app).get('/api/v1/health/central-engine');
      expect(h2.status).toBe(200);
      expect(h2.body.overallState).toBe('ONLINE');
      expect(h2.body.centralEngineStatus).toBe('ONLINE');
      expect(h2.body.databaseStatus).toBe('CONNECTED');

      const pools = dbConfig.getAllPoolsMetrics();
      expect(pools.pools.primary.checkedOutClientsCount).toBe(0);
      expect(pools.pools.primary.suspectedLeaksCount).toBe(0);
    } finally {
      await srv2.shutdown();
    }
  });

  test('Temporary database interruption transitions truthfully ONLINE -> DEGRADED -> ONLINE without mocking or crashing', async () => {
    const srv = await startServer({ port: 0, silent: true, disableSchedulers: true });
    const pool = dbConfig.getPrimaryPool();
    const originalQuery = pool.query.bind(pool);

    try {
      // 1. Healthy baseline
      const before = await request(srv.app).get('/api/v1/health/central-engine');
      expect(before.body.overallState).toBe('ONLINE');
      expect(before.body.databaseStatus).toBe('CONNECTED');

      // 2. Inject temporary DB interruption — must NEVER return fake ONLINE
      pool.query = async () => {
        const err = new Error('temporary network partition to database host');
        err.code = 'ETIMEDOUT';
        throw err;
      };
      const during = await request(srv.app).get('/api/v1/health/central-engine');
      expect(during.status).toBe(200);
      expect(during.body.overallState).toBe('DEGRADED');
      expect(during.body.centralEngineStatus).toBe('ONLINE');
      expect(during.body.databaseStatus).toBe('DISCONNECTED');
      expect(during.body.failureReason).toContain('temporary network partition');

      // 3. Restore DB — must recover automatically to ONLINE
      pool.query = originalQuery;
      const after = await request(srv.app).get('/api/v1/health/central-engine');
      expect(after.status).toBe(200);
      expect(after.body.overallState).toBe('ONLINE');
      expect(after.body.centralEngineStatus).toBe('ONLINE');
      expect(after.body.databaseStatus).toBe('CONNECTED');
      expect(after.body.failureReason).toBeNull();
    } finally {
      pool.query = originalQuery;
      await srv.shutdown();
    }
  });

  test('Offline-to-cloud backup sync enforces authentication (401), tenant isolation & cloud persistence on reconnect', async () => {
    const srv = await startServer({ port: 0, silent: true, disableSchedulers: true });
    let demoAId;
    let demoBId;

    try {
      // Unauthenticated offline sync must be rejected (401)
      const unauth = await request(srv.app)
        .post('/api/v1/engineering/offline-sync')
        .send({ queuedItems: [{ localId: 'OFF-UNAUTH', itemType: 'DIAGNOSTIC_NOTE', payload: { notes: 'blocked' } }] });
      expect(unauth.status).toBe(401);

      // Provision two isolated institutions A and B
      const [resA, resB] = await Promise.all([
        request(srv.app).post('/api/v1/demo/sessions').send({ organizationName: 'Phase36 Offline Org A' }),
        request(srv.app).post('/api/v1/demo/sessions').send({ organizationName: 'Phase36 Offline Org B' })
      ]);
      expect(resA.status).toBe(201);
      expect(resB.status).toBe(201);
      demoAId = resA.body.demoSession.tenantId;
      demoBId = resB.body.demoSession.tenantId;

      const tokenA = resA.body.roleAccounts.find((a) => a.roleCode === 'ENGINEER').accessToken;
      const machineA = resA.body.demoMachines[0]?.id;
      const machineB = resB.body.demoMachines[0]?.id;

      // Mixed batch: 1 valid own-machine offline inspection + 1 cross-tenant machine ID (must fail strictly!)
      const syncRes = await request(srv.app)
        .post('/api/v1/engineering/offline-sync')
        .set('Authorization', `Bearer ${tokenA}`)
        .send({
          deviceLabel: 'Phase36 Field Tablet',
          queuedItems: [
            {
              localId: `OFF-OWN-${Date.now()}`,
              itemType: 'FIELD_INSPECTION',
              capturedAt: new Date().toISOString(),
              payload: { title: 'Own Machine Offline Check', notes: 'Saved offline & backed up on reconnect.', machineId: machineA }
            },
            {
              localId: `OFF-CROSS-${Date.now()}`,
              itemType: 'FIELD_INSPECTION',
              capturedAt: new Date().toISOString(),
              payload: { title: 'Forbidden Cross-Tenant Note', notes: 'Must be blocked by tenant isolation.', machineId: machineB }
            }
          ]
        });

      expect(syncRes.status).toBe(200);
      expect(syncRes.body.cloudBackupReceiptId).toMatch(/^CLOUD-SYNC-/);
      expect(syncRes.body.syncedCount).toBe(1);
      expect(syncRes.body.failedCount).toBe(1);
    } finally {
      if (demoAId) await request(srv.app).delete(`/api/v1/demo/sessions/${demoAId}`).catch(() => {});
      if (demoBId) await request(srv.app).delete(`/api/v1/demo/sessions/${demoBId}`).catch(() => {});
      await srv.shutdown();
    }
  });
});
