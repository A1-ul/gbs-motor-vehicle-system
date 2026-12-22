'use strict';

process.env.NODE_ENV = 'test';

const crypto = require('crypto');
const request = require('supertest');
const { createApp } = require('../app');
const { query, closePool } = require('../config/database');
const { config } = require('../config/env');
const { migrateUp, seedReferenceCatalogs } = require('../../../scripts/run-migrations');
const { ensurePermanentDeveloperAccount } = require('../../../scripts/init-developer');
const { hashPassword } = require('../security/password.service');
const sdk = require('../central_control/registry/gbs-integration.sdk');

describe('Phase 56 — CDE Phase 8: Signed Command Orchestration Engine & Tenant Lifecycle Management', () => {
  const app = createApp();
  const DEV_EMAIL = config.developer.email;
  const DEV_PASS = config.developer.initialPassword;
  const SEC_ADMIN_EMAIL = `sec-admin-p56-${crypto.randomBytes(3).toString('hex')}@gbs.internal`;
  const SEC_ADMIN_PASS = 'SecAdmin#2026!StrongPass';

  let ownerToken;
  let secAdminToken;
  let secAdminId;
  let motorSigningSecret;
  let extraCredId;
  let globalTenantId;
  let globalTenantCode;
  let executedCommandEnvelope;
  let executedCommandSignature;

  beforeAll(async () => {
    await migrateUp({ silent: true });
    await seedReferenceCatalogs({ silent: true });
    await ensurePermanentDeveloperAccount({ silent: true });

    // Owner login (direct Gmail + Password)
    const loginRes = await request(app)
      .post('/api/v1/central-control/identity/login')
      .send({ email: DEV_EMAIL, password: DEV_PASS });
    expect(loginRes.status).toBe(200);
    ownerToken = loginRes.body.accessToken;

    // Issue active per-system HMAC-SHA256 signing credential for gbs-motor-vehicle-system
    const credRes = await request(app)
      .post('/api/v1/central-control/registry/systems/gbs-motor-vehicle-system/credentials')
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({ expiresDays: 90 });
    expect(credRes.status).toBe(201);
    motorSigningSecret = credRes.body.signingSecretOnce;

    // Issue a second credential to test signed REVOKE_INTEGRATION_CREDENTIAL
    const extraCredRes = await request(app)
      .post('/api/v1/central-control/registry/systems/gbs-motor-vehicle-system/credentials')
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({ serviceIdentity: `svc-p56-extra-${crypto.randomBytes(3).toString('hex')}`, expiresDays: 30 });
    expect(extraCredRes.status).toBe(201);
    extraCredId = extraCredRes.body.credential.id;

    // Re-issue primary active credential so it's the latest active key used for signing
    const credRes2 = await request(app)
      .post('/api/v1/central-control/registry/systems/gbs-motor-vehicle-system/credentials')
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({ expiresDays: 90 });
    expect(credRes2.status).toBe(201);
    motorSigningSecret = credRes2.body.signingSecretOnce;

    // Create a distinct SECURITY_ADMIN identity for Dual Approval verification
    const pwHash = await hashPassword(SEC_ADMIN_PASS);
    const secIns = await query(
      `INSERT INTO cde_developer_identities
        (email, full_name, role_code, password_hash, password_algo, mfa_enabled, account_status)
       VALUES ($1, 'Phase 56 Security Admin', 'SECURITY_ADMIN', $2, 'argon2id', FALSE, 'ACTIVE')
       RETURNING id`,
      [SEC_ADMIN_EMAIL, pwHash]
    );
    secAdminId = secIns.rows[0].id;

    const secLogin = await request(app)
      .post('/api/v1/central-control/identity/login')
      .send({ email: SEC_ADMIN_EMAIL, password: SEC_ADMIN_PASS });
    expect(secLogin.status).toBe(200);
    secAdminToken = secLogin.body.accessToken;

    // Register a fresh global tenant on gbs-motor-vehicle-system
    const applyRes = await request(app)
      .post('/api/v1/central-control/tenants/gateway/apply')
      .send({
        systemId: 'gbs-motor-vehicle-system',
        organizationName: 'Accra Heavy Diagnostics Ltd (P56)',
        organizationCategory: 'AUTOMOTIVE_WORKSHOP',
        country: 'Ghana',
        region: 'Greater Accra',
        city: 'Accra',
        registeredAddress: 'Plot 18 Spintex Industrial Zone',
        locationConsentMode: 'MANUAL_ENTRY',
        adminFullName: 'Kwame Mensah',
        adminEmail: `kwame.p56.${crypto.randomBytes(3).toString('hex')}@workshop.gh`
      });
    expect(applyRes.status).toBe(201);
    globalTenantId = applyRes.body.tenant.id;
    globalTenantCode = applyRes.body.tenant.tenant_code;
  });

  afterAll(async () => {
    await query('DELETE FROM cde_command_nonces WHERE command_uid IN (SELECT command_uid FROM cde_signed_commands WHERE global_tenant_id = $1)', [globalTenantId]).catch(() => {});
    await query('DELETE FROM cde_signed_commands WHERE global_tenant_id = $1', [globalTenantId]).catch(() => {});
    await query('DELETE FROM cde_dual_approvals WHERE target_tenant_id = $1', [globalTenantId]).catch(() => {});
    await query('DELETE FROM cde_global_tenants WHERE id = $1', [globalTenantId]).catch(() => {});
    if (secAdminId) {
      await query('DELETE FROM cde_developer_identities WHERE id = $1', [secAdminId]).catch(() => {});
    }
    await closePool();
  });

  test('Executes full signed tenant lifecycle (APPROVE -> RENEW -> LOCK -> UNLOCK -> SUSPEND -> REACTIVATE -> CHANGE_LICENSE) with persisted receipts and status indicators', async () => {
    // 1. Operations catalog returns all 14 authorized operations
    const opsRes = await request(app)
      .get('/api/v1/central-control/commands/operations')
      .set('Authorization', `Bearer ${ownerToken}`);
    expect(opsRes.status).toBe(200);
    expect(opsRes.body.operations.length).toBe(14);
    expect(opsRes.body.statusIndicators.LOCKED.icon).toBe('CLOSED_PADLOCK');
    expect(opsRes.body.statusIndicators.ACTIVE.icon).toBe('OPEN_PADLOCK');

    // 2. Unapproved PENDING_APPROVAL tenant CANNOT be unlocked/reactivated directly
    const badUnlock = await request(app)
      .post('/api/v1/central-control/commands/execute')
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({
        systemId: 'gbs-motor-vehicle-system',
        tenantId: globalTenantId,
        operation: 'UNLOCK'
      });
    expect(badUnlock.status).toBe(409);
    expect(badUnlock.body.error.code).toBe('INVALID_TENANT_STATE_TRANSITION');

    // 3. APPROVE -> APPROVED_AWAITING_PAYMENT
    const approveRes = await request(app)
      .post('/api/v1/central-control/commands/execute')
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({
        systemId: 'gbs-motor-vehicle-system',
        tenantId: globalTenantId,
        operation: 'APPROVE'
      });
    expect(approveRes.status).toBe(201);
    expect(approveRes.body.command.previousState).toBe('PENDING_APPROVAL');
    expect(approveRes.body.command.newState).toBe('APPROVED_AWAITING_PAYMENT');
    expect(approveRes.body.command.executionResult).toBe('EXECUTED');
    expect(approveRes.body.command.commandId).toMatch(/^CMD-/);

    // 4. RENEW -> ACTIVE (OPEN_PADLOCK)
    const renewRes = await request(app)
      .post('/api/v1/central-control/commands/execute')
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({
        systemId: 'gbs-motor-vehicle-system',
        tenantId: globalTenantId,
        operation: 'RENEW',
        payload: { validDays: 365 }
      });
    expect(renewRes.status).toBe(201);
    expect(renewRes.body.command.newState).toBe('ACTIVE');
    expect(renewRes.body.command.statusIndicator.icon).toBe('OPEN_PADLOCK');

    // 5. LOCK -> LOCKED (CLOSED_PADLOCK) + blocks entitlement check!
    const lockIdemKey = `lock-idem-${crypto.randomBytes(6).toString('hex')}`;
    const lockRes = await request(app)
      .post('/api/v1/central-control/commands/execute')
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({
        systemId: 'gbs-motor-vehicle-system',
        tenantId: globalTenantId,
        operation: 'LOCK',
        idempotencyKey: lockIdemKey
      });
    expect(lockRes.status).toBe(201);
    expect(lockRes.body.command.previousState).toBe('ACTIVE');
    expect(lockRes.body.command.newState).toBe('LOCKED');
    expect(lockRes.body.command.statusIndicator.icon).toBe('CLOSED_PADLOCK');
    executedCommandEnvelope = lockRes.body.command.envelope;
    executedCommandSignature = lockRes.body.command.digitalSignature;

    // Entitlement check MUST fail while LOCKED
    const entLocked = await request(app)
      .post('/api/v1/central-control/tenants/gateway/entitlement-check')
      .send({ systemId: 'gbs-motor-vehicle-system', tenantCode: globalTenantCode });
    expect(entLocked.status).toBe(403);

    // Idempotent replay with same idempotencyKey returns exact original receipt without error
    const lockReplay = await request(app)
      .post('/api/v1/central-control/commands/execute')
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({
        systemId: 'gbs-motor-vehicle-system',
        tenantId: globalTenantId,
        operation: 'LOCK',
        idempotencyKey: lockIdemKey
      });
    expect(lockReplay.status).toBe(200);
    expect(lockReplay.body.command.idempotentReplay).toBe(true);
    expect(lockReplay.body.command.commandId).toBe(lockRes.body.command.commandId);

    // Reusing same idempotencyKey with a DIFFERENT operation is rejected (409)
    const idemConflict = await request(app)
      .post('/api/v1/central-control/commands/execute')
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({
        systemId: 'gbs-motor-vehicle-system',
        tenantId: globalTenantId,
        operation: 'UNLOCK',
        idempotencyKey: lockIdemKey
      });
    expect(idemConflict.status).toBe(409);
    expect(idemConflict.body.error.code).toBe('IDEMPOTENCY_KEY_CONFLICT');

    // 6. UNLOCK -> ACTIVE -> SUSPEND -> SUSPENDED -> REACTIVATE -> ACTIVE -> CHANGE_LICENSE
    const unlockRes = await request(app)
      .post('/api/v1/central-control/commands/execute')
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({ systemId: 'gbs-motor-vehicle-system', tenantId: globalTenantId, operation: 'UNLOCK' });
    expect(unlockRes.status).toBe(201);
    expect(unlockRes.body.command.newState).toBe('ACTIVE');

    const suspendRes = await request(app)
      .post('/api/v1/central-control/commands/execute')
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({ systemId: 'gbs-motor-vehicle-system', tenantId: globalTenantId, operation: 'SUSPEND' });
    expect(suspendRes.status).toBe(201);
    expect(suspendRes.body.command.newState).toBe('SUSPENDED');
    expect(suspendRes.body.command.statusIndicator.icon).toBe('SUSPENSION_INDICATOR');

    const reactivateRes = await request(app)
      .post('/api/v1/central-control/commands/execute')
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({ systemId: 'gbs-motor-vehicle-system', tenantId: globalTenantId, operation: 'REACTIVATE' });
    expect(reactivateRes.status).toBe(201);
    expect(reactivateRes.body.command.newState).toBe('ACTIVE');

    const licRes = await request(app)
      .post('/api/v1/central-control/commands/execute')
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({
        systemId: 'gbs-motor-vehicle-system',
        tenantId: globalTenantId,
        operation: 'CHANGE_LICENSE',
        payload: { licenseStatus: 'ENTERPRISE_ACTIVE', licenseTier: 'ENTERPRISE' }
      });
    expect(licRes.status).toBe(201);
    expect(licRes.body.command.tenant.licenseStatus).toBe('ENTERPRISE_ACTIVE');

    // 7. System-level commands: REQUEST_MAINTENANCE & REVOKE_INTEGRATION_CREDENTIAL
    const maintRes = await request(app)
      .post('/api/v1/central-control/commands/execute')
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({
        systemId: 'gbs-motor-vehicle-system',
        operation: 'REQUEST_MAINTENANCE',
        payload: { window: '2026-12-23T02:00:00Z', message: 'Planned index optimization' }
      });
    expect(maintRes.status).toBe(201);
    expect(maintRes.body.command.executionResult).toBe('EXECUTED');

    const revCredRes = await request(app)
      .post('/api/v1/central-control/commands/execute')
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({
        systemId: 'gbs-motor-vehicle-system',
        operation: 'REVOKE_INTEGRATION_CREDENTIAL',
        payload: { credentialId: extraCredId }
      });
    expect(revCredRes.status).toBe(201);
    expect(revCredRes.body.command.executionDetails.revokedCredential.id).toBe(extraCredId);

    // 8. Verify command history ledger & detail retrieval
    const ledgerRes = await request(app)
      .get(`/api/v1/central-control/commands?tenantId=${globalTenantId}`)
      .set('Authorization', `Bearer ${ownerToken}`);
    expect(ledgerRes.status).toBe(200);
    expect(ledgerRes.body.total).toBeGreaterThanOrEqual(7);

    const detailRes = await request(app)
      .get(`/api/v1/central-control/commands/${lockRes.body.command.commandId}`)
      .set('Authorization', `Bearer ${ownerToken}`);
    expect(detailRes.status).toBe(200);
    expect(detailRes.body.command.requestedOperation).toBe('LOCK');
  });

  test('Enforces zero-trust cryptographic envelope rejection (unsigned, forged payload, expired, wrong system, replay, arbitrary SQL, cross-system tenant)', async () => {
    // 1. Arbitrary SQL forbidden
    const sqlRes = await request(app)
      .post('/api/v1/central-control/commands/execute')
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({
        systemId: 'gbs-motor-vehicle-system',
        tenantId: globalTenantId,
        operation: 'REQUEST_MAINTENANCE',
        payload: { sql: 'DELETE FROM tenants;' }
      });
    expect(sqlRes.status).toBe(400);
    expect(sqlRes.body.error.code).toBe('ARBITRARY_SQL_FORBIDDEN');

    // 2. Cross-system tenant command rejected
    const crossSysRes = await request(app)
      .post('/api/v1/central-control/commands/execute')
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({
        systemId: 'gbs-nsms',
        tenantId: globalTenantId,
        operation: 'LOCK'
      });
    expect(crossSysRes.status).toBe(403);
    expect(crossSysRes.body.error.code).toBe('TENANT_SYSTEM_MISMATCH');

    // 3. Unsigned command rejected
    const unsignedRes = await request(app)
      .post('/api/v1/central-control/commands/verify-envelope')
      .send({
        envelope: executedCommandEnvelope
      });
    expect(unsignedRes.status).toBe(400);
    expect(unsignedRes.body.error.code).toBe('UNSIGNED_COMMAND_REJECTED');

    // 4. Replayed nonce on already-executed LOCK command rejected
    const replayRes = await request(app)
      .post('/api/v1/central-control/commands/verify-envelope')
      .send({
        envelope: executedCommandEnvelope,
        digitalSignature: executedCommandSignature,
        expectedSystemId: 'gbs-motor-vehicle-system'
      });
    expect(replayRes.status).toBe(409);
    expect(replayRes.body.error.code).toBe('REPLAYED_COMMAND_REJECTED');

    // 5. Modified payload with original signature rejected
    const tamperedEnvelope = {
      ...executedCommandEnvelope,
      nonce: crypto.randomBytes(24).toString('hex'),
      payload: { injected: true }
    };
    const tamperedRes = await request(app)
      .post('/api/v1/central-control/commands/verify-envelope')
      .send({
        envelope: tamperedEnvelope,
        digitalSignature: executedCommandSignature,
        expectedSystemId: 'gbs-motor-vehicle-system'
      });
    expect(tamperedRes.status).toBe(403);
    expect(tamperedRes.body.error.code).toBe('INVALID_COMMAND_SIGNATURE');

    // 6. Expired signed command rejected
    const expiredEnvelope = {
      commandId: 'CMD-20200101-EXPIRED',
      developerId: secAdminId,
      systemId: 'gbs-motor-vehicle-system',
      tenantId: globalTenantId,
      operation: 'LOCK',
      permissionScope: 'commands:lifecycle',
      issuedAt: '2020-01-01T00:00:00.000Z',
      expiresAt: '2020-01-01T00:05:00.000Z',
      nonce: crypto.randomBytes(24).toString('hex'),
      idempotencyKey: `exp_${crypto.randomBytes(8).toString('hex')}`,
      approvalReference: null,
      payload: {}
    };
    const expiredSig = sdk.signCommandEnvelope(expiredEnvelope, motorSigningSecret);
    const expiredRes = await request(app)
      .post('/api/v1/central-control/commands/verify-envelope')
      .send({
        envelope: expiredEnvelope,
        digitalSignature: expiredSig,
        expectedSystemId: 'gbs-motor-vehicle-system'
      });
    expect(expiredRes.status).toBe(410);
    expect(expiredRes.body.error.code).toBe('COMMAND_EXPIRED');

    // 7. System ID mismatch rejected
    const validFreshEnv = {
      ...expiredEnvelope,
      commandId: `CMD-FRESH-${crypto.randomBytes(4).toString('hex')}`,
      issuedAt: new Date().toISOString(),
      expiresAt: new Date(Date.now() + 300000).toISOString(),
      nonce: crypto.randomBytes(24).toString('hex')
    };
    const validFreshSig = sdk.signCommandEnvelope(validFreshEnv, motorSigningSecret);
    const wrongSysRes = await request(app)
      .post('/api/v1/central-control/commands/verify-envelope')
      .send({
        envelope: { ...validFreshEnv, systemId: 'gbs-nsms' },
        digitalSignature: validFreshSig,
        expectedSystemId: 'gbs-motor-vehicle-system'
      });
    expect(wrongSysRes.status).toBe(403);
    expect(wrongSysRes.body.error.code).toBe('SYSTEM_ID_MISMATCH');
  });

  test('Enforces mandatory Dual Approval and two-stage hold safeguards for destructive CONTROLLED_DELETION', async () => {
    // 1. Destructive CONTROLLED_DELETION without dual approval MUST be blocked
    const noApproval = await request(app)
      .post('/api/v1/central-control/commands/execute')
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({
        systemId: 'gbs-motor-vehicle-system',
        tenantId: globalTenantId,
        operation: 'CONTROLLED_DELETION',
        payload: { reason: 'Contract terminated by client' }
      });
    expect(noApproval.status).toBe(403);
    expect(noApproval.body.error.code).toBe('DUAL_APPROVAL_REQUIRED');

    // 2. Request Dual Approval by Owner, Approve by Security Admin (distinct authority)
    const stage1Payload = { reason: 'Client requested regulated closure' };
    const req1 = await request(app)
      .post('/api/v1/central-control/governance/dual-approvals')
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({
        operationCode: 'CONTROLLED_DELETION',
        targetSystemId: 'gbs-motor-vehicle-system',
        targetTenantId: globalTenantId,
        payload: stage1Payload,
        reason: 'Stage 1 deletion hold approval'
      });
    expect(req1.status).toBe(201);
    const approvalId1 = req1.body.approval.id;

    const app1 = await request(app)
      .post(`/api/v1/central-control/governance/dual-approvals/${approvalId1}/decide`)
      .set('Authorization', `Bearer ${secAdminToken}`)
      .send({ decision: 'APPROVE', decisionNote: 'Verified termination notice' });
    expect(app1.status).toBe(200);

    // 3. Execute Stage 1 CONTROLLED_DELETION -> DELETION_PENDING (safe hold, NOT immediate wipe)
    const delStage1 = await request(app)
      .post('/api/v1/central-control/commands/execute')
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({
        systemId: 'gbs-motor-vehicle-system',
        tenantId: globalTenantId,
        operation: 'CONTROLLED_DELETION',
        approvalReference: approvalId1,
        payload: stage1Payload
      });
    expect(delStage1.status).toBe(201);
    expect(delStage1.body.command.newState).toBe('DELETION_PENDING');
    expect(delStage1.body.command.approvalReference).toBe(approvalId1);

    // 4. Attempting Stage 2 FINALIZE_AFTER_HOLD without backupVerified + holdPeriodConfirmed is rejected
    const stage2Bad = await request(app)
      .post('/api/v1/central-control/commands/execute')
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({
        systemId: 'gbs-motor-vehicle-system',
        tenantId: globalTenantId,
        operation: 'CONTROLLED_DELETION',
        payload: { stage: 'FINALIZE_AFTER_HOLD', backupVerified: false, holdPeriodConfirmed: false }
      });
    expect(stage2Bad.status).toBe(400);
    expect(stage2Bad.body.error.code).toBe('DELETION_SAFEGUARDS_INCOMPLETE');

    // 5. Request fresh Dual Approval for Stage 2 Finalize with verified backup & hold confirmation -> DELETED
    const stage2Payload = {
      stage: 'FINALIZE_AFTER_HOLD',
      backupVerified: true,
      holdPeriodConfirmed: true,
      reason: 'Hold elapsed & encrypted backup verified'
    };
    const req2 = await request(app)
      .post('/api/v1/central-control/governance/dual-approvals')
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({
        operationCode: 'CONTROLLED_DELETION',
        targetSystemId: 'gbs-motor-vehicle-system',
        targetTenantId: globalTenantId,
        payload: stage2Payload,
        reason: 'Stage 2 finalized controlled deletion'
      });
    expect(req2.status).toBe(201);
    const approvalId2 = req2.body.approval.id;

    const app2 = await request(app)
      .post(`/api/v1/central-control/governance/dual-approvals/${approvalId2}/decide`)
      .set('Authorization', `Bearer ${secAdminToken}`)
      .send({ decision: 'APPROVE', decisionNote: 'Backup hash verified' });
    expect(app2.status).toBe(200);

    const delStage2 = await request(app)
      .post('/api/v1/central-control/commands/execute')
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({
        systemId: 'gbs-motor-vehicle-system',
        tenantId: globalTenantId,
        operation: 'CONTROLLED_DELETION',
        approvalReference: approvalId2,
        payload: stage2Payload
      });
    expect(delStage2.status).toBe(201);
    expect(delStage2.body.command.previousState).toBe('DELETION_PENDING');
    expect(delStage2.body.command.newState).toBe('DELETED');
    expect(delStage2.body.command.executionDetails.deletionStage).toBe('FINALIZED_TOMBSTONE_PRESERVED');
  });
});
