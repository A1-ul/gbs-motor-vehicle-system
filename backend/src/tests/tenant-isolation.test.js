'use strict';

process.env.NODE_ENV = 'test';

const request = require('supertest');
const { startServer } = require('../startup');
const { query } = require('../config/database');
const { migrateUp, seedReferenceCatalogs } = require('../../../scripts/run-migrations');
const { hashPassword } = require('../security/password.service');

describe('Phase 3 — Strict 6-Layer Multi-Tenant Security Isolation (Tenant A vs Tenant B)', () => {
  let srv;
  let tenantAId;
  let tenantBId;
  let adminAToken;
  let userBId;

  beforeAll(async () => {
    await migrateUp({ silent: true });
    await seedReferenceCatalogs({ silent: true });

    for (const code of ['GBS-ISO-A', 'GBS-ISO-B']) {
      await query(`DELETE FROM audit_logs WHERE tenant_id IN (SELECT id FROM tenants WHERE tenant_code = $1)`, [code]);
      await query(`DELETE FROM security_events WHERE tenant_id IN (SELECT id FROM tenants WHERE tenant_code = $1)`, [code]);
      await query(`DELETE FROM notifications WHERE tenant_id IN (SELECT id FROM tenants WHERE tenant_code = $1)`, [code]);
      await query(`DELETE FROM user_sessions WHERE tenant_id IN (SELECT id FROM tenants WHERE tenant_code = $1)`, [code]);
      await query(`DELETE FROM users WHERE tenant_id IN (SELECT id FROM tenants WHERE tenant_code = $1)`, [code]);
      await query(`DELETE FROM tenants WHERE tenant_code = $1`, [code]);
    }

    const aTenant = await query(
      `INSERT INTO tenants (tenant_uid, tenant_code, institution_uid, subscription_uid, name, status)
       VALUES ('TEN-2026-ISOA', 'GBS-ISO-A', 'INS-2026-ISOA', 'SUB-2026-ISOA', 'Tenant A Motors', 'ACTIVE_PAID')
       RETURNING id`
    );
    const bTenant = await query(
      `INSERT INTO tenants (tenant_uid, tenant_code, institution_uid, subscription_uid, name, status)
       VALUES ('TEN-2026-ISOB', 'GBS-ISO-B', 'INS-2026-ISOB', 'SUB-2026-ISOB', 'Tenant B Heavy Fleet', 'ACTIVE_PAID')
       RETURNING id`
    );
    tenantAId = aTenant.rows[0].id;
    tenantBId = bTenant.rows[0].id;

    const passHash = await hashPassword('TenantPass123');
    await query(
      `INSERT INTO users (tenant_id, role_code, full_name, email, password_hash, email_verified, approval_status, account_status)
       VALUES ($1, 'TENANT_ADMIN', 'Admin A', 'admin-a@iso.local', $2, TRUE, 'APPROVED', 'ACTIVE')`,
      [tenantAId, passHash]
    );
    const bUser = await query(
      `INSERT INTO users (tenant_id, role_code, full_name, email, password_hash, email_verified, approval_status, account_status)
       VALUES ($1, 'ENGINEER', 'Engineer B Secret', 'eng-b@iso.local', $2, TRUE, 'APPROVED', 'ACTIVE')
       RETURNING id`,
      [tenantBId, passHash]
    );
    userBId = bUser.rows[0].id;

    srv = await startServer({ port: 0, silent: true });

    const loginA = await request(srv.app).post('/api/v1/auth/login').send({
      tenantCode: 'GBS-ISO-A',
      roleCode: 'TENANT_ADMIN',
      email: 'admin-a@iso.local',
      password: 'TenantPass123'
    });
    adminAToken = loginA.body.accessToken;
  });

  afterAll(async () => {
    for (const id of [tenantAId, tenantBId]) {
      await query('DELETE FROM audit_logs WHERE tenant_id = $1', [id]);
      await query('DELETE FROM security_events WHERE tenant_id = $1', [id]);
      await query('DELETE FROM notifications WHERE tenant_id = $1', [id]);
      await query('DELETE FROM user_sessions WHERE tenant_id = $1', [id]);
      await query('DELETE FROM users WHERE tenant_id = $1', [id]);
      await query('DELETE FROM tenants WHERE id = $1', [id]);
    }
    if (srv) {
      await srv.shutdown();
    }
  });

  test('Tenant A Admin NEVER sees Tenant B users in user list or role counts', async () => {
    const listRes = await request(srv.app)
      .get('/api/v1/users')
      .set('Authorization', `Bearer ${adminAToken}`);
    expect(listRes.status).toBe(200);
    expect(listRes.body.users.every((u) => u.tenant_id === tenantAId)).toBe(true);
    expect(listRes.body.users.find((u) => u.id === userBId)).toBeUndefined();
  });

  test('Spoofing X-Tenant-Id header to Tenant B is immediately blocked with 403 TENANT_ISOLATION_VIOLATION', async () => {
    const spoofRes = await request(srv.app)
      .get('/api/v1/users')
      .set('Authorization', `Bearer ${adminAToken}`)
      .set('X-Tenant-Id', tenantBId);
    expect(spoofRes.status).toBe(403);
    expect(spoofRes.body.error.code).toBe('TENANT_ISOLATION_VIOLATION');
  });

  test('Tenant A Admin cannot inspect, modify, or delete Tenant B user by direct UUID', async () => {
    const getB = await request(srv.app)
      .get(`/api/v1/users/${userBId}`)
      .set('Authorization', `Bearer ${adminAToken}`);
    expect(getB.status).toBe(404);

    const modB = await request(srv.app)
      .patch(`/api/v1/users/${userBId}/status`)
      .set('Authorization', `Bearer ${adminAToken}`)
      .send({ accountStatus: 'DISABLED' });
    expect(modB.status).toBe(404);

    const delB = await request(srv.app)
      .delete(`/api/v1/users/${userBId}`)
      .set('Authorization', `Bearer ${adminAToken}`);
    expect(delB.status).toBe(404);

    // Confirm Tenant B user remains completely untouched in PostgreSQL
    const checkB = await query('SELECT account_status FROM users WHERE id = $1', [userBId]);
    expect(checkB.rows[0].account_status).toBe('ACTIVE');
  });
});
