'use strict';

process.env.NODE_ENV = 'test';

const crypto = require('crypto');
const request = require('supertest');
const { createApp } = require('../app');
const { query, closePool } = require('../config/database');
const { signAccessToken } = require('../security/token.service');
const { migrateUp, seedReferenceCatalogs } = require('../../../scripts/run-migrations');

describe('Phase 76 — GBS Universal AI Voice Assistant Phase 5: Central AI API Gateway & Live UIMDES Operational Connector', () => {
  const app = createApp();
  let tenantAId;
  let tenantBId;
  let adminAToken;
  let ownerAToken;
  let machineAVin;
  let machineBVin;

  beforeAll(async () => {
    await migrateUp({ silent: true });
    await seedReferenceCatalogs({ silent: true });

    const rA = crypto.randomBytes(3).toString('hex').toUpperCase();
    const rB = crypto.randomBytes(3).toString('hex').toUpperCase();
    const tA = await query(
      `INSERT INTO tenants (tenant_uid, tenant_code, institution_uid, subscription_uid, name, status, is_demo_sandbox)
       VALUES ($1,$2,$3,$4,'Phase76 Gateway Org A','ACTIVE_PAID',FALSE) RETURNING id`,
      [`TEN-P76A-${rA}`, `P76A-${rA}`, `INS-P76A-${rA}`, `SUB-P76A-${rA}`]
    );
    const tB = await query(
      `INSERT INTO tenants (tenant_uid, tenant_code, institution_uid, subscription_uid, name, status, is_demo_sandbox)
       VALUES ($1,$2,$3,$4,'Phase76 Gateway Org B','ACTIVE_PAID',FALSE) RETURNING id`,
      [`TEN-P76B-${rB}`, `P76B-${rB}`, `INS-P76B-${rB}`, `SUB-P76B-${rB}`]
    );
    tenantAId = tA.rows[0].id;
    tenantBId = tB.rows[0].id;

    const uAdminA = await query(
      `INSERT INTO users (tenant_id, email, full_name, password_hash, role_code, approval_status, account_status)
       VALUES ($1, $2, 'P76 Admin A', 'hash', 'TENANT_ADMIN', 'APPROVED', 'ACTIVE') RETURNING id`,
      [tenantAId, `p76-adm-a-${rA.toLowerCase()}@test.local`]
    );
    const uOwnerA = await query(
      `INSERT INTO users (tenant_id, email, full_name, password_hash, role_code, approval_status, account_status)
       VALUES ($1, $2, 'P76 Owner A', 'hash', 'VEHICLE_OWNER', 'APPROVED', 'ACTIVE') RETURNING id`,
      [tenantAId, `p76-own-a-${rA.toLowerCase()}@test.local`]
    );
    await query(
      `INSERT INTO users (tenant_id, email, full_name, password_hash, role_code, approval_status, account_status)
       VALUES ($1, $2, 'P76 Pending Tech', 'hash', 'MECHANIC', 'PENDING_REVIEW', 'INACTIVE')`,
      [tenantAId, `p76-pend-${rA.toLowerCase()}@test.local`]
    );

    const genRes = await query('SELECT id, model_id FROM machine_generations LIMIT 1');
    machineAVin = `VINP76A${rA}0001`;
    machineBVin = `VINP76B${rB}0002`;
    await query(
      `INSERT INTO registered_machines (tenant_id, model_id, generation_id, vin_or_serial, production_year, diagnostic_status)
       VALUES ($1,$2,$3,$4,2024,'FAULT_ACTIVE')`,
      [tenantAId, genRes.rows[0].model_id, genRes.rows[0].id, machineAVin]
    );
    await query(
      `INSERT INTO registered_machines (tenant_id, model_id, generation_id, vin_or_serial, production_year, diagnostic_status)
       VALUES ($1,$2,$3,$4,2024,'NOT_SCANNED')`,
      [tenantBId, genRes.rows[0].model_id, genRes.rows[0].id, machineBVin]
    );

    adminAToken = signAccessToken({ userId: uAdminA.rows[0].id, tenantId: tenantAId, roleCode: 'TENANT_ADMIN', competenceTier: 4 });
    ownerAToken = signAccessToken({ userId: uOwnerA.rows[0].id, tenantId: tenantAId, roleCode: 'VEHICLE_OWNER', competenceTier: 0 });
  });

  afterAll(async () => {
    for (const tid of [tenantAId, tenantBId]) {
      if (!tid) continue;
      await query('DELETE FROM gbs_ai_voice_audit_logs WHERE tenant_id = $1', [tid]).catch(() => {});
      await query('DELETE FROM registered_machines WHERE tenant_id = $1', [tid]).catch(() => {});
      await query('DELETE FROM users WHERE tenant_id = $1', [tid]).catch(() => {});
      await query('DELETE FROM tenants WHERE id = $1', [tid]).catch(() => {});
    }
    await closePool();
  });

  test('1. Executes verified live UIMDES queries with strict tenant isolation (never leaks Tenant B vehicles) and RBAC enforcement', async () => {
    // 1. Live dashboard summary for Admin A
    const sumRes = await request(app)
      .post('/api/v1/ai-voice/gateway/execute')
      .set('Authorization', `Bearer ${adminAToken}`)
      .send({ operation: 'get_dashboard_summary' });
    expect(sumRes.status).toBe(200);
    expect(sumRes.body.status).toBe('SUCCESS');
    expect(sumRes.body.verified).toBe(true);
    expect(sumRes.body.data.fleetCount).toBe(1);
    expect(sumRes.body.data.pendingStaffApprovals).toBe(1);

    // 2. Search fleet: finds Tenant A's vehicle, returns 0 for Tenant B's VIN (even with spoofed X-Tenant-Id!)
    const findA = await request(app)
      .post('/api/v1/ai-voice/gateway/execute')
      .set('Authorization', `Bearer ${adminAToken}`)
      .send({ operation: 'search_fleet_and_faults', params: { query: machineAVin } });
    expect(findA.status).toBe(200);
    expect(findA.body.data.machines.length).toBe(1);

    // Spoofed X-Tenant-Id header MUST be blocked at middleware layer (403)
    const spoofedHeader = await request(app)
      .post('/api/v1/ai-voice/gateway/execute')
      .set('Authorization', `Bearer ${adminAToken}`)
      .set('X-Tenant-Id', tenantBId)
      .send({ operation: 'search_fleet_and_faults', params: { query: machineBVin } });
    expect(spoofedHeader.status).toBe(403);

    // Direct search for Tenant B's VIN without spoofed header returns 0 machines (SQL tenant_id isolation)
    const findB = await request(app)
      .post('/api/v1/ai-voice/gateway/execute')
      .set('Authorization', `Bearer ${adminAToken}`)
      .send({ operation: 'search_fleet_and_faults', params: { query: machineBVin } });
    expect(findB.status).toBe(200);
    expect(findB.body.data.machines.length).toBe(0);

    // 3. RBAC: Owner is blocked (403 PERMISSION_DENIED) from get_staff_summary & get_subscription_and_billing_status
    const ownerStaff = await request(app)
      .post('/api/v1/ai-voice/gateway/execute')
      .set('Authorization', `Bearer ${ownerAToken}`)
      .send({ operation: 'get_staff_summary' });
    expect(ownerStaff.status).toBe(403);
    expect(ownerStaff.body.status).toBe('PERMISSION_DENIED');

    // 4. Module navigation: Admin can open billing; Owner is denied billing
    const adminNav = await request(app)
      .post('/api/v1/ai-voice/gateway/execute')
      .set('Authorization', `Bearer ${adminAToken}`)
      .send({ operation: 'navigate_to_module', params: { target: 'billing' } });
    expect(adminNav.status).toBe(200);
    expect(adminNav.body.navigationTarget).toBe('/dashboard/admin/billing');

    const ownerNav = await request(app)
      .post('/api/v1/ai-voice/gateway/execute')
      .set('Authorization', `Bearer ${ownerAToken}`)
      .send({ operation: 'navigate_to_module', params: { target: 'billing' } });
    expect(ownerNav.status).toBe(403);
    expect(ownerNav.body.status).toBe('PERMISSION_DENIED');
  });

  test('2. Enforces explicit confirmation for Level 2/3 mutations and truthfully reports SERVICE_UNAVAILABLE for unmounted external GBS systems', async () => {
    // High-risk Level 3 action MUST require confirmation
    const highRisk = await request(app)
      .post('/api/v1/ai-voice/gateway/execute')
      .set('Authorization', `Bearer ${adminAToken}`)
      .send({ operation: 'approve_pending_staff_user', params: { userId: '00000000-0000-0000-0000-000000000000' } });
    expect(highRisk.status).toBe(200);
    expect(highRisk.body.status).toBe('REQUIRES_CONFIRMATION');
    expect(highRisk.body.verified).toBe(false);

    // External unmounted system (gbs-nsms) MUST return 503 SERVICE_UNAVAILABLE (zero fabricated data!)
    const extCall = await request(app)
      .post('/api/v1/ai-voice/gateway/execute')
      .set('Authorization', `Bearer ${adminAToken}`)
      .send({ systemId: 'gbs-nsms', operation: 'get_dashboard_summary' });
    expect(extCall.status).toBe(503);
    expect(extCall.body.status).toBe('SERVICE_UNAVAILABLE');
    expect(extCall.body.verified).toBe(false);
  });
});
