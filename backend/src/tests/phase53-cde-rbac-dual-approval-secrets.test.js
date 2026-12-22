'use strict';

process.env.NODE_ENV = 'test';

const request = require('supertest');
const { startServer } = require('../startup');
const { migrateUp, seedReferenceCatalogs } = require('../../../scripts/run-migrations');
const { query } = require('../config/database');
const { config } = require('../config/env');
const { decryptText } = require('../security/crypto.service');
const { generateCurrentTotpCode } = require('../security/mfa.service');
const { consumeApprovedDualRequest } = require('../central_control/governance/cde-governance.service');

describe('Phase 53 (CP-053) — CDE Phase 5: 5-Role Least-Privilege RBAC, Anti-Self-Promotion, Dual Approval & Managed Secrets Governance', () => {
  let srv;
  let ownerToken;
  let ownerId;
  let sysAdminToken;
  let sysAdminId;
  let auditorToken;
  let auditorId;

  async function loginIdentity(email, password, fp) {
    const row = await query(
      'SELECT id, totp_secret_encrypted FROM cde_developer_identities WHERE LOWER(email) = LOWER($1)',
      [email]
    );
    const totpCode = generateCurrentTotpCode(decryptText(row.rows[0].totp_secret_encrypted));
    const res = await request(srv.app)
      .post('/api/v1/central-control/identity/login')
      .send({ email, password, totpCode, deviceFingerprint: fp });
    expect(res.status).toBe(200);
    return { token: res.body.accessToken, id: row.rows[0].id };
  }

  beforeAll(async () => {
    await migrateUp({ silent: true });
    await seedReferenceCatalogs({ silent: true });
    srv = await startServer({ port: 0, silent: true, disableSchedulers: true });

    const devEmail = config.developer.email;
    const devPassword = config.developer.initialPassword;
    await request(srv.app).post('/api/v1/central-control/identity/identify').send({ email: devEmail });
    const owner = await loginIdentity(devEmail, devPassword, 'cde-phase5-owner-ws');
    ownerToken = owner.token;
    ownerId = owner.id;

    // Create individual SYSTEM_ADMIN & AUDITOR identities (no shared master password!)
    const suffix = Date.now();
    const sysEmail = `sysadmin-${suffix}@gbs-company.internal`;
    const audEmail = `auditor-${suffix}@gbs-company.internal`;

    const c1 = await request(srv.app)
      .post('/api/v1/central-control/identity/identities')
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({ email: sysEmail, fullName: 'GBS System Admin', roleCode: 'SYSTEM_ADMIN', password: 'SysAdminPass#2026!' });
    expect(c1.status).toBe(201);

    const c2 = await request(srv.app)
      .post('/api/v1/central-control/identity/identities')
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({ email: audEmail, fullName: 'GBS Compliance Auditor', roleCode: 'AUDITOR', password: 'AuditorPass#2026!' });
    expect(c2.status).toBe(201);

    const sys = await loginIdentity(sysEmail, 'SysAdminPass#2026!', 'cde-phase5-sys-ws');
    sysAdminToken = sys.token;
    sysAdminId = sys.id;

    const aud = await loginIdentity(audEmail, 'AuditorPass#2026!', 'cde-phase5-aud-ws');
    auditorToken = aud.token;
    auditorId = aud.id;
  });

  afterAll(async () => {
    if (srv) {
      await srv.shutdown();
    }
  });

  test('CDE Phase 5.1: Least-privilege 5-role RBAC blocks self-promotion to DEVELOPER_OWNER, blocks AUDITOR mutations & protects sole DEVELOPER_OWNER', async () => {
    // 1. SYSTEM_ADMIN attempting self-promotion to DEVELOPER_OWNER -> 403
    const selfPromote = await request(srv.app)
      .patch(`/api/v1/central-control/governance/identities/${sysAdminId}/role`)
      .set('Authorization', `Bearer ${sysAdminToken}`)
      .send({ roleCode: 'DEVELOPER_OWNER', reason: 'Attempted privilege escalation' });
    expect(selfPromote.status).toBe(403);
    expect(selfPromote.body.error.code).toBe('CENTRAL_ROLE_FORBIDDEN');

    // 2. AUDITOR cannot request dual approval or register secrets -> 403
    const audReq = await request(srv.app)
      .post('/api/v1/central-control/governance/dual-approvals')
      .set('Authorization', `Bearer ${auditorToken}`)
      .send({ operationCode: 'CONTROLLED_DELETION', reason: 'Auditor should remain read-only' });
    expect(audReq.status).toBe(403);

    // 3. Sole DEVELOPER_OWNER cannot accidentally demote or lock themselves -> 409 LAST_OWNER_PROTECTED
    const demoteSelf = await request(srv.app)
      .patch(`/api/v1/central-control/governance/identities/${ownerId}/role`)
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({ roleCode: 'AUDITOR', reason: 'Accidental lockout test' });
    expect(demoteSelf.status).toBe(409);
    expect(demoteSelf.body.error.code).toBe('LAST_OWNER_PROTECTED');

    // 4. Owner can legitimately update another developer's status & revoke active sessions
    const suspendAud = await request(srv.app)
      .patch(`/api/v1/central-control/governance/identities/${auditorId}/status`)
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({ accountStatus: 'SUSPENDED', reason: 'Temporary rotation review' });
    expect(suspendAud.status).toBe(200);
    expect(suspendAud.body.identity.account_status).toBe('SUSPENDED');

    // Suspended auditor's existing token is immediately revoked -> 401
    const afterSuspend = await request(srv.app)
      .get('/api/v1/central-control/governance/secrets')
      .set('Authorization', `Bearer ${auditorToken}`);
    expect(afterSuspend.status).toBe(401);

    // Reactivate auditor cleanly
    const reactivateAud = await request(srv.app)
      .patch(`/api/v1/central-control/governance/identities/${auditorId}/status`)
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({ accountStatus: 'ACTIVE', reason: 'Review complete' });
    expect(reactivateAud.status).toBe(200);
  });

  test('CDE Phase 5.2: Dual Approval enforces anti-self-approval, payload-hash tamper guard & single-use consumption', async () => {
    const payload = { tenantCode: 'GBS-DEL-001', archiveBackupId: 'bk-001' };

    // 1. SYSTEM_ADMIN requests high-impact CONTROLLED_DELETION
    const reqRes = await request(srv.app)
      .post('/api/v1/central-control/governance/dual-approvals')
      .set('Authorization', `Bearer ${sysAdminToken}`)
      .send({
        operationCode: 'CONTROLLED_DELETION',
        targetSystemId: 'gbs-motor-vehicle-system',
        payload,
        reason: 'Verified contractual offboarding after backup validation'
      });
    expect(reqRes.status).toBe(201);
    const approvalId = reqRes.body.approval.id;

    // 2. Requester (SYSTEM_ADMIN) cannot approve own request -> 403
    const selfDecide = await request(srv.app)
      .post(`/api/v1/central-control/governance/dual-approvals/${approvalId}/decide`)
      .set('Authorization', `Bearer ${sysAdminToken}`)
      .send({ decision: 'APPROVE', decisionNote: 'Self-approve attempt' });
    expect(selfDecide.status).toBe(403);

    // 3. DEVELOPER_OWNER cannot self-approve a request they created either!
    const ownerReq = await request(srv.app)
      .post('/api/v1/central-control/governance/dual-approvals')
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({ operationCode: 'EMERGENCY_LOCKDOWN', payload: { scope: 'GLOBAL' }, reason: 'Owner self-approval check' });
    const ownerSelfDecide = await request(srv.app)
      .post(`/api/v1/central-control/governance/dual-approvals/${ownerReq.body.approval.id}/decide`)
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({ decision: 'APPROVE' });
    expect(ownerSelfDecide.status).toBe(403);
    expect(ownerSelfDecide.body.error.code).toBe('SELF_APPROVAL_FORBIDDEN');

    // 4. DEVELOPER_OWNER approves SYSTEM_ADMIN's pending request -> 200 APPROVED
    const approveRes = await request(srv.app)
      .post(`/api/v1/central-control/governance/dual-approvals/${approvalId}/decide`)
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({ decision: 'APPROVE', decisionNote: 'Verified offboarding documentation & backup' });
    expect(approveRes.status).toBe(200);
    expect(approveRes.body.approval.status).toBe('APPROVED');

    // 5. Tampered payload rejected by payload_hash check (409)
    await expect(
      consumeApprovedDualRequest(approvalId, 'CONTROLLED_DELETION', { tenantCode: 'GBS-OTHER-999' })
    ).rejects.toMatchObject({ code: 'DUAL_APPROVAL_PAYLOAD_TAMPERED' });

    // 6. Exact payload consumes cleanly once, then replay is rejected!
    const consumed = await consumeApprovedDualRequest(approvalId, 'CONTROLLED_DELETION', payload);
    expect(consumed.status).toBe('CONSUMED');

    await expect(
      consumeApprovedDualRequest(approvalId, 'CONTROLLED_DELETION', payload)
    ).rejects.toMatchObject({ code: 'DUAL_APPROVAL_NOT_READY' });
  });

  test('CDE Phase 5.3: Managed Secrets Metadata & Rotation Governance tracks env presence & rotation schedules with ZERO secret values leaked', async () => {
    const listRes = await request(srv.app)
      .get('/api/v1/central-control/governance/secrets')
      .set('Authorization', `Bearer ${ownerToken}`);
    expect(listRes.status).toBe(200);
    expect(listRes.body.secrets.length).toBeGreaterThanOrEqual(8);
    expect(listRes.body.secrets.every((s) => s.plaintextExposed === false)).toBe(true);

    // Ensure zero actual secret values appear anywhere in the JSON response
    const serialized = JSON.stringify(listRes.body);
    expect(serialized).not.toContain(config.security.jwtAccessSecret);
    expect(serialized).not.toContain(config.security.developerJwtSecret);
    expect(serialized).not.toContain(config.security.encryptionKey);

    // Register & rotate a managed secret metadata entry
    const regRes = await request(srv.app)
      .post('/api/v1/central-control/governance/secrets')
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({ secretName: 'GBS_INTEGRATION_HMAC_KEY', category: 'COMMAND_SIGNING', rotationIntervalDays: 45 });
    expect(regRes.status).toBe(201);

    const rotRes = await request(srv.app)
      .post(`/api/v1/central-control/governance/secrets/${regRes.body.secret.id}/rotate`)
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({ notes: 'Quarterly key rotation completed in Render Env Vault' });
    expect(rotRes.status).toBe(200);
    expect(rotRes.body.secret.last_rotated_at).toBeTruthy();
  });
});
