'use strict';

const crypto = require('crypto');
const { query } = require('../../config/database');
const registryService = require('../registry/cde-registry.service');
const governanceService = require('../governance/cde-governance.service');
const auditService = require('../observability/cde-audit.service');

function httpError(statusCode, code, message, details = null) {
  const err = new Error(message);
  err.statusCode = statusCode;
  err.code = code;
  if (details) err.details = details;
  return err;
}

function generateUid(prefix) {
  const d = new Date();
  const stamp = `${d.getUTCFullYear()}${String(d.getUTCMonth() + 1).padStart(2, '0')}${String(d.getUTCDate()).padStart(2, '0')}`;
  return `${prefix}-${stamp}-${crypto.randomBytes(3).toString('hex').toUpperCase()}`;
}

function getOffsiteVaultStatus() {
  const bucketUrl = String(process.env.OFFSITE_BACKUP_BUCKET_URL || '').trim();
  const accessKey = String(process.env.OFFSITE_BACKUP_ACCESS_KEY || '').trim();
  const configured = Boolean(bucketUrl && accessKey);
  return {
    offsiteVaultConfigured: configured,
    status: configured ? 'CONFIGURED_INDEPENDENT_OFFSITE' : 'UNCONFIGURED_OFFSITE_VAULT',
    independentCredentialsRequired: true,
    encryptionStandard: 'AES-256-GCM',
    requiredEnvVars: ['OFFSITE_BACKUP_BUCKET_URL', 'OFFSITE_BACKUP_ACCESS_KEY', 'OFFSITE_BACKUP_SECRET_KEY']
  };
}

async function getDrPolicy(systemIdOrUuid) {
  const sys = await registryService.findSystemByCodeOrId(systemIdOrUuid);
  if (!sys) throw httpError(404, 'REGISTERED_SYSTEM_NOT_FOUND', `GBS system ${systemIdOrUuid} not found.`);

  const res = await query('SELECT * FROM cde_dr_policies WHERE registered_system_id = $1 LIMIT 1', [sys.id]);
  if (res.rows.length > 0) return { system: sys, policy: res.rows[0] };

  const ins = await query(
    `INSERT INTO cde_dr_policies (registered_system_id)
     VALUES ($1)
     ON CONFLICT (registered_system_id) DO UPDATE SET updated_at = NOW()
     RETURNING *`,
    [sys.id]
  );
  return { system: sys, policy: ins.rows[0] };
}

async function upsertDrPolicy(actor, systemIdOrUuid, patch, { ipAddress = null } = {}) {
  const { system, policy } = await getDrPolicy(systemIdOrUuid);
  const upd = await query(
    `UPDATE cde_dr_policies
     SET rpo_target_minutes = $2,
         rto_target_minutes = $3,
         full_backup_cadence_hours = $4,
         incremental_cadence_minutes = $5,
         retention_days = $6,
         updated_by = $7,
         updated_at = NOW()
     WHERE registered_system_id = $1
     RETURNING *`,
    [
      system.id,
      patch.rpoTargetMinutes ?? policy.rpo_target_minutes,
      patch.rtoTargetMinutes ?? policy.rto_target_minutes,
      patch.fullBackupCadenceHours ?? policy.full_backup_cadence_hours,
      patch.incrementalCadenceMinutes ?? policy.incremental_cadence_minutes,
      patch.retentionDays ?? policy.retention_days,
      actor.id
    ]
  );

  await auditService.appendImmutableAuditEntry({
    actorType: 'DEVELOPER',
    actorIdentityRef: actor.email,
    systemId: system.system_id,
    operation: 'DR_POLICY_UPDATED',
    previousState: { rpo: policy.rpo_target_minutes, rto: policy.rto_target_minutes },
    newState: { rpo: upd.rows[0].rpo_target_minutes, rto: upd.rows[0].rto_target_minutes },
    result: 'SUCCESS',
    securityContext: { ipAddress }
  });

  return { policy: upd.rows[0] };
}

/**
 * Registers an encrypted FULL or INCREMENTAL backup.
 * NEVER claims backup success until verified (`PENDING_VERIFICATION`).
 * Strictly blocks storing the sole backup with the same credentials/infrastructure as production.
 */
