'use strict';

process.env.NODE_ENV = 'test';

const crypto = require('crypto');
const request = require('supertest');
const { createApp } = require('../app');
const { query, closePool } = require('../config/database');
const { config } = require('../config/env');
const { migrateUp, seedReferenceCatalogs } = require('../../../scripts/run-migrations');
const { ensurePermanentDeveloperAccount } = require('../../../scripts/init-developer');
const registryService = require('../central_control/registry/cde-registry.service');
const sdk = require('../central_control/registry/gbs-integration.sdk');

function buildSignedEnvelope(signingSecret, overrides = {}) {
  const now = new Date();
  const envelope = {
    commandId: `CMD-P66-${Date.now()}-${crypto.randomBytes(3).toString('hex').toUpperCase()}`,
    developerId: overrides.developerId || '00000000-0000-0000-0000-000000000001',
    systemId: overrides.systemId || 'gbs-motor-vehicle-system',
    tenantId: overrides.tenantId !== undefined ? overrides.tenantId : null,
    operation: overrides.operation || 'LOCK',
    permissionScope: overrides.permissionScope || 'tenants:manage',
    issuedAt: overrides.issuedAt || now.toISOString(),
    expiresAt: overrides.expiresAt || new Date(now.getTime() + 180 * 1000).toISOString(),
    nonce: overrides.nonce || crypto.randomBytes(24).toString('hex'),
    idempotencyKey: overrides.idempotencyKey || `idem_${crypto.randomBytes(10).toString('hex')}`,
    approvalReference: overrides.approvalReference || null,
    payload: overrides.payload || {}
  };
  const digitalSignature = sdk.signCommandEnvelope(envelope, signingSecret);
  return { envelope, digitalSignature };
}

