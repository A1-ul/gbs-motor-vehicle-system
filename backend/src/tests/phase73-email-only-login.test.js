'use strict';

process.env.NODE_ENV = 'test';

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const request = require('supertest');
const { createApp } = require('../app');
const { query, closePool } = require('../config/database');
const { hashPassword } = require('../security/password.service');
const { migrateUp, seedReferenceCatalogs } = require('../../../scripts/run-migrations');

describe('Phase 73 — Email (Gmail) + Password Direct Login (Zero Organizational Tenant Code on Login Pages)', () => {
  const app = createApp();
  const repoRoot = path.resolve(__dirname, '../../..');
  let tenantId;
  let userId;
  let userEmail;
  const userPass = 'GmailDirectLogin#2026!';

  beforeAll(async () => {
    await migrateUp({ silent: true });
    await seedReferenceCatalogs({ silent: true });

    const suffix = crypto.randomBytes(3).toString('hex').toUpperCase();
    const tRes = await query(
      `INSERT INTO tenants (tenant_uid, tenant_code, institution_uid, subscription_uid, name, status, is_demo_sandbox)
       VALUES ($1,$2,$3,$4,'Phase73 Direct Login Org','ACTIVE_PAID',FALSE) RETURNING id`,
      [`TEN-P73-${suffix}`, `P73-${suffix}`, `INS-P73-${suffix}`, `SUB-P73-${suffix}`]
    );
    tenantId = tRes.rows[0].id;

    userEmail = `p73-eng-${suffix.toLowerCase()}@gmail.com`;
    const pwHash = await hashPassword(userPass);
    const uRes = await query(
      `INSERT INTO users (tenant_id, email, full_name, password_hash, role_code, approval_status, account_status)
       VALUES ($1, $2, 'Phase 73 Engineer', $3, 'ENGINEER', 'APPROVED', 'ACTIVE') RETURNING id`,
      [tenantId, userEmail, pwHash]
    );
    userId = uRes.rows[0].id;
  });

  afterAll(async () => {
    if (tenantId) {
      await query('DELETE FROM security_events WHERE tenant_id = $1', [tenantId]).catch(() => {});
      await query('DELETE FROM audit_logs WHERE tenant_id = $1', [tenantId]).catch(() => {});
      await query('DELETE FROM user_sessions WHERE tenant_id = $1', [tenantId]).catch(() => {});
      await query('DELETE FROM users WHERE tenant_id = $1', [tenantId]).catch(() => {});
      await query('DELETE FROM tenants WHERE id = $1', [tenantId]).catch(() => {});
    }
    await closePool();
  });

  test('1. MainLoginPage.jsx and RoleAuthPage.jsx (login mode) contain ZERO Organizational Tenant Code field on login pages', () => {
    const mainLogin = fs.readFileSync(path.join(repoRoot, 'frontend/src/pages/MainLoginPage.jsx'), 'utf8');
    const roleAuth = fs.readFileSync(path.join(repoRoot, 'frontend/src/pages/RoleAuthPage.jsx'), 'utf8');

    expect(mainLogin).not.toContain('Organization Tenant Code');
    expect(mainLogin).not.toContain('tenantCode');
    expect(mainLogin).toContain('Gmail or Email Address');
    expect(mainLogin).toContain('Password');

    // RoleAuthPage hides Organization Code strictly inside signup mode; login mode sends only email + password + roleCode
    expect(roleAuth).not.toContain('Organization Tenant Code');
    expect(roleAuth).toContain('Gmail / Email Address');
    expect(roleAuth).toContain("login({ roleCode: normalizedRole, email: email.trim(), password })");
  });

  test('2. POST /api/v1/auth/login authenticates cleanly with ONLY email + password (+ roleCode), with NO tenantCode required', async () => {
    const okRes = await request(app)
      .post('/api/v1/auth/login')
      .send({ email: userEmail, password: userPass, roleCode: 'ENGINEER' });
    expect(okRes.status).toBe(200);
    expect(okRes.body.success).toBe(true);
    expect(okRes.body.accessToken).toBeTruthy();
    expect(okRes.body.user.id).toBe(userId);
    expect(okRes.body.user.tenantId).toBe(tenantId);
    expect(okRes.body.user.roleCode).toBe('ENGINEER');

    // Also works with email + password alone (auto-resolves role & tenant)
    const emailOnlyRes = await request(app)
      .post('/api/v1/auth/login')
      .send({ email: userEmail, password: userPass });
    expect(emailOnlyRes.status).toBe(200);
    expect(emailOnlyRes.body.user.tenantId).toBe(tenantId);

    // Role mismatch still strictly blocked (403)
    const wrongRole = await request(app)
      .post('/api/v1/auth/login')
      .send({ email: userEmail, password: userPass, roleCode: 'TENANT_ADMIN' });
    expect(wrongRole.status).toBe(403);
    expect(wrongRole.body.error.code).toBe('ROLE_PORTAL_MISMATCH');

    // Wrong password still strictly blocked (401)
    const wrongPw = await request(app)
      .post('/api/v1/auth/login')
      .send({ email: userEmail, password: 'WrongPassword#999', roleCode: 'ENGINEER' });
    expect(wrongPw.status).toBe(401);
  });
});