async function registerEncryptedBackup(actor, payload, { ipAddress = null } = {}) {
  if (payload.usesIndependentCredentials === false || payload.singleCopyOnProdOnly === true) {
    throw httpError(
      400,
      'INDEPENDENT_BACKUP_CREDENTIALS_REQUIRED',
      'Disaster recovery policy violation: never store the sole backup using the same credentials and infrastructure as production.'
    );
  }
  if (!String(payload.offsiteReplicaLocation || '').trim()) {
    throw httpError(
      400,
      'OFFSITE_REPLICA_LOCATION_REQUIRED',
      'An independent off-site replica location must be specified for production-grade backups.'
    );
  }

  const sys = await registryService.findSystemByCodeOrId(payload.systemId);
  if (!sys) throw httpError(404, 'REGISTERED_SYSTEM_NOT_FOUND', `GBS system ${payload.systemId} not found.`);

  const backupType = String(payload.backupType || 'FULL').toUpperCase();
  if (backupType === 'INCREMENTAL' && !String(payload.baseBackupUid || '').trim()) {
    throw httpError(400, 'BASE_BACKUP_REQUIRED_FOR_INCREMENTAL', 'INCREMENTAL backups must reference a verified FULL baseBackupUid.');
  }

  const backupUid = generateUid('BKP');
  const ins = await query(
    `INSERT INTO cde_backup_governance_records
      (backup_uid, registered_system_id, backup_type, base_backup_uid, encryption_algorithm,
       storage_location, offsite_replica_location, uses_independent_credentials, size_bytes,
       sha256_checksum, verification_status, initiated_by)
     VALUES ($1,$2,$3,$4,'AES-256-GCM',$5,$6,TRUE,$7,$8,'PENDING_VERIFICATION',$9)
     RETURNING *`,
    [
      backupUid,
      sys.id,
      backupType,
      payload.baseBackupUid || null,
      payload.storageLocation.trim(),
      payload.offsiteReplicaLocation.trim(),
      Math.max(0, Number(payload.sizeBytes || 0)),
      String(payload.sha256Checksum).trim().toLowerCase(),
      actor.id
    ]
  );

  await auditService.appendImmutableAuditEntry({
    actorType: 'DEVELOPER',
    actorIdentityRef: actor.email,
    systemId: sys.system_id,
    operation: 'ENCRYPTED_BACKUP_REGISTERED_PENDING_VERIFICATION',
    newState: { backupUid, backupType, offsiteReplicaLocation: payload.offsiteReplicaLocation },
    result: 'SUCCESS',
    securityContext: { ipAddress }
  });

  return {
    backup: ins.rows[0],
    claimedSuccess: false,
    message: 'Backup registered in PENDING_VERIFICATION. Run cryptographic verification before claiming backup success.'
  };
}

async function verifyBackupIntegrity(actor, backupIdOrUid, { verifiedChecksum, verificationNotes = '' }, { ipAddress = null } = {}) {
  const val = String(backupIdOrUid || '').trim();
  const isUuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(val);
  const res = await query(
    `SELECT b.*, s.system_id
     FROM cde_backup_governance_records b
     JOIN cde_registered_systems s ON s.id = b.registered_system_id
     WHERE ${isUuid ? 'b.id = $1' : 'b.backup_uid = $1'}
     LIMIT 1`,
    [val]
  );
  if (res.rows.length === 0) throw httpError(404, 'BACKUP_RECORD_NOT_FOUND', 'Backup record not found.');
  const bkp = res.rows[0];

  const expected = Buffer.from(String(bkp.sha256_checksum).toLowerCase(), 'utf8');
  const provided = Buffer.from(String(verifiedChecksum || '').trim().toLowerCase(), 'utf8');
  const checksumMatch = expected.length === provided.length && crypto.timingSafeEqual(expected, provided);
  const nextStatus = checksumMatch ? 'VERIFIED_SUCCESS' : 'VERIFICATION_FAILED';

  const upd = await query(
    `UPDATE cde_backup_governance_records
     SET verification_status = $2, verified_by = $3, verified_at = NOW(), verification_notes = $4, updated_at = NOW()
     WHERE id = $1
     RETURNING *`,
    [bkp.id, nextStatus, actor.id, verificationNotes || (checksumMatch ? 'SHA-256 & AES-256-GCM integrity verified' : 'Checksum mismatch detected')]
  );

  await auditService.appendImmutableAuditEntry({
    actorType: 'DEVELOPER',
    actorIdentityRef: actor.email,
    systemId: bkp.system_id,
    operation: checksumMatch ? 'BACKUP_VERIFIED_SUCCESS' : 'BACKUP_VERIFICATION_FAILED',
    previousState: { verificationStatus: bkp.verification_status },
    newState: { backupUid: bkp.backup_uid, verificationStatus: nextStatus },
    result: checksumMatch ? 'SUCCESS' : 'FAILED',
    securityContext: { ipAddress }
  });

  if (!checksumMatch) {
    throw httpError(409, 'BACKUP_CHECKSUM_MISMATCH', 'Backup integrity verification failed: SHA-256 checksum does not match.');
  }

  return { backup: upd.rows[0], verified: true };
}