describe('Phase 66 — CDE Phase 18: Individual Verified Integration of Existing GBS Products & Layer B Signed Adapter', () => {
  const app = createApp();
  const DEV_EMAIL = config.developer.email;
  const DEV_PASS = config.developer.initialPassword;

  let ownerToken;
  let ownerDevId;
  let uimdesSigningSecret;
  let testTenantId;
  let testTenantCode;
  const createdCredentialIds = [];
  const createdNonces = [];

  beforeAll(async () => {
    await migrateUp({ silent: true });
    await seedReferenceCatalogs({ silent: true });
    await ensurePermanentDeveloperAccount({ silent: true });

    const login = await request(app)
      .post('/api/v1/central-control/identity/login')
      .send({ email: DEV_EMAIL, password: DEV_PASS });
    expect(login.status).toBe(200);
    ownerToken = login.body.accessToken;
    ownerDevId = login.body.developer.id;

    // Ensure gbs-motor-vehicle-system has an active per-product signing credential
    const uimdesSys = await registryService.findSystemByCodeOrId('gbs-motor-vehicle-system');
    expect(uimdesSys).toBeTruthy();
    let activeCred = await registryService.getActiveSigningSecretForSystem(uimdesSys.id);
    if (!activeCred) {
      const issued = await request(app)
        .post('/api/v1/central-control/registry/systems/gbs-motor-vehicle-system/credentials')
        .set('Authorization', `Bearer ${ownerToken}`)
        .send({ serviceIdentity: 'svc-uimdes-layer-b-phase66', expiresDays: 365 });
      expect(issued.status).toBe(201);
      createdCredentialIds.push(issued.body.credential.id);
      activeCred = await registryService.getActiveSigningSecretForSystem(uimdesSys.id);
    }
    uimdesSigningSecret = activeCred.signingSecret;

    // Ensure external product gbs-nsms has a credential so we can verify truthful EXTERNAL handshake behavior
    const nsmsSys = await registryService.findSystemByCodeOrId('gbs-nsms');
    expect(nsmsSys).toBeTruthy();
    const nsmsCred = await registryService.getActiveSigningSecretForSystem(nsmsSys.id);
    if (!nsmsCred) {
      const issuedNsms = await request(app)
        .post('/api/v1/central-control/registry/systems/gbs-nsms/credentials')
        .set('Authorization', `Bearer ${ownerToken}`)
        .send({ serviceIdentity: 'svc-nsms-external-phase66', expiresDays: 365 });
      expect(issuedNsms.status).toBe(201);
      createdCredentialIds.push(issuedNsms.body.credential.id);
    }

    // Create a dedicated isolated operational Layer B tenant in public.tenants for live command tests
    const randHex = crypto.randomBytes(3).toString('hex').toUpperCase();
    testTenantCode = `P66-${randHex}`;
    const tRes = await query(
      `INSERT INTO tenants (tenant_uid, tenant_code, institution_uid, subscription_uid, name, status, is_demo_sandbox)
       VALUES ($1, $2, $3, $4, $5, 'ACTIVE_PAID', FALSE)
       RETURNING id`,
      [`TEN-P66-${randHex}`, testTenantCode, `INS-P66-${randHex}`, `SUB-P66-${randHex}`, 'Phase 66 Verified Workshop Ltd']
    );
    testTenantId = tRes.rows[0].id;
  });

  afterAll(async () => {
    if (testTenantId) {
      await query('DELETE FROM tenants WHERE id = $1', [testTenantId]).catch(() => {});
    }
    if (createdNonces.length > 0) {
      await query('DELETE FROM cde_command_nonces WHERE nonce = ANY($1::text[])', [createdNonces]).catch(() => {});
    }
    if (createdCredentialIds.length > 0) {
      await query('DELETE FROM cde_system_credentials WHERE id = ANY($1::uuid[])', [createdCredentialIds]).catch(() => {});
    }
    await closePool();
  });

  test('Exposes secret-free Layer B Integration Adapter manifest and zero-automatic-trust per-product integration plan', async () => {
    const manifestRes = await request(app).get('/api/v1/integration-adapter/manifest');
    expect(manifestRes.status).toBe(200);
    expect(manifestRes.body.success).toBe(true);
    expect(manifestRes.body.adapter.systemId).toBe('gbs-motor-vehicle-system');
    expect(manifestRes.body.adapter.layerSeparation).toBe('LAYER_B_INDEPENDENT_OPERATIONAL_PRODUCT');
    expect(manifestRes.body.adapter.zeroAutomaticTrust).toBe(true);
    expect(manifestRes.body.adapter.operationalTablesUntouchedByLayerA).toBe(true);
    expect(JSON.stringify(manifestRes.body)).not.toContain(uimdesSigningSecret);

    const planRes = await request(app)
      .get('/api/v1/central-control/registry/integration-plan')
      .set('Authorization', `Bearer ${ownerToken}`);
    expect(planRes.status).toBe(200);
    expect(planRes.body.totalProducts).toBeGreaterThanOrEqual(7);

    const uimdesEntry = planRes.body.products.find((p) => p.systemId === 'gbs-motor-vehicle-system');
    const nsmsEntry = planRes.body.products.find((p) => p.systemId === 'gbs-nsms');
    expect(uimdesEntry).toBeTruthy();
    expect(uimdesEntry.adapterDeploymentMode).toBe('IN_REPO_LAYER_B_ADAPTER_INSTALLED');
    expect(uimdesEntry.zeroAutomaticTrustEnforced).toBe(true);

    expect(nsmsEntry).toBeTruthy();
    expect(nsmsEntry.adapterDeploymentMode).toBe('EXTERNAL_REPOSITORY_SEPARATE_SERVICE');
    expect(nsmsEntry.integrationReadiness).toBe('AWAITING_EXTERNAL_ADAPTER_AND_VERIFICATION');
    expect(nsmsEntry.zeroAutomaticTrustEnforced).toBe(true);
  });

  test('Rejects unsigned, forged-signature, wrong-system, expired, arbitrary-SQL, and unauthorized Layer B adapter commands', async () => {
    // 1. Unsigned command -> 400
    const unsigned = await request(app)
      .post('/api/v1/integration-adapter/commands/receive')
      .send({ envelope: { operation: 'LOCK' } });
    expect(unsigned.status).toBe(400);
    expect(unsigned.body.error.code).toBe('UNSIGNED_COMMAND_REJECTED');

    // 2. Forged signature -> 403
    const forged = buildSignedEnvelope('wrong-signing-secret-00000', {
      developerId: ownerDevId,
      tenantId: testTenantId,
      operation: 'LOCK'
    });
    const forgedRes = await request(app)
      .post('/api/v1/integration-adapter/commands/receive')
      .send(forged);
    expect(forgedRes.status).toBe(403);
    expect(forgedRes.body.error.code).toBe('INVALID_COMMAND_SIGNATURE');

    // 3. Wrong systemId -> 403
    const wrongSys = buildSignedEnvelope(uimdesSigningSecret, {
      developerId: ownerDevId,
      systemId: 'gbs-nsms',
      tenantId: testTenantId,
      operation: 'LOCK'
    });
    const wrongSysRes = await request(app)
      .post('/api/v1/integration-adapter/commands/receive')
      .send(wrongSys);
    expect(wrongSysRes.status).toBe(403);
    expect(wrongSysRes.body.error.code).toBe('SYSTEM_ID_MISMATCH');

    // 4. Expired command -> 410
    const expired = buildSignedEnvelope(uimdesSigningSecret, {
      developerId: ownerDevId,
      tenantId: testTenantId,
      operation: 'LOCK',
      expiresAt: new Date(Date.now() - 60 * 1000).toISOString()
    });
    const expiredRes = await request(app)
      .post('/api/v1/integration-adapter/commands/receive')
      .send(expired);
    expect(expiredRes.status).toBe(410);
    expect(expiredRes.body.error.code).toBe('COMMAND_EXPIRED');

    // 5. Arbitrary SQL payload -> 400
    const sqlAttempt = buildSignedEnvelope(uimdesSigningSecret, {
      developerId: ownerDevId,
      tenantId: testTenantId,
      operation: 'LOCK',
      payload: { rawSql: 'DROP TABLE tenants;' }
    });
    const sqlRes = await request(app)
      .post('/api/v1/integration-adapter/commands/receive')
      .send(sqlAttempt);
    expect(sqlRes.status).toBe(400);
    expect(sqlRes.body.error.code).toBe('ARBITRARY_SQL_FORBIDDEN');

    // 6. Unauthorized operation -> 403
    const badOp = buildSignedEnvelope(uimdesSigningSecret, {
      developerId: ownerDevId,
      tenantId: testTenantId,
      operation: 'BYPASS_TENANT_DB'
    });
    const badOpRes = await request(app)
      .post('/api/v1/integration-adapter/commands/receive')
      .send(badOp);
    expect(badOpRes.status).toBe(403);
    expect(badOpRes.body.error.code).toBe('UNAUTHORIZED_LAYER_B_OPERATION');
  });

  test('Executes genuine signed verification handshake for gbs-motor-vehicle-system and truthfully reports unverified external products', async () => {
    const localHandshake = await request(app)
      .post('/api/v1/central-control/registry/systems/gbs-motor-vehicle-system/verify-handshake')
      .set('Authorization', `Bearer ${ownerToken}`);
    expect(localHandshake.status).toBe(200);
    expect(localHandshake.body.verified).toBe(true);
    expect(localHandshake.body.mode).toBe('LIVE_SIGNED_LAYER_B_HANDSHAKE');
    expect(localHandshake.body.handshakeResult.handshakeVerified).toBe(true);
    expect(localHandshake.body.handshakeResult.operationalDatabaseConnected).toBe(true);

    // External product MUST NOT fabricate a passing handshake
    const externalHandshake = await request(app)
      .post('/api/v1/central-control/registry/systems/gbs-nsms/verify-handshake')
      .set('Authorization', `Bearer ${ownerToken}`);
    expect(externalHandshake.status).toBe(200);
    expect(externalHandshake.body.verified).toBe(false);
    expect(externalHandshake.body.status).toBe('AWAITING_EXTERNAL_ADAPTER_INSTALLATION');
    expect(externalHandshake.body.sdkManifest.systemId).toBe('gbs-nsms');
  });

  test('Executes signed Layer B tenant lifecycle transitions (LOCK, replay block, UNLOCK, state-machine guard, SUSPEND, REACTIVATE, RENEW, SYNC) with immutable audit', async () => {
    // 1. LOCK tenant (ACTIVE -> LOCKED)
    const lockCmd = buildSignedEnvelope(uimdesSigningSecret, {
      developerId: ownerDevId,
      tenantId: testTenantId,
      operation: 'LOCK'
    });
    createdNonces.push(lockCmd.envelope.nonce);
    const lockRes = await request(app)
      .post('/api/v1/integration-adapter/commands/receive')
      .send(lockCmd);
    expect(lockRes.status).toBe(200);
    expect(lockRes.body.result.previousState).toBe('ACTIVE_PAID');
    expect(lockRes.body.result.newState).toBe('LOCKED');

    const dbLocked = await query('SELECT status, is_locked FROM tenants WHERE id = $1', [testTenantId]);
    expect(dbLocked.rows[0].status).toBe('LOCKED');
    expect(dbLocked.rows[0].is_locked).toBe(true);

    // 2. Replay exact same signed LOCK command -> 409 REPLAYED_COMMAND_REJECTED
    const replayRes = await request(app)
      .post('/api/v1/integration-adapter/commands/receive')
      .send(lockCmd);
    expect(replayRes.status).toBe(409);
    expect(replayRes.body.error.code).toBe('REPLAYED_COMMAND_REJECTED');

    // 3. UNLOCK tenant (LOCKED -> ACTIVE_PAID)
    const unlockCmd = buildSignedEnvelope(uimdesSigningSecret, {
      developerId: ownerDevId,
      tenantId: testTenantId,
      operation: 'UNLOCK'
    });
    createdNonces.push(unlockCmd.envelope.nonce);
    const unlockRes = await request(app)
      .post('/api/v1/integration-adapter/commands/receive')
      .send(unlockCmd);
    expect(unlockRes.status).toBe(200);
    expect(unlockRes.body.result.previousState).toBe('LOCKED');
    expect(unlockRes.body.result.newState).toBe('ACTIVE_PAID');

    // 4. Layer B local policy guard: UNLOCK on already ACTIVE_PAID tenant -> 409 LAYER_B_POLICY_VIOLATION
    const invalidUnlock = buildSignedEnvelope(uimdesSigningSecret, {
      developerId: ownerDevId,
      tenantId: testTenantId,
      operation: 'UNLOCK'
    });
    createdNonces.push(invalidUnlock.envelope.nonce);
    const invalidUnlockRes = await request(app)
      .post('/api/v1/integration-adapter/commands/receive')
      .send(invalidUnlock);
    expect(invalidUnlockRes.status).toBe(409);
    expect(invalidUnlockRes.body.error.code).toBe('LAYER_B_POLICY_VIOLATION');

    // 5. SUSPEND -> REACTIVATE -> RENEW -> REVOKE_SESSION -> TENANT_STATUS_SYNC
    for (const [op, expectedStatus, payload] of [
      ['SUSPEND', 'SUSPENDED', {}],
      ['REACTIVATE', 'ACTIVE_PAID', {}],
      ['RENEW', 'ACTIVE_PAID', { validDays: 180 }],
      ['REVOKE_SESSION', 'ACTIVE_PAID', {}]
    ]) {
      const cmd = buildSignedEnvelope(uimdesSigningSecret, {
        developerId: ownerDevId,
        tenantId: testTenantId,
        operation: op,
        payload
      });
      createdNonces.push(cmd.envelope.nonce);
      const res = await request(app)
        .post('/api/v1/integration-adapter/commands/receive')
        .send(cmd);
      expect(res.status).toBe(200);
      expect(res.body.result.newState).toBe(expectedStatus);
    }

    const syncCmd = buildSignedEnvelope(uimdesSigningSecret, {
      developerId: ownerDevId,
      tenantId: testTenantId,
      operation: 'TENANT_STATUS_SYNC'
    });
    createdNonces.push(syncCmd.envelope.nonce);
    const syncRes = await request(app)
      .post('/api/v1/integration-adapter/tenants/sync-status')
      .send(syncCmd);
    expect(syncRes.status).toBe(200);
    expect(syncRes.body.tenantStatus.tenantCode).toBe(testTenantCode);
    expect(syncRes.body.tenantStatus.status).toBe('ACTIVE_PAID');

    // 6. Verify immutable audit ledger captured Layer B execution events
    const auditRes = await query(
      `SELECT operation, command_uid FROM cde_immutable_audit_ledger
       WHERE command_uid = $1 LIMIT 1`,
      [lockCmd.envelope.commandId]
    );
    expect(auditRes.rows.length).toBe(1);
    expect(auditRes.rows[0].operation).toBe('LAYER_B_EXECUTED_LOCK');
  });
});
