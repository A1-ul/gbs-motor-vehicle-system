'use strict';

process.env.NODE_ENV = 'test';

const request = require('supertest');
const { startServer } = require('../startup');
const { query } = require('../config/database');
const { migrateUp, seedReferenceCatalogs } = require('../../../scripts/run-migrations');
const { hashPassword } = require('../security/password.service');

describe('Phase 22 — Offline PWA Operation, Local Reading Queue Cloud Sync & Multi-Device / LAN Access (REQ-091, REQ-092)', () => {
  let srv;
  let tenantAId;
  let tenantBId;
  let engTokenA;
  let machineAId;
  let machineBId;

  beforeAll(async () => {
    await migrateUp({ silent: true });
    await seedReferenceCatalogs({ silent: true });

    for (const code of ['GBS-P22-A', 'GBS-P22-B']) {
      await query('DELETE FROM instrument_readings WHERE tenant_id IN (SELECT id FROM tenants WHERE tenant_code = $1)', [code]);
      await query('DELETE FROM physical_test_results WHERE tenant_id IN (SELECT id FROM tenants WHERE tenant_code = $1)', [code]);
      await query('DELETE FROM registered_machines WHERE tenant_id IN (SELECT id FROM tenants WHERE tenant_code = $1)', [code]);
      await query('DELETE FROM activity_logs WHERE tenant_id IN (SELECT id FROM tenants WHERE tenant_code = $1)', [code]);
      await query('DELETE FROM audit_logs WHERE tenant_id IN (SELECT id FROM tenants WHERE tenant_code = $1)', [code]);
      await query('DELETE FROM user_sessions WHERE tenant_id IN (SELECT id FROM tenants WHERE tenant_code = $1)', [code]);
      await query('DELETE FROM users WHERE tenant_id IN (SELECT id FROM tenants WHERE tenant_code = $1)', [code]);
      await query('DELETE FROM tenants WHERE tenant_code = $1', [code]);
    }

    const tA = await query(
      `INSERT INTO tenants (tenant_uid, tenant_code, institution_uid, subscription_uid, name, status)
       VALUES ('TEN-2026-P22A', 'GBS-P22-A', 'INS-2026-P22A', 'SUB-2026-P22A', 'Phase 22 Offline PWA Lab A', 'ACTIVE_PAID')
       RETURNING id`
    );
    const tB = await query(
      `INSERT INTO tenants (tenant_uid, tenant_code, institution_uid, subscription_uid, name, status)
       VALUES ('TEN-2026-P22B', 'GBS-P22-B', 'INS-2026-P22B', 'SUB-2026-P22B', 'Phase 22 Isolated Fleet B', 'ACTIVE_PAID')
       RETURNING id`
    );
    tenantAId = tA.rows[0].id;
    tenantBId = tB.rows[0].id;

    const passHash = await hashPassword('PwaPhase22#2026');
    await query(
      `INSERT INTO users (tenant_id, role_code, full_name, email, password_hash, email_verified, approval_status, account_status)
       VALUES ($1, 'ENGINEER', 'Field Engineer P22', 'eng-a@p22.local', $2, TRUE, 'APPROVED', 'ACTIVE')`,
      [tenantAId, passHash]
    );

    const nissanMeta = await query(
      `SELECT mm.id AS model_id, mg.id AS gen_id
       FROM machine_models mm
       JOIN machine_generations mg ON mg.model_id = mm.id
       WHERE mm.model_code = 'NISSAN-NAVARA-D23' LIMIT 1`
    );
    machineAId = (
      await query(
        `INSERT INTO registered_machines (tenant_id, model_id, generation_id, vin_or_serial, production_year)
         VALUES ($1,$2,$3,'MNTVCUD23Z0002201',2023) RETURNING id`,
        [tenantAId, nissanMeta.rows[0].model_id, nissanMeta.rows[0].gen_id]
      )
    ).rows[0].id;
    machineBId = (
      await query(
        `INSERT INTO registered_machines (tenant_id, model_id, generation_id, vin_or_serial, production_year)
         VALUES ($1,$2,$3,'MNTVCUD23Z0002202',2023) RETURNING id`,
        [tenantBId, nissanMeta.rows[0].model_id, nissanMeta.rows[0].gen_id]
      )
    ).rows[0].id;

    srv = await startServer({ port: 0, silent: true, disableSchedulers: true });
    engTokenA = (await request(srv.app).post('/api/v1/auth/login').send({
      tenantCode: 'GBS-P22-A', roleCode: 'ENGINEER', email: 'eng-a@p22.local', password: 'PwaPhase22#2026'
    })).body.accessToken;
  });

  afterAll(async () => {
    for (const id of [tenantAId, tenantBId]) {
      await query('DELETE FROM instrument_readings WHERE tenant_id = $1', [id]).catch(() => {});
      await query('DELETE FROM physical_test_results WHERE tenant_id = $1', [id]).catch(() => {});
      await query('DELETE FROM registered_machines WHERE tenant_id = $1', [id]).catch(() => {});
      await query('DELETE FROM activity_logs WHERE tenant_id = $1', [id]).catch(() => {});
      await query('DELETE FROM audit_logs WHERE tenant_id = $1', [id]).catch(() => {});
      await query('DELETE FROM user_sessions WHERE tenant_id = $1', [id]).catch(() => {});
      await query('DELETE FROM users WHERE tenant_id = $1', [id]).catch(() => {});
      await query('DELETE FROM tenants WHERE id = $1', [id]).catch(() => {});
    }
    if (srv) {
      await srv.shutdown();
    }
  });

  test('REQ-091 & REQ-092: PWA manifest.webmanifest, Service Worker sw.js, mobile viewport & LAN CORS policy are served and verified', async () => {
    const manifestRes = await request(srv.app).get('/manifest.webmanifest');
    expect(manifestRes.status).toBe(200);
    const manifest = JSON.parse(manifestRes.text);
    expect(manifest.display).toBe('standalone');
    expect(manifest.short_name).toBe('GBS UIMDES');
    expect(manifest.icons.length).toBeGreaterThanOrEqual(2);

    const swRes = await request(srv.app).get('/sw.js');
    expect(swRes.status).toBe(200);
    expect(swRes.text).toContain('gbs-uimdes-pwa-v1');
    expect(swRes.text).not.toContain('dev-control-cache');

    const htmlRes = await request(srv.app).get('/');
    expect(htmlRes.status).toBe(200);
    expect(htmlRes.text).toContain('manifest.webmanifest');
    expect(htmlRes.text).toContain('viewport-fit=cover');

    // LAN tablet/phone origin allowed in non-production while unauthorized third-party origin is strictly blocked (403)
    const lanRes = await request(srv.app)
      .get('/api/v1/health')
      .set('Origin', 'http://192.168.1.45:5173');
    expect(lanRes.status).toBe(200);

    const evilRes = await request(srv.app)
      .get('/api/v1/health')
      .set('Origin', 'https://untrusted-external-attacker.example');
    expect(evilRes.status).toBe(403);
  });

  test('REQ-091: Offline PWA batch sync persists queued physical tests & instrument readings cleanly while enforcing tenant isolation per item', async () => {
    const protoRes = await request(srv.app)
      .get('/api/v1/engineering/physical-tests/protocols')
      .set('Authorization', `Bearer ${engTokenA}`);
    const boostProto = protoRes.body.protocols.find((p) => p.test_code === 'PT-TURBO-BOOST');
    expect(boostProto).toBeTruthy();

    const syncRes = await request(srv.app)
      .post('/api/v1/engineering/offline-sync')
      .set('Authorization', `Bearer ${engTokenA}`)
      .send({
        deviceLabel: 'Workshop Android Tablet #2',
        queuedItems: [
          {
            localId: 'OFF-PT-1',
            itemType: 'PHYSICAL_TEST',
            capturedAt: '2026-12-21T19:00:00.000Z',
            payload: {
              machineId: machineAId,
              protocolId: boostProto.id,
              measuredValue: 1.85,
              technicianNotes: 'Captured offline in remote mine pit'
            }
          },
          {
            localId: 'OFF-IR-1',
            itemType: 'INSTRUMENT_READING',
            capturedAt: '2026-12-21T19:02:00.000Z',
            payload: {
              machineId: machineAId,
              instrumentType: 'MULTIMETER',
              parameterName: 'VGT Solenoid Voltage',
              measuredValue: 12.6,
              unit: 'V',
              specMin: 12.0,
              specMax: 14.5
            }
          },
          {
            localId: 'OFF-CROSS-TENANT-BLOCK',
            itemType: 'INSTRUMENT_READING',
            payload: {
              machineId: machineBId,
              instrumentType: 'MULTIMETER',
              parameterName: 'Unauthorized Foreign Machine',
              measuredValue: 12.0,
              unit: 'V'
            }
          }
        ]
      });

    expect(syncRes.status).toBe(200);
    expect(syncRes.body.syncedCount).toBe(2);
    expect(syncRes.body.failedCount).toBe(1);
    expect(syncRes.body.results.find((r) => r.localId === 'OFF-PT-1').status).toBe('SYNCED');
    expect(syncRes.body.results.find((r) => r.localId === 'OFF-IR-1').status).toBe('SYNCED');
    expect(syncRes.body.results.find((r) => r.localId === 'OFF-CROSS-TENANT-BLOCK').status).toBe('FAILED');
  });
});
