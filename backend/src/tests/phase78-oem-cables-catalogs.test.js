'use strict';

process.env.NODE_ENV = 'test';

const fs = require('fs');
const path = require('path');
const request = require('supertest');
const { createApp } = require('../app');
const { query, closePool } = require('../config/database');
const { signAccessToken } = require('../security/token.service');
const { migrateUp, seedReferenceCatalogs } = require('../../../scripts/run-migrations');

const EXPECTED_OEM_CABLE_IMAGES = [
  'cable-obd2-connector.png',
  'cable-j1939-heavy.png',
  'cable-cat-14pin.png',
  'cable-mercedes-doip.png',
  'cable-komatsu-12pin.png',
  'cable-jcb-service.png',
  'cable-volvo-8pin.png',
  'cable-isuzu-man-hd.png'
];

describe('Phase 78 — Expanded Verified OEM Diagnostic Cable/Socket Images, Pinouts & Brand-Specific Component Catalogs', () => {
  const app = createApp();
  const repoRoot = path.resolve(__dirname, '../../..');
  let tenantId;
  let engToken;

  beforeAll(async () => {
    await migrateUp({ silent: true });
    await seedReferenceCatalogs({ silent: true });

    const r = Math.random().toString(16).slice(2, 8).toUpperCase();
    const t = await query(
      `INSERT INTO tenants (tenant_uid, tenant_code, institution_uid, subscription_uid, name, status, is_demo_sandbox)
       VALUES ($1,$2,$3,$4,'Phase78 OEM Catalog Org','ACTIVE_PAID',FALSE) RETURNING id`,
      [`TEN-P78-${r}`, `P78-${r}`, `INS-P78-${r}`, `SUB-P78-${r}`]
    );
    tenantId = t.rows[0].id;
    const u = await query(
      `INSERT INTO users (tenant_id, email, full_name, password_hash, role_code, approval_status, account_status)
       VALUES ($1, $2, 'P78 Engineer', 'hash', 'ENGINEER', 'APPROVED', 'ACTIVE') RETURNING id`,
      [tenantId, `p78-eng-${r.toLowerCase()}@test.local`]
    );
    engToken = signAccessToken({ userId: u.rows[0].id, tenantId, roleCode: 'ENGINEER', competenceTier: 3 });
  });

  afterAll(async () => {
    if (tenantId) {
      await query('DELETE FROM users WHERE tenant_id = $1', [tenantId]).catch(() => {});
      await query('DELETE FROM tenants WHERE id = $1', [tenantId]).catch(() => {});
    }
    await closePool();
  });

  test('1. All 8 OEM cable/socket PNG assets exist in frontend/dist/assets/images and serve HTTP 200', async () => {
    const distImgDir = path.join(repoRoot, 'frontend/dist/assets/images');
    const pngSig = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
    for (const file of EXPECTED_OEM_CABLE_IMAGES) {
      const fp = path.join(distImgDir, file);
      expect(fs.existsSync(fp)).toBe(true);
      const buf = fs.readFileSync(fp);
      expect(buf.length).toBeGreaterThan(100 * 1024);
      expect(buf.subarray(0, 8).equals(pngSig)).toBe(true);

      const res = await request(app).get(`/assets/images/${file}`);
      expect(res.status).toBe(200);
      expect(res.headers['content-type']).toMatch(/image\/png/);
    }
  });

  test('2. Verified OEM cables, pinouts, port locations, and component catalogs cover Toyota, Mercedes-Benz, Caterpillar, Komatsu, JCB, Volvo CE, Isuzu & MAN', async () => {
    const cablesRes = await request(app)
      .get('/api/v1/devices/cables')
      .set('Authorization', `Bearer ${engToken}`);
    expect(cablesRes.status).toBe(200);
    expect(cablesRes.body.cables.length).toBeGreaterThanOrEqual(9);

    for (const code of [
      'GBS-CBL-OBD2-16P',
      'GBS-CBL-CAT-14P',
      'GBS-CBL-MB-DOIP16',
      'GBS-CBL-KOMATSU-12P',
      'GBS-CBL-JCB-8P9P',
      'GBS-CBL-VOLVO-8P',
      'GBS-CBL-ISUZU-MAN-HD'
    ]) {
      const cable = cablesRes.body.cables.find((c) => c.cable_code === code);
      expect(cable).toBeTruthy();
      expect(Array.isArray(cable.pinout_map)).toBe(true);
      expect(cable.pinout_map.length).toBeGreaterThanOrEqual(5);
    }

    // Verify all 8 target generations have documented port locations & components
    const targetGens = [
      'GEN-2023-XW60',
      'GEN-MB-ACTROS-MP5',
      'GEN-CAT336-NEXTGEN',
      'GEN-KOMATSU-PC210',
      'GEN-JCB-245XR',
      'GEN-VOLVO-A40G',
      'GEN-ISUZU-4HK1',
      'GEN-MAN-TGX-D26'
    ];
    for (const genCode of targetGens) {
      const genRow = await query('SELECT id FROM machine_generations WHERE generation_code = $1', [genCode]);
      expect(genRow.rows.length).toBe(1);
      const genId = genRow.rows[0].id;

      const matchRes = await request(app)
        .get(`/api/v1/devices/cables/match?generationId=${genId}`)
        .set('Authorization', `Bearer ${engToken}`);
      expect(matchRes.status).toBe(200);
      expect(matchRes.body.portLocationDocumented).toBe(true);
      expect(matchRes.body.portLocations.length).toBeGreaterThanOrEqual(1);
      expect(matchRes.body.compatibleCables.length).toBeGreaterThanOrEqual(1);

      const cmpRes = await query('SELECT COUNT(*)::int AS cnt FROM components WHERE generation_id = $1', [genId]);
      expect(cmpRes.rows[0].cnt).toBeGreaterThanOrEqual(1);
    }
  });
});