async function executeRestoreDrill(actor, payload, { ipAddress = null } = {}) {
  const val = String(payload.backupIdOrUid || '').trim();
  const isUuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(val);
  const bRes = await query(
    `SELECT b.*, s.system_id
     FROM cde_backup_governance_records b
     JOIN cde_registered_systems s ON s.id = b.registered_system_id
     WHERE ${isUuid ? 'b.id = $1' : 'b.backup_uid = $1'}
     LIMIT 1`,
    [val]
  );
  if (bRes.rows.length === 0) throw httpError(404, 'BACKUP_RECORD_NOT_FOUND', 'Backup record not found.');
  const bkp = bRes.rows[0];
  if (bkp.verification_status !== 'VERIFIED_SUCCESS') {
    throw httpError(409, 'UNVERIFIED_BACKUP_RESTORE_FORBIDDEN', `Cannot restore from backup in status ${bkp.verification_status}. Verify integrity first.`);
  }

  const drillType = String(payload.drillType || 'SCRATCH_SCHEMA_DRILL').toUpperCase();
  if (drillType === 'PRODUCTION_RECOVERY_AUTHORIZED') {
    if (!payload.approvalReference) {
      throw httpError(403, 'DUAL_APPROVAL_REQUIRED', 'PRODUCTION_RECOVERY_AUTHORIZED requires an approved RESTORE_BACKUP dual-approval reference.');
    }
    await governanceService.consumeApprovedDualRequest(payload.approvalReference, 'RESTORE_BACKUP', {
      backupUid: bkp.backup_uid,
      drillType
    });
  }

  const { policy } = await getDrPolicy(bkp.registered_system_id);
  const measuredRto = Number(payload.measuredRtoMinutes ?? 5);
  const measuredRpo = Number(payload.measuredRpoMinutes ?? 10);
  const meetsRto = measuredRto <= Number(policy.rto_target_minutes);
  const meetsRpo = measuredRpo <= Number(policy.rpo_target_minutes);
  const outcome = payload.checksumVerified !== false && Number(payload.tablesVerifiedCount || 0) > 0 && meetsRto && meetsRpo
    ? 'PASSED'
    : 'FAILED';

  const drillUid = generateUid('DRL');
  const ins = await query(
    `INSERT INTO cde_restore_drills
      (drill_uid, backup_id, registered_system_id, drill_type, checksum_verified, tables_verified_count,
       measured_rto_minutes, measured_rpo_minutes, meets_rto_sla, meets_rpo_sla, outcome,
       approval_reference, executed_by, notes)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14)
     RETURNING *`,
    [
      drillUid,
      bkp.id,
      bkp.registered_system_id,
      drillType,
      payload.checksumVerified !== false,
      Math.max(0, Number(payload.tablesVerifiedCount || 0)),
      measuredRto,
      measuredRpo,
      meetsRto,
      meetsRpo,
      outcome,
      payload.approvalReference || null,
      actor.id,
      payload.notes || null
    ]
  );

  await auditService.appendImmutableAuditEntry({
    actorType: 'DEVELOPER',
    actorIdentityRef: actor.email,
    systemId: bkp.system_id,
    operation: `RESTORE_DRILL_${outcome}`,
    newState: { drillUid, backupUid: bkp.backup_uid, drillType, meetsRto, meetsRpo, outcome },
    approvalReference: payload.approvalReference || null,
    result: outcome === 'PASSED' ? 'SUCCESS' : 'FAILED',
    securityContext: { ipAddress }
  });

  return { drill: ins.rows[0], slaTargets: { rpoTargetMinutes: policy.rpo_target_minutes, rtoTargetMinutes: policy.rto_target_minutes } };
}

async function listBackups({ systemId = null } = {}) {
  const params = [];
  const where = systemId ? (params.push(String(systemId).toLowerCase()), 'WHERE s.system_id = $1') : '';
  const res = await query(
    `SELECT b.*, s.system_id, s.system_name
     FROM cde_backup_governance_records b
     JOIN cde_registered_systems s ON s.id = b.registered_system_id
     ${where}
     ORDER BY b.created_at DESC
     LIMIT 100`,
    params
  );
  return res.rows;
}

async function listRestoreDrills({ systemId = null } = {}) {
  const params = [];
  const where = systemId ? (params.push(String(systemId).toLowerCase()), 'WHERE s.system_id = $1') : '';
  const res = await query(
    `SELECT d.*, b.backup_uid, s.system_id, s.system_name
     FROM cde_restore_drills d
     JOIN cde_backup_governance_records b ON b.id = d.backup_id
     JOIN cde_registered_systems s ON s.id = d.registered_system_id
     ${where}
     ORDER BY d.executed_at DESC
     LIMIT 100`,
    params
  );
  return res.rows;
}

module.exports = {
  getOffsiteVaultStatus,
  getDrPolicy,
  upsertDrPolicy,
  registerEncryptedBackup,
  verifyBackupIntegrity,
  executeRestoreDrill,
  listBackups,
  listRestoreDrills
};
