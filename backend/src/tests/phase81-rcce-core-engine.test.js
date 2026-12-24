'use strict';

process.env.NODE_ENV = 'test';

const crypto = require('crypto');
const request = require('supertest');
const { createApp } = require('../app');
const { query, closePool } = require('../config/database');
const { signAccessToken } = require('../security/token.service');
const { migrateUp, seedReferenceCatalogs } = require('../../../scripts/run-migrations');

describe('Phase 81 (GBS-RCCE Phase 1) — Central System Response Catalogue, Envelope, Rules Engine, Idempotency & Event Bus', () => {
  const app = createApp();
  let tenantAId;
  let tenantBId;
  let adminAToken;
  let ownerAToken;

  beforeAll(async () => {
    await migrateUp({ silent: true });
    await seedReferenceCatalogs({ silent: true });

    const rA = crypto.randomBytes(3).toString('hex').toUpperCase();
    const rB = crypto.randomBytes(3).toString('hex').toUpperCase();
    const tA = await query(
      `INSERT INTO tenants (tenant_uid, tenant_code, institution_uid, subscription_uid, name, status, is_demo_sandbox)
       VALUES ($1,$2,$3,$4,'Phase81 RCCE Org A','ACTIVE_PAID',FALSE) RETURNING id`,
      [`TEN-P81A-${rA}`, `P81A-${rA}`, `INS-P81A-${rA}`, `SUB-P81A-${rA}`]
    );
    const tB = await query(
      `INSERT INTO tenants (tenant_uid, tenant_code, institution_uid, subscription_uid, name, status, is_demo_sandbox)
       VALUES ($1,$2,$3,$4,'Phase81 RCCE Org B','ACTIVE_PAID',FALSE) RETURNING id`,
      [`TEN-P81B-${rB}`, `P81B-${rB}`, `INS-P81B-${rB}`, `SUB-P81B-${rB}`]
    );
    tenantAId = tA.rows[0].id;
    tenantBId = tB.rows[0].id;

    const uAdminA = await query(
      `INSERT INTO users (tenant_id, email, full_name, password_hash, role_code, approval_status, account_status)
       VALUES ($1, $2, 'P81 Admin A', 'hash', 'TENANT_ADMIN', 'APPROVED', 'ACTIVE') RETURNING id`,
      [tenantAId, `p81-adm-a-${rA.toLowerCase()}@test.local`]
    );
    const uOwnerA = await query(
      `INSERT INTO users (tenant_id, email, full_name, password_hash, role_code, approval_status, account_status)
       VALUES ($1, $2, 'P81 Owner A', 'hash', 'VEHICLE_OWNER', 'APPROVED', 'ACTIVE') RETURNING id`,
      [tenantAId, `p81-own-a-${rA.toLowerCase()}@test.local`]
    );

    adminAToken = signAccessToken({ userId: uAdminA.rows[0].id, tenantId: tenantAId, roleCode: 'TENANT_ADMIN', competenceTier: 4 });
    ownerAToken = signAccessToken({ userId: uOwnerA.rows[0].id, tenantId: tenantAId, roleCode: 'VEHICLE_OWNER', competenceTier: 0 });
  });

  afterAll(async () => {
    for (const tid of [tenantAId, tenantBId]) {
      if (!tid) continue;
      await query('DELETE FROM rcce_domain_events WHERE tenant_id = $1', [tid]).catch(() => {});
      await query('DELETE FROM rcce_idempotency_records WHERE tenant_id = $1', [tid]).catch(() => {});
      await query('DELETE FROM users WHERE tenant_id = $1', [tid]).catch(() => {});
      await query('DELETE FROM tenants WHERE id = $1', [tid]).catch(() => {});
    }
    await closePool();
  });

  test('1. Standardized RCCE Envelope & Predefined Response Catalogue operate across success, 404, and validation errors', async () => {
    const statusRes = await request(app).get('/api/v1/rcce/status');
    expect(statusRes.status).toBe(200);
    expect(statusRes.body.success).toBe(true);
    expect(statusRes.body.code).toBe('OPERATION_SUCCESS');
    expect(statusRes.body.requestId).toMatch(/^RCCE-/);
    expect(statusRes.body.timestamp).toBeTruthy();
    expect(statusRes.headers['x-request-id']).toBe(statusRes.body.requestId);
    expect(statusRes.body.data.architectureType).toBe('DETERMINISTIC_NON_AI_ENTERPRISE_CONTROL');

    const catRes = await request(app)
      .get('/api/v1/rcce/catalogue')
      .set('Authorization', `Bearer ${adminAToken}`);
    expect(catRes.status).toBe(200);
    expect(catRes.body.data.totalCodes).toBeGreaterThanOrEqual(20);

    // 404 handler also adheres to RCCE envelope
    const notFound = await request(app).get('/api/v1/nonexistent-rcce-route');
    expect(notFound.status).toBe(404);
    expect(notFound.body.success).toBe(false);
    expect(notFound.body.requestId).toMatch(/^RCCE-/);
    expect(Array.isArray(notFound.body.errors)).toBe(true);
  });

  test('2. Central Business Rules Engine evaluates missing info, cross-tenant ownership, approval state, numeric bounds & emits domain events', async () => {
    // Missing required field -> 400 MISSING_INFORMATION
    const missing = await request(app)
      .post('/api/v1/rcce/rules/evaluate')
      .set('Authorization', `Bearer ${adminAToken}`)
      .send({ requiredFields: ['amountUsd', 'reference'], payload: { amountUsd: 100 } });
    expect(missing.status).toBe(400);
    expect(missing.body.code).toBe('MISSING_INFORMATION');

    // Cross-tenant record ownership check -> 403 UNAUTHORIZED_ACTION
    const crossTenant = await request(app)
      .post('/api/v1/rcce/rules/evaluate')
      .set('Authorization', `Bearer ${ownerAToken}`)
      .send({ targetRecord: { tenant_id: tenantBId } });
    expect(crossTenant.status).toBe(403);
    expect(crossTenant.body.code).toBe('UNAUTHORIZED_ACTION');

    // Valid evaluation -> 200 OPERATION_SUCCESS + persisted in rcce_domain_events
    const okEval = await request(app)
      .post('/api/v1/rcce/rules/evaluate')
      .set('Authorization', `Bearer ${adminAToken}`)
      .send({
        requiredFields: ['amountUsd'],
        payload: { amountUsd: 250 },
        allowedRoles: ['TENANT_ADMIN'],
        numericChecks: [{ field: 'amountUsd', min: 1, max: 10000 }]
      });
    expect(okEval.status).toBe(200);
    expect(okEval.body.code).toBe('OPERATION_SUCCESS');

    const evtRes = await request(app)
      .get('/api/v1/rcce/events')
      .set('Authorization', `Bearer ${adminAToken}`);
    expect(evtRes.status).toBe(200);
    expect(evtRes.body.data.events.length).toBeGreaterThanOrEqual(2);
  });

  test('3. Global Duplicate-Submission Protection replays identical Idempotency-Key and rejects payload tampering (409)', async () => {
    const idempKey = `P81-IDEMP-${crypto.randomBytes(6).toString('hex')}`;
    const body1 = { requiredFields: ['reference'], payload: { reference: 'TX-100' } };

    const first = await request(app)
      .post('/api/v1/rcce/rules/evaluate')
      .set('Authorization', `Bearer ${adminAToken}`)
      .set('Idempotency-Key', idempKey)
      .send(body1);
    expect(first.status).toBe(200);
    expect(first.body.idempotentReplay).toBeUndefined();

    // Exact retry with same key & same payload -> cached replay (no duplicate event)
    const replay = await request(app)
      .post('/api/v1/rcce/rules/evaluate')
      .set('Authorization', `Bearer ${adminAToken}`)
      .set('Idempotency-Key', idempKey)
      .send(body1);
    expect(replay.status).toBe(200);
    expect(replay.body.idempotentReplay).toBe(true);
    expect(replay.headers['x-gbs-idempotent-replay']).toBe('true');

    // Same key with DIFFERENT payload -> 409 DUPLICATE_SUBMISSION
    const tampered = await request(app)
      .post('/api/v1/rcce/rules/evaluate')
      .set('Authorization', `Bearer ${adminAToken}`)
      .set('Idempotency-Key', idempKey)
      .send({ requiredFields: ['reference'], payload: { reference: 'TX-999' } });
    expect(tampered.status).toBe(409);
    expect(tampered.body.code).toBe('DUPLICATE_SUBMISSION');
  });
});
