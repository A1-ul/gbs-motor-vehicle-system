'use strict';

process.env.NODE_ENV = 'test';

const crypto = require('crypto');
const request = require('supertest');
const { createApp } = require('../app');
const { query, closePool } = require('../config/database');
const { signAccessToken } = require('../security/token.service');
const { migrateUp, seedReferenceCatalogs } = require('../../../scripts/run-migrations');

describe('Phase 74 — GBS Universal AI Voice Assistant Phase 3: Migration 027, Central Rational Architecture & Tenant-Isolated Sessions', () => {
  const app = createApp();
  let tenantAId;
  let tenantBId;
  let adminAToken;
  let ownerAToken;
  let adminBToken;

  beforeAll(async () => {
    await migrateUp({ silent: true });
    await seedReferenceCatalogs({ silent: true });

    const rA = crypto.randomBytes(3).toString('hex').toUpperCase();
    const rB = crypto.randomBytes(3).toString('hex').toUpperCase();
    const tA = await query(
      `INSERT INTO tenants (tenant_uid, tenant_code, institution_uid, subscription_uid, name, status, is_demo_sandbox)
       VALUES ($1,$2,$3,$4,'Phase74 Org A','ACTIVE_PAID',FALSE) RETURNING id`,
      [`TEN-P74A-${rA}`, `P74A-${rA}`, `INS-P74A-${rA}`, `SUB-P74A-${rA}`]
    );
    const tB = await query(
      `INSERT INTO tenants (tenant_uid, tenant_code, institution_uid, subscription_uid, name, status, is_demo_sandbox)
       VALUES ($1,$2,$3,$4,'Phase74 Org B','ACTIVE_PAID',FALSE) RETURNING id`,
      [`TEN-P74B-${rB}`, `P74B-${rB}`, `INS-P74B-${rB}`, `SUB-P74B-${rB}`]
    );
    tenantAId = tA.rows[0].id;
    tenantBId = tB.rows[0].id;

    const uAdminA = await query(
      `INSERT INTO users (tenant_id, email, full_name, password_hash, role_code, approval_status, account_status)
       VALUES ($1, $2, 'P74 Admin A', 'hash', 'TENANT_ADMIN', 'APPROVED', 'ACTIVE') RETURNING id`,
      [tenantAId, `p74-adm-a-${rA.toLowerCase()}@test.local`]
    );
    const uOwnerA = await query(
      `INSERT INTO users (tenant_id, email, full_name, password_hash, role_code, approval_status, account_status)
       VALUES ($1, $2, 'P74 Owner A', 'hash', 'VEHICLE_OWNER', 'APPROVED', 'ACTIVE') RETURNING id`,
      [tenantAId, `p74-own-a-${rA.toLowerCase()}@test.local`]
    );
    const uAdminB = await query(
      `INSERT INTO users (tenant_id, email, full_name, password_hash, role_code, approval_status, account_status)
       VALUES ($1, $2, 'P74 Admin B', 'hash', 'TENANT_ADMIN', 'APPROVED', 'ACTIVE') RETURNING id`,
      [tenantBId, `p74-adm-b-${rB.toLowerCase()}@test.local`]
    );

    adminAToken = signAccessToken({ userId: uAdminA.rows[0].id, tenantId: tenantAId, roleCode: 'TENANT_ADMIN', competenceTier: 4 });
    ownerAToken = signAccessToken({ userId: uOwnerA.rows[0].id, tenantId: tenantAId, roleCode: 'VEHICLE_OWNER', competenceTier: 0 });
    adminBToken = signAccessToken({ userId: uAdminB.rows[0].id, tenantId: tenantBId, roleCode: 'TENANT_ADMIN', competenceTier: 4 });
  });

  afterAll(async () => {
    for (const tid of [tenantAId, tenantBId]) {
      if (!tid) continue;
      await query('DELETE FROM gbs_ai_voice_audit_logs WHERE tenant_id = $1', [tid]).catch(() => {});
      await query('DELETE FROM gbs_ai_voice_sessions WHERE tenant_id = $1', [tid]).catch(() => {});
      await query('DELETE FROM users WHERE tenant_id = $1', [tid]).catch(() => {});
      await query('DELETE FROM tenants WHERE id = $1', [tid]).catch(() => {});
    }
    await closePool();
  });

  test('1. /api/v1/ai-voice/architecture/status requires authentication and reports truthful Option A + Hybrid Option C status & role-filtered knowledge counts', async () => {
    const unauth = await request(app).get('/api/v1/ai-voice/architecture/status');
    expect(unauth.status).toBe(401);

    const adminRes = await request(app)
      .get('/api/v1/ai-voice/architecture/status')
      .set('Authorization', `Bearer ${adminAToken}`);
    expect(adminRes.status).toBe(200);
    expect(adminRes.body.architecture.architectureMode).toBe('OPTION_A_UNIVERSAL_CENTRAL_AI');
    expect(adminRes.body.architecture.intelligencePlacement).toBe('OPTION_C_HYBRID_INTELLIGENCE');
    expect(adminRes.body.architecture.wakeWord).toBe('Hey GBS');
    expect(adminRes.body.architecture.zeroRawAudioStorage).toBe(true);
    expect(adminRes.body.architecture.connectedSystemsSummary.totalRegistered).toBeGreaterThanOrEqual(8);
    expect(adminRes.body.architecture.connectedSystemsSummary.liveConnected).toBe(1);

    // Role-based knowledge filtering: TENANT_ADMIN sees strictly more articles than VEHICLE_OWNER
    const ownerRes = await request(app)
      .get('/api/v1/ai-voice/architecture/status')
      .set('Authorization', `Bearer ${ownerAToken}`);
    expect(ownerRes.status).toBe(200);
    expect(adminRes.body.architecture.accessibleKnowledgeArticlesCount).toBeGreaterThan(
      ownerRes.body.architecture.accessibleKnowledgeArticlesCount
    );
  });

  test('2. Voice sessions & preferences enforce strict per-user and cross-tenant isolation', async () => {
    const initRes = await request(app)
      .post('/api/v1/ai-voice/sessions')
      .set('Authorization', `Bearer ${adminAToken}`)
      .send({ activeRoute: '/dashboard/admin', languageCode: 'en-GH', voicePreferences: { volume: 0.9, rate: 1.05, wakeWordEnabled: true } });
    expect(initRes.status).toBe(200);
    expect(initRes.body.session.session_uid).toMatch(/^AIV-/);
    expect(initRes.body.session.language_code).toBe('en-GH');
    const sessionUid = initRes.body.session.session_uid;

    // Owner in same tenant CANNOT hijack Admin's session (404)
    const sameTenantOtherUser = await request(app)
      .patch(`/api/v1/ai-voice/sessions/${sessionUid}/preferences`)
      .set('Authorization', `Bearer ${ownerAToken}`)
      .send({ languageCode: 'fr-FR' });
    expect(sameTenantOtherUser.status).toBe(404);

    // Admin in Tenant B CANNOT touch Tenant A's session (404)
    const crossTenant = await request(app)
      .patch(`/api/v1/ai-voice/sessions/${sessionUid}/preferences`)
      .set('Authorization', `Bearer ${adminBToken}`)
      .send({ languageCode: 'fr-FR' });
    expect(crossTenant.status).toBe(404);

    // Original owner CAN update preferences cleanly
    const ownUpdate = await request(app)
      .patch(`/api/v1/ai-voice/sessions/${sessionUid}/preferences`)
      .set('Authorization', `Bearer ${adminAToken}`)
      .send({ languageCode: 'tw-GH', voicePreferences: { volume: 0.85, rate: 1.0, wakeWordEnabled: true } });
    expect(ownUpdate.status).toBe(200);
    expect(ownUpdate.body.session.language_code).toBe('tw-GH');
  });
});
