'use strict';

process.env.NODE_ENV = 'test';

const fs = require('fs');
const path = require('path');
const request = require('supertest');
const { startServer } = require('../startup');

const ROOT_DIR = path.resolve(__dirname, '../../..');

describe('Phase 35 — Full Offline Work Vault, Automatic Cloud Backup Sync & Developer 8-Field Central Engine Monitor', () => {
  let srv;
  let demoTenantId;
  let engineerToken;
  let demoMachineId;

  beforeAll(async () => {
    srv = await startServer({ port: 0, silent: true, disableSchedulers: true });
    const demoRes = await request(srv.app)
      .post('/api/v1/demo/sessions')
      .send({ organizationName: 'Phase 35 Offline Vault Workshop' });
    expect(demoRes.status).toBe(201);
    demoTenantId = demoRes.body.demoSession.tenantId;
    engineerToken = demoRes.body.roleAccounts.find((a) => a.roleCode === 'ENGINEER').accessToken;
    demoMachineId = demoRes.body.demoMachines[0]?.id || null;
  });

  afterAll(async () => {
    if (demoTenantId && srv) {
      await request(srv.app).delete(`/api/v1/demo/sessions/${demoTenantId}`).catch(() => {});
    }
    if (srv) {
      await srv.shutdown();
    }
  });

  test('Offline sync persists DIAGNOSTIC_NOTE & FIELD_INSPECTION to cloud PostgreSQL with backup receipt and deduplicates retries cleanly', async () => {
    const suffix = Date.now().toString();
    const batch = {
      deviceLabel: 'Workshop Rugged Tablet #01',
      queuedItems: [
        {
          localId: `OFF-NOTE-${suffix}`,
          itemType: 'DIAGNOSTIC_NOTE',
          capturedAt: new Date().toISOString(),
          payload: {
            title: 'Offline Fuel Rail Inspection',
            notes: 'Measured 415 bar rail pressure at idle while disconnected from internet.',
            machineId: demoMachineId
          }
        },
        {
          localId: `OFF-INSP-${suffix}`,
          itemType: 'FIELD_INSPECTION',
          capturedAt: new Date().toISOString(),
          payload: {
            title: 'Excavator Hydraulic Hose Visual Check',
            notes: 'No external weeping on boom cylinder circuit; ready for cloud backup.',
            machineId: demoMachineId
          }
        }
      ]
    };

    // 1. First sync persists both items and issues a CLOUD-SYNC receipt
    const res1 = await request(srv.app)
      .post('/api/v1/engineering/offline-sync')
      .set('Authorization', `Bearer ${engineerToken}`)
      .send(batch);
    expect(res1.status).toBe(200);
    expect(res1.body.success).toBe(true);
    expect(res1.body.cloudBackupReceiptId).toMatch(/^CLOUD-SYNC-/);
    expect(res1.body.cloudHost).toBe('POSTGRESQL_CLOUD_PERSISTENT');
    expect(res1.body.syncedCount).toBe(2);
    expect(res1.body.deduplicatedCount).toBe(0);
    expect(res1.body.failedCount).toBe(0);

    // 2. Re-sending exact same batch after flaky reconnect deduplicates cleanly without creating duplicates
    const res2 = await request(srv.app)
      .post('/api/v1/engineering/offline-sync')
      .set('Authorization', `Bearer ${engineerToken}`)
      .send(batch);
    expect(res2.status).toBe(200);
    expect(res2.body.syncedCount).toBe(0);
    expect(res2.body.deduplicatedCount).toBe(2);
    expect(res2.body.failedCount).toBe(0);
  });

  test('DeveloperSystemOpsSection.jsx renders all 8 required Central Engine Connection Monitor fields & OfflineSyncBar wires auto-sync + local backup', () => {
    const opsUi = fs.readFileSync(path.join(ROOT_DIR, 'frontend', 'src', 'pages', 'developer', 'DeveloperSystemOpsSection.jsx'), 'utf8');
    const syncBar = fs.readFileSync(path.join(ROOT_DIR, 'frontend', 'src', 'components', 'OfflineSyncBar.jsx'), 'utf8');

    for (const label of [
      '1. Frontend Status',
      '2. Central Engine Status',
      '3. Database Status',
      '4. API Response Time',
      '5. Last Successful Connection',
      '6. Last Failure Reason',
      '7. Server Uptime',
      '8. Recent Connection Errors',
      'Probe Central Engine Now'
    ]) {
      expect(opsUi).toContain(label);
    }

    expect(syncBar).toContain('subscribeConnectionState');
    expect(syncBar).toContain('onCentralEngineRecovered');
    expect(syncBar).toContain('exportOfflineBackupSnapshot');
    expect(syncBar).toContain('Save Offline Note');
  });
});
