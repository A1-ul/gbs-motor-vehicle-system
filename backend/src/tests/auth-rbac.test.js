'use strict';

process.env.NODE_ENV = 'test';

const request = require('supertest');
const { startServer } = require('../startup');
const { query } = require('../config/database');
const { migrateUp, seedReferenceCatalogs } = require('../../../scripts/run-migrations');
const { hashPassword } = require('../security/password.service');

describe('Phase 3 — Compulsory Role Auth, RBAC, Admin Role Registration Counts & Audit Logs', () => {
  let srv;
  let tenantId;
  const tenantCode = 'GBS-AUTH-T01';
  let adminToken;
  let adminUserId;
  let engineerId;
  let engineerToken;
  let engineerRefreshToken;

  beforeAll(async () => {
    await migrateUp({ silent: true });
    await seedReferenceCatalogs({ silent: true });

    // Clean any leftover test tenant with same code
    await query(`DELETE FROM audit_logs WHERE tenant_id IN (SELECT id FROM tenants WHERE tenant_code = $1)`, [tenantCode]);
    await query(`DELETE FROM security_events WHERE tenant_id IN (SELECT id FROM tenants WHERE tenant_code = $1)`, [tenantCode]);
    await query(`DELETE FROM notifications WHERE tenant_id IN (SELECT id FROM tenants WHERE tenant_code = $1)`, [tenantCode]);
    await query(`DELETE FROM user_sessions WHERE tenant_id IN (SELECT id FROM tenants WHERE tenant_code = $1)`, [tenantCode]);
    await query(`DELETE FROM users WHERE tenant_id IN (SELECT id FROM tenants WHERE tenant_code = $1)`, [tenantCode]);
    await query(`DELETE FROM tenants WHERE tenant_code = $1`, [tenantCode]);

    const tRes = await query(
      `INSERT INTO tenants (tenant_uid, tenant_code, institution_uid, subscription_uid, name, status)
       VALUES ('TEN-2026-AUTH01', $1, 'INS-2026-AUTH01', 'SUB-2026-AUTH01', 'GBS Auth Verification Workshop', 'ACTIVE_TRIAL')
       RETURNING id`,
      [tenantCode]
    );
    tenantId = tRes.rows[0].id;

    const adminHash = await hashPassword('AdminPass123');
    const aRes = await query(
      `INSERT INTO users (tenant_id, role_code, full_name, email, password_hash, email_verified, approval_status, account_status)
       VALUES ($1, 'TENANT_ADMIN', 'Chief Workshop Admin', 'admin@auth-test.local', $2, TRUE, 'APPROVED', 'ACTIVE')
       RETURNING id`,
      [tenantId, adminHash]
    );
    adminUserId = aRes.rows[0].id;

    srv = await startServer({ port: 0, silent: true });
  });

  afterAll(async () => {
    await query('DELETE FROM audit_logs WHERE tenant_id = $1', [tenantId]);
    await query('DELETE FROM security_events WHERE tenant_id = $1', [tenantId]);
    await query('DELETE FROM notifications WHERE tenant_id = $1', [tenantId]);
    await query('DELETE FROM user_sessions WHERE tenant_id = $1', [tenantId]);
    await query('DELETE FROM users WHERE tenant_id = $1', [tenantId]);
    await query('DELETE FROM tenants WHERE id = $1', [tenantId]);
    if (srv) {
      await srv.shutdown();
    }
  });

  test('Blocks self-registration of hidden DEVELOPER and TENANT_ADMIN roles', async () => {
    const devRes = await request(srv.app).post('/api/v1/auth/register').send({
      tenantCode,
      roleCode: 'DEVELOPER',
      fullName: 'Rogue Dev',
      email: 'rogue-dev@auth-test.local',
      password: 'Password123'
    });
    expect(devRes.status).toBe(403);
    expect(devRes.body.error.code).toBe('ROLE_SELF_SIGNUP_FORBIDDEN');

    const admRes = await request(srv.app).post('/api/v1/auth/register').send({
      tenantCode,
      roleCode: 'TENANT_ADMIN',
      fullName: 'Rogue Admin',
      email: 'rogue-admin@auth-test.local',
      password: 'Password123'
    });
    expect(admRes.status).toBe(403);
  });

  test('Compulsory role signup creates PENDING_REVIEW account, notifies Admin, and blocks login until approved', async () => {
    const reg = await request(srv.app).post('/api/v1/auth/register').send({
      tenantCode,
      roleCode: 'ENGINEER',
      fullName: 'Lead Diagnostic Engineer',
      email: 'eng1@auth-test.local',
      phone: '+233200000001',
      password: 'EngineerPass123',
      certificationRef: 'SAE-L3-8891'
    });
    expect(reg.status).toBe(201);
    expect(reg.body.requiresAdminApproval).toBe(true);
    expect(reg.body.user.approval_status).toBe('PENDING_REVIEW');
    expect(reg.body.user.account_status).toBe('INACTIVE');
    engineerId = reg.body.user.id;

    // Attempting login before Admin approval MUST fail with 403 APPROVAL_REQUIRED
    const blockedLogin = await request(srv.app).post('/api/v1/auth/login').send({
      tenantCode,
      roleCode: 'ENGINEER',
      email: 'eng1@auth-test.local',
      password: 'EngineerPass123'
    });
    expect(blockedLogin.status).toBe(403);
    expect(blockedLogin.body.error.code).toBe('APPROVAL_REQUIRED');
  });

  test('Admin logs in, checks notifications (truthful SMTP UNCONFIGURED delivery), and verifies exact DB role counts', async () => {
    const login = await request(srv.app).post('/api/v1/auth/login').send({
      tenantCode,
      roleCode: 'TENANT_ADMIN',
      email: 'admin@auth-test.local',
      password: 'AdminPass123'
    });
    expect(login.status).toBe(200);
    expect(login.body.accessToken).toBeTruthy();
    expect(login.body.user.roleCode).toBe('TENANT_ADMIN');
    adminToken = login.body.accessToken;

    // Verify Admin received real-time registration notification with truthful EMAIL UNCONFIGURED audit
    const notif = await request(srv.app)
      .get('/api/v1/notifications')
      .set('Authorization', `Bearer ${adminToken}`);
    expect(notif.status).toBe(200);
    expect(notif.body.unreadCount).toBeGreaterThanOrEqual(1);
    const regNotif = notif.body.notifications.find((n) => n.category === 'USER_REGISTRATION');
    expect(regNotif).toBeTruthy();
    const emailDelivery = regNotif.deliveries.find((d) => d.channel === 'EMAIL');
    expect(emailDelivery.status).toBe('UNCONFIGURED');

    // Verify Admin Drop-List Role Registration Counts match exact DB records 1-to-1
    const counts = await request(srv.app)
      .get('/api/v1/users/role-counts')
      .set('Authorization', `Bearer ${adminToken}`);
    expect(counts.status).toBe(200);
    expect(counts.body.sourceOfTruth).toBe('POSTGRESQL_LIVE_QUERY');
    // Hidden DEVELOPER MUST NEVER appear in tenant role counts
    expect(counts.body.roles.find((r) => r.roleCode === 'DEVELOPER')).toBeUndefined();
    expect(counts.body.totals.totalRegisteredUsers).toBe(2);
    expect(counts.body.totals.totalActiveUsers).toBe(1);
    expect(counts.body.totals.totalPendingApprovals).toBe(1);

    const engBucket = counts.body.roles.find((r) => r.roleCode === 'ENGINEER');
    expect(engBucket.totalRegistered).toBe(1);
    expect(engBucket.pendingApprovalUsers).toBe(1);
    expect(engBucket.activeUsers).toBe(0);

    // Cross-check list matches exact count (1 ENGINEER)
    const crossCheck = await request(srv.app)
      .get('/api/v1/users?role=ENGINEER')
      .set('Authorization', `Bearer ${adminToken}`);
    expect(crossCheck.status).toBe(200);
    expect(crossCheck.body.count).toBe(engBucket.totalRegistered);
    expect(crossCheck.body.users[0].id).toBe(engineerId);
  });

  test('Admin approves Engineer -> Engineer logs in -> Role mismatch blocked -> Non-admin blocked from /users/role-counts', async () => {
    const approve = await request(srv.app)
      .patch(`/api/v1/users/${engineerId}/approve`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ decision: 'APPROVED', reason: 'Verified SAE certification' });
    expect(approve.status).toBe(200);
    expect(approve.body.user.approval_status).toBe('APPROVED');
    expect(approve.body.user.account_status).toBe('ACTIVE');

    // Wrong role portal login must be rejected
    const wrongRole = await request(srv.app).post('/api/v1/auth/login').send({
      tenantCode,
      roleCode: 'MECHANIC',
      email: 'eng1@auth-test.local',
      password: 'EngineerPass123'
    });
    expect(wrongRole.status).toBe(403);
    expect(wrongRole.body.error.code).toBe('ROLE_PORTAL_MISMATCH');

    // Correct role login succeeds
    const engLogin = await request(srv.app).post('/api/v1/auth/login').send({
      tenantCode,
      roleCode: 'ENGINEER',
      email: 'eng1@auth-test.local',
      password: 'EngineerPass123'
    });
    expect(engLogin.status).toBe(200);
    engineerToken = engLogin.body.accessToken;
    engineerRefreshToken = engLogin.body.refreshToken;

    // Refresh token rotates cleanly and revokes old refresh token
    const rotated = await request(srv.app).post('/api/v1/auth/refresh').send({ refreshToken: engineerRefreshToken });
    expect(rotated.status).toBe(200);
    expect(rotated.body.refreshToken).not.toBe(engineerRefreshToken);

    const replayOld = await request(srv.app).post('/api/v1/auth/refresh').send({ refreshToken: engineerRefreshToken });
    expect(replayOld.status).toBe(401);

    // Engineer MUST receive 403 on Admin Role Counts endpoint
    const forbidden = await request(srv.app)
      .get('/api/v1/users/role-counts')
      .set('Authorization', `Bearer ${engineerToken}`);
    expect(forbidden.status).toBe(403);
    expect(forbidden.body.error.code).toBe('FORBIDDEN_ROLE');
  });

  test('Role counts dynamically reflect role-change, deactivation, removal & immutable audit logs record all events', async () => {
    // Reassign Engineer to MECHANIC
    const roleChg = await request(srv.app)
      .patch(`/api/v1/users/${engineerId}/role`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ roleCode: 'MECHANIC', reason: 'Workshop bay transfer' });
    expect(roleChg.status).toBe(200);

    // Deactivate account
    const deact = await request(srv.app)
      .patch(`/api/v1/users/${engineerId}/status`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ accountStatus: 'DISABLED', reason: 'Temporary leave' });
    expect(deact.status).toBe(200);

    const countsAfter = await request(srv.app)
      .get('/api/v1/users/role-counts')
      .set('Authorization', `Bearer ${adminToken}`);
    expect(countsAfter.body.roles.find((r) => r.roleCode === 'ENGINEER').totalRegistered).toBe(0);
    expect(countsAfter.body.roles.find((r) => r.roleCode === 'MECHANIC').totalRegistered).toBe(1);
    expect(countsAfter.body.roles.find((r) => r.roleCode === 'MECHANIC').inactiveDisabledUsers).toBe(1);

    // Admin cannot delete self / last active admin
    const selfDel = await request(srv.app)
      .delete(`/api/v1/users/${adminUserId}`)
      .set('Authorization', `Bearer ${adminToken}`);
    expect(selfDel.status).toBe(409);

    // Remove user and confirm count drops back to 1
    const delRes = await request(srv.app)
      .delete(`/api/v1/users/${engineerId}`)
      .set('Authorization', `Bearer ${adminToken}`);
    expect(delRes.status).toBe(200);

    const finalCounts = await request(srv.app)
      .get('/api/v1/users/role-counts')
      .set('Authorization', `Bearer ${adminToken}`);
    expect(finalCounts.body.totals.totalRegisteredUsers).toBe(1);

    // Audit trail contains full history
    const audit = await request(srv.app)
      .get('/api/v1/audit')
      .set('Authorization', `Bearer ${adminToken}`);
    expect(audit.status).toBe(200);
    expect(audit.body.auditLogs.length).toBeGreaterThanOrEqual(5);
    expect(audit.body.securityEvents.length).toBeGreaterThanOrEqual(2);
  });
});
