'use strict';

process.env.NODE_ENV = 'test';

const crypto = require('crypto');
const request = require('supertest');
const { startServer } = require('../startup');
const { query } = require('../config/database');
const { migrateUp, seedReferenceCatalogs } = require('../../../scripts/run-migrations');
const { hashPassword } = require('../security/password.service');

describe('Phase 19 — Blueprint Expansion II: AI Visual & Audio Diagnostics + Persistent Cloud Media Storage + Ordered Unrestricted Bypass (REQ-087, REQ-088, REQ-055)', () => {
  let srv;
  let tenantAId;
  let tenantBId;
  let engTokenA;
  let engTokenB;
  let machineAId;

  beforeAll(async () => {
    await migrateUp({ silent: true });
    await seedReferenceCatalogs({ silent: true });

    for (const code of ['GBS-P19-A', 'GBS-P19-B']) {
      await query('DELETE FROM ai_media_diagnostics WHERE tenant_id IN (SELECT id FROM tenants WHERE tenant_code = $1)', [code]);
      await query('DELETE FROM media_assets WHERE tenant_id IN (SELECT id FROM tenants WHERE tenant_code = $1)', [code]);
      await query('DELETE FROM digital_twins WHERE tenant_id IN (SELECT id FROM tenants WHERE tenant_code = $1)', [code]);
      await query('DELETE FROM registered_machines WHERE tenant_id IN (SELECT id FROM tenants WHERE tenant_code = $1)', [code]);
      await query('DELETE FROM activity_logs WHERE tenant_id IN (SELECT id FROM tenants WHERE tenant_code = $1)', [code]);
      await query('DELETE FROM audit_logs WHERE tenant_id IN (SELECT id FROM tenants WHERE tenant_code = $1)', [code]);
      await query('DELETE FROM user_sessions WHERE tenant_id IN (SELECT id FROM tenants WHERE tenant_code = $1)', [code]);
      await query('DELETE FROM users WHERE tenant_id IN (SELECT id FROM tenants WHERE tenant_code = $1)', [code]);
      await query('DELETE FROM tenants WHERE tenant_code = $1', [code]);
    }

    const tA = await query(
      `INSERT INTO tenants (tenant_uid, tenant_code, institution_uid, subscription_uid, name, status)
       VALUES ('TEN-2026-P19A', 'GBS-P19-A', 'INS-2026-P19A', 'SUB-2026-P19A', 'Phase 19 AI Media Lab A', 'ACTIVE_PAID')
       RETURNING id`
    );
    const tB = await query(
      `INSERT INTO tenants (tenant_uid, tenant_code, institution_uid, subscription_uid, name, status)
       VALUES ('TEN-2026-P19B', 'GBS-P19-B', 'INS-2026-P19B', 'SUB-2026-P19B', 'Phase 19 Isolated Fleet B', 'ACTIVE_PAID')
       RETURNING id`
    );
    tenantAId = tA.rows[0].id;
    tenantBId = tB.rows[0].id;

    const passHash = await hashPassword('AiPhase19#2026');
    await query(
      `INSERT INTO users (tenant_id, role_code, full_name, email, password_hash, email_verified, approval_status, account_status)
       VALUES ($1, 'ENGINEER', 'AI Engineer A', 'eng-a@p19.local', $2, TRUE, 'APPROVED', 'ACTIVE')`,
      [tenantAId, passHash]
    );
    await query(
      `INSERT INTO users (tenant_id, role_code, full_name, email, password_hash, email_verified, approval_status, account_status)
       VALUES ($1, 'ENGINEER', 'AI Engineer B', 'eng-b@p19.local', $2, TRUE, 'APPROVED', 'ACTIVE')`,
      [tenantBId, passHash]
    );

    const isuzuMeta = await query(
      `SELECT mm.id AS model_id, mg.id AS gen_id
       FROM machine_models mm
       JOIN machine_generations mg ON mg.model_id = mm.id
       WHERE mm.model_code = 'ISUZU-NPR-4HK1' LIMIT 1`
    );
    const mRes = await query(
      `INSERT INTO registered_machines (tenant_id, model_id, generation_id, vin_or_serial, production_year)
       VALUES ($1, $2, $3, 'JALC4W165P7001919', 2023)
       RETURNING id`,
      [tenantAId, isuzuMeta.rows[0].model_id, isuzuMeta.rows[0].gen_id]
    );
    machineAId = mRes.rows[0].id;

    srv = await startServer({ port: 0, silent: true, disableSchedulers: true });

    engTokenA = (await request(srv.app).post('/api/v1/auth/login').send({
      tenantCode: 'GBS-P19-A', roleCode: 'ENGINEER', email: 'eng-a@p19.local', password: 'AiPhase19#2026'
    })).body.accessToken;

    engTokenB = (await request(srv.app).post('/api/v1/auth/login').send({
      tenantCode: 'GBS-P19-B', roleCode: 'ENGINEER', email: 'eng-b@p19.local', password: 'AiPhase19#2026'
    })).body.accessToken;
  });

  afterAll(async () => {
    for (const id of [tenantAId, tenantBId]) {
      await query('DELETE FROM ai_media_diagnostics WHERE tenant_id = $1', [id]).catch(() => {});
      await query('DELETE FROM media_assets WHERE tenant_id = $1', [id]).catch(() => {});
      await query('DELETE FROM digital_twins WHERE tenant_id = $1', [id]).catch(() => {});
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

  test('REQ-088: Persistent Media Storage persists binary payload in PostgreSQL with exact SHA-256 checksum and enforces cross-tenant 404 isolation', async () => {
    // 1x1 PNG binary payload
    const pngBytes = Buffer.from(
      '89504e470d0a1a0a0000000d49484452000000010000000108060000001f15c4890000000a49444154789c63000100000500010d0a2db40000000049454e44ae426082',
      'hex'
    );
    const expectedSha = crypto.createHash('sha256').update(pngBytes).digest('hex');

    const uploadRes = await request(srv.app)
      .post('/api/v1/media/upload')
      .set('Authorization', `Bearer ${engTokenA}`)
      .field('machineId', machineAId)
      .field('caption', 'Exhaust soot inspection photo')
      .attach('file', pngBytes, { filename: 'exhaust-soot.png', contentType: 'image/png' });

    expect(uploadRes.status).toBe(201);
    expect(uploadRes.body.asset.storage_backend).toBe('POSTGRESQL_PERSISTENT_BLOB');
    expect(uploadRes.body.asset.sha256_checksum).toBe(expectedSha);
    expect(uploadRes.body.asset.media_kind).toBe('PHOTO');

    const mediaId = uploadRes.body.asset.id;

    // Owning tenant downloads exact binary bytes with verified SHA-256 header
    const dlA = await request(srv.app)
      .get(`/api/v1/media/${mediaId}/download`)
      .set('Authorization', `Bearer ${engTokenA}`)
      .buffer(true)
      .parse((res, cb) => {
        const chunks = [];
        res.on('data', (c) => chunks.push(c));
        res.on('end', () => cb(null, Buffer.concat(chunks)));
      });
    expect(dlA.status).toBe(200);
    expect(dlA.headers['x-content-sha256']).toBe(expectedSha);
    expect(Buffer.compare(dlA.body, pngBytes)).toBe(0);

    // Cross-tenant isolation: Tenant B receives 404
    const dlB = await request(srv.app)
      .get(`/api/v1/media/${mediaId}/download`)
      .set('Authorization', `Bearer ${engTokenB}`);
    expect(dlB.status).toBe(404);
  });

  test('REQ-087 & REQ-055: AI Visual & Audio Diagnostics analyze photo & audio, suggest OEM physical tests, support follow-up verification & ordered unrestricted bypass plans', async () => {
    const fakeWav = Buffer.from('RIFF$\x00\x00\x00WAVEfmt \x10\x00\x00\x00\x01\x00\x01\x00D\xac\x00\x00\x88X\x01\x00\x02\x00\x10\x00data\x00\x00\x00\x00', 'binary');

    const analyzeRes = await request(srv.app)
      .post('/api/v1/ai-diagnostics/analyze')
      .set('Authorization', `Bearer ${engTokenA}`)
      .field('machineId', machineAId)
      .field('analysisType', 'ACOUSTIC_AUDIO')
      .field('symptomNotes', 'Metallic diesel rod knock and fuel rail clatter at idle')
      .attach('file', fakeWav, { filename: 'engine-knock-idle.wav', contentType: 'audio/wav' });

    expect(analyzeRes.status).toBe(201);
    expect(analyzeRes.body.analysis.analysis_type).toBe('ACOUSTIC_AUDIO');
    expect(analyzeRes.body.analysis.findings.length).toBeGreaterThanOrEqual(1);
    expect(analyzeRes.body.analysis.suggested_physical_tests.some((t) => t.testCode === 'PT-COMP-DIESEL')).toBe(true);
    expect(analyzeRes.body.analysis.bypass_and_recovery_options.length).toBeGreaterThanOrEqual(3);
    expect(analyzeRes.body.mediaAsset.storage_backend).toBe('POSTGRESQL_PERSISTENT_BLOB');

    const analysisId = analyzeRes.body.analysis.id;

    // Cross-tenant detail access MUST be 404
    const crossDetail = await request(srv.app)
      .get(`/api/v1/ai-diagnostics/${analysisId}`)
      .set('Authorization', `Bearer ${engTokenB}`);
    expect(crossDetail.status).toBe(404);

    // Follow-up physical verification sign-off
    const verifyRes = await request(srv.app)
      .patch(`/api/v1/ai-diagnostics/${analysisId}/verify`)
      .set('Authorization', `Bearer ${engTokenA}`)
      .send({
        verificationStatus: 'VERIFIED_CONFIRMED',
        followUpNotes: 'Diesel compression test confirmed cylinder #3 low at 17.5 bar.'
      });
    expect(verifyRes.status).toBe(200);
    expect(verifyRes.body.analysis.follow_up_verification_status).toBe('VERIFIED_CONFIRMED');

    // Ordered unrestricted recovery & bypass plan (REQ-055)
    const bypassRes = await request(srv.app)
      .post('/api/v1/ai-diagnostics/unrestricted-bypass-plan')
      .set('Authorization', `Bearer ${engTokenA}`)
      .send({
        machineId: machineAId,
        subsystem: 'Fuel Injection & Rail Pressure',
        issueSummary: 'Emergency field recovery for stuck rail pressure relief valve'
      });
    expect(bypassRes.status).toBe(200);
    expect(bypassRes.body.plan.policy).toBe('UNRESTRICTED_WITH_ORDERED_SAFETY_ADVISORIES');
    expect(bypassRes.body.plan.orderedSteps).toHaveLength(4);
  });
});
