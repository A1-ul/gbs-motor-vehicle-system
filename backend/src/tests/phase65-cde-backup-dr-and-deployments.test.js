'use strict';

process.env.NODE_ENV = 'test';

const crypto = require('crypto');
const request = require('supertest');
const { createApp } = require('../app');
const { query, closePool } = require('../config/database');
const { config } = require('../config/env');
const { migrateUp, seedReferenceCatalogs } = require('../../../scripts/run-migrations');
const { ensurePermanentDeveloperAccount } = require('../../../scripts/init-developer');

describe('Phase 65 — CDE Phase 17: Encrypted Backup Governance, Verified Restore Drills, RPO/RTO DR & Controlled Deployments', () => {
  const app = createApp();
  const DEV_EMAIL = config.developer.email;
  const DEV_PASS = config.developer.initialPassword;

  let ownerToken;
  let createdBackupUids = [];
  let createdReleaseUids = [];

  beforeAll(async () => {
    await migrateUp({ silent: true });
    await seedReferenceCatalogs({ silent: true });
    await ensurePermanentDeveloperAccount({ silent: true });

    const login = await request(app)
      .post('/api/v1/central-control/identity/login')
      .send({ email: DEV_EMAIL, password: DEV_PASS });
    expect(login.status).toBe(200);
    ownerToken = login.body.accessToken;
  });

  afterAll(async () => {
    if (createdBackupUids.length > 0) {
      await query('DELETE FROM cde_backup_governance_records WHERE backup_uid = ANY($1::text[])', [createdBackupUids]).catch(() => {});
    }
    if (createdReleaseUids.length > 0) {
      await query('DELETE FROM cde_controlled_deployments WHERE release_uid = ANY($1::text[])', [createdReleaseUids]).catch(() => {});
    }
    await closePool();
  });

  test('Enforces independent off-site backup credentials, requires cryptographic verification before claiming success, supports FULL+INCREMENTAL & RPO/RTO restore drills', async () => {
    const checksum = crypto.createHash('sha256').update('phase65-encrypted-backup-payload').digest('hex');

    // 1. Storing sole backup using same production credentials MUST fail (400)
    const badCred = await request(app)
      .post('/api/v1/central-control/dr/backups')
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({
        systemId: 'gbs-motor-vehicle-system',
        backupType: 'FULL',
        storageLocation: 'prod-local-disk',
        offsiteReplicaLocation: 'offsite-vault-eu-west',
        usesIndependentCredentials: false,
        sizeBytes: 1024000,
        sha256Checksum: checksum
      });
    expect(badCred.status).toBe(400);
    expect(badCred.body.error.code).toBe('INDEPENDENT_BACKUP_CREDENTIALS_REQUIRED');

    // 2. Register FULL AES-256-GCM encrypted backup -> starts in PENDING_VERIFICATION (claimedSuccess=false)
    const fullBkp = await request(app)
      .post('/api/v1/central-control/dr/backups')
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({
        systemId: 'gbs-motor-vehicle-system',
        backupType: 'FULL',
        storageLocation: 'neon-backup-branch-20261222',
        offsiteReplicaLocation: 's3://gbs-offsite-vault-independent/uimdes/20261222.enc',
        usesIndependentCredentials: true,
        sizeBytes: 2457600,
        sha256Checksum: checksum
      });
    expect(fullBkp.status).toBe(201);
    expect(fullBkp.body.claimedSuccess).toBe(false);
    expect(fullBkp.body.backup.verification_status).toBe('PENDING_VERIFICATION');
    const bkpUid = fullBkp.body.backup.backup_uid;
    createdBackupUids.push(bkpUid);

    // 3. Attempting restore drill on UNVERIFIED backup MUST fail (409)
    const unverifiedDrill = await request(app)
      .post('/api/v1/central-control/dr/restore-drills')
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({
        backupIdOrUid: bkpUid,
        drillType: 'SCRATCH_SCHEMA_DRILL',
        tablesVerifiedCount: 165,
        measuredRtoMinutes: 8,
        measuredRpoMinutes: 15
      });
    expect(unverifiedDrill.status).toBe(409);
    expect(unverifiedDrill.body.error.code).toBe('UNVERIFIED_BACKUP_RESTORE_FORBIDDEN');

    // 4. Verify with exact SHA-256 checksum -> VERIFIED_SUCCESS
    const verOk = await request(app)
      .post(`/api/v1/central-control/dr/backups/${bkpUid}/verify`)
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({ verifiedChecksum: checksum, verificationNotes: 'Off-site AES-256-GCM decrypt & SHA-256 verified' });
    expect(verOk.status).toBe(200);
    expect(verOk.body.backup.verification_status).toBe('VERIFIED_SUCCESS');

    // 5. Register INCREMENTAL backup referencing FULL baseBackupUid
    const incBkp = await request(app)
      .post('/api/v1/central-control/dr/backups')
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({
        systemId: 'gbs-motor-vehicle-system',
        backupType: 'INCREMENTAL',
        baseBackupUid: bkpUid,
        storageLocation: 'neon-wal-inc-01',
        offsiteReplicaLocation: 's3://gbs-offsite-vault-independent/uimdes/inc-01.enc',
        usesIndependentCredentials: true,
        sizeBytes: 128000,
        sha256Checksum: crypto.createHash('sha256').update('inc-01').digest('hex')
      });
    expect(incBkp.status).toBe(201);
    createdBackupUids.push(incBkp.body.backup.backup_uid);

    // 6. Execute scratch-schema restore drill -> PASSED meeting RPO/RTO SLA
    const drillOk = await request(app)
      .post('/api/v1/central-control/dr/restore-drills')
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({
        backupIdOrUid: bkpUid,
        drillType: 'SCRATCH_SCHEMA_DRILL',
        checksumVerified: true,
        tablesVerifiedCount: 165,
        measuredRtoMinutes: 9.5,
        measuredRpoMinutes: 15
      });
    expect(drillOk.status).toBe(201);
    expect(drillOk.body.drill.outcome).toBe('PASSED');
    expect(drillOk.body.drill.meets_rto_sla).toBe(true);
    expect(drillOk.body.drill.meets_rpo_sla).toBe(true);

    // 7. Production recovery without Dual Approval MUST fail (403)
    const prodNoDual = await request(app)
      .post('/api/v1/central-control/dr/restore-drills')
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({
        backupIdOrUid: bkpUid,
        drillType: 'PRODUCTION_RECOVERY_AUTHORIZED',
        tablesVerifiedCount: 165,
        measuredRtoMinutes: 10,
        measuredRpoMinutes: 15
      });
    expect(prodNoDual.status).toBe(403);
    expect(prodNoDual.body.error.code).toBe('DUAL_APPROVAL_REQUIRED');
  });

  test('Enforces controlled staged deployments: blocks bulk multi-system pushes, blocks untested code & enforces approval, health-check & controlled rollback', async () => {
    // 1. Bulk push across all systems MUST be blocked (400)
    const bulkPush = await request(app)
      .post('/api/v1/central-control/dr/deployments')
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({
        targetAllSystems: true,
        versionTag: 'v9.9.9',
        gitCommitSha: 'abcdef123456',
        targetEnvironment: 'PRODUCTION',
        testsPassed: true,
        migrationValidated: true,
        rollbackPlanVerified: true
      });
    expect(bulkPush.status).toBe(400);
    expect(bulkPush.body.error.code).toBe('BULK_UNVERIFIED_PUSH_FORBIDDEN');

    // 2. Untested code deploy MUST be blocked (400)
    const untested = await request(app)
      .post('/api/v1/central-control/dr/deployments')
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({
        systemId: 'gbs-motor-vehicle-system',
        versionTag: 'v2.9.0-untested',
        gitCommitSha: '1122334455',
        targetEnvironment: 'PRODUCTION',
        testsPassed: false,
        migrationValidated: true,
        rollbackPlanVerified: true
      });
    expect(untested.status).toBe(400);
    expect(untested.body.error.code).toBe('UNTESTED_CODE_DEPLOY_FORBIDDEN');

    // 3. Valid PRODUCTION release -> PENDING_APPROVAL -> APPROVED_FOR_DEPLOY -> DEPLOYED_VERIFIED -> ROLLED_BACK
    const rel = await request(app)
      .post('/api/v1/central-control/dr/deployments')
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({
        systemId: 'gbs-motor-vehicle-system',
        versionTag: 'v3.17.0-cde',
        gitCommitSha: '2fb683a557fb',
        targetEnvironment: 'PRODUCTION',
        testsPassed: true,
        migrationValidated: true,
        rollbackPlanVerified: true,
        releaseNotes: 'Verified Phase 17 DR & Controlled Release build'
      });
    expect(rel.status).toBe(201);
    const relUid = rel.body.release.release_uid;
    createdReleaseUids.push(relUid);
    expect(rel.body.release.status).toBe('PENDING_APPROVAL');

    const appRel = await request(app)
      .post(`/api/v1/central-control/dr/deployments/${relUid}/approve`)
      .set('Authorization', `Bearer ${ownerToken}`);
    expect(appRel.status).toBe(200);
    expect(appRel.body.release.status).toBe('APPROVED_FOR_DEPLOY');

    const depRel = await request(app)
      .post(`/api/v1/central-control/dr/deployments/${relUid}/mark-deployed`)
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({ healthCheckPassed: true });
    expect(depRel.status).toBe(200);
    expect(depRel.body.release.status).toBe('DEPLOYED_VERIFIED');

    const rbRel = await request(app)
      .post(`/api/v1/central-control/dr/deployments/${relUid}/rollback`)
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({ rollbackReason: 'Scheduled rollback verification drill' });
    expect(rbRel.status).toBe(200);
    expect(rbRel.body.release.status).toBe('ROLLED_BACK');
  });
});
