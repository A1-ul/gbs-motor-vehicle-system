'use strict';

const crypto = require('crypto');
const { query } = require('../../config/database');
const registryService = require('../registry/cde-registry.service');
const auditService = require('../observability/cde-audit.service');

function httpError(statusCode, code, message, details = null) {
  const err = new Error(message);
  err.statusCode = statusCode;
  err.code = code;
  if (details) err.details = details;
  return err;
}

function generateReleaseUid() {
  const d = new Date();
  const stamp = `${d.getUTCFullYear()}${String(d.getUTCMonth() + 1).padStart(2, '0')}${String(d.getUTCDate()).padStart(2, '0')}`;
  return `REL-${stamp}-${crypto.randomBytes(3).toString('hex').toUpperCase()}`;
}

/**
 * Controlled Release Request.
 * NEVER allows deploying untested code or bulk auto-pushing unverified code into every GBS production system.
 */
async function createControlledRelease(actor, payload, { ipAddress = null } = {}) {
  if (payload.targetAllSystems === true) {
    throw httpError(
      400,
      'BULK_UNVERIFIED_PUSH_FORBIDDEN',
      'Controlled deployment policy: never automatically push code into every GBS production system at once. Target one verified system per release.'
    );
  }

  const env = String(payload.targetEnvironment || 'STAGING').toUpperCase();
  if ((env === 'STAGING' || env === 'PRODUCTION') && payload.testsPassed !== true) {
    throw httpError(400, 'UNTESTED_CODE_DEPLOY_FORBIDDEN', 'Cannot schedule a STAGING or PRODUCTION release with untested code (testsPassed=true required).');
  }
  if (env === 'PRODUCTION' && (payload.migrationValidated !== true || payload.rollbackPlanVerified !== true)) {
    throw httpError(
      400,
      'DEPLOYMENT_GATES_INCOMPLETE',
      'PRODUCTION deployment requires migrationValidated=true and rollbackPlanVerified=true.'
    );
  }

  const sys = await registryService.findSystemByCodeOrId(payload.systemId);
  if (!sys) throw httpError(404, 'REGISTERED_SYSTEM_NOT_FOUND', `GBS system ${payload.systemId} not found.`);

  const releaseUid = generateReleaseUid();
  const ins = await query(
    `INSERT INTO cde_controlled_deployments
      (release_uid, registered_system_id, version_tag, git_commit_sha, target_environment,
       tests_passed, migration_validated, rollback_plan_verified, status, requested_by, release_notes)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,'PENDING_APPROVAL',$9,$10)
     RETURNING *`,
    [
      releaseUid,
      sys.id,
      payload.versionTag.trim(),
      payload.gitCommitSha.trim(),
      env,
      Boolean(payload.testsPassed),
      Boolean(payload.migrationValidated),
      Boolean(payload.rollbackPlanVerified),
      actor.id,
      payload.releaseNotes || null
    ]
  );

  await auditService.appendImmutableAuditEntry({
    actorType: 'DEVELOPER',
    actorIdentityRef: actor.email,
    systemId: sys.system_id,
    operation: 'CONTROLLED_RELEASE_REQUESTED',
    newState: { releaseUid, versionTag: payload.versionTag, targetEnvironment: env, gitCommitSha: payload.gitCommitSha },
    result: 'SUCCESS',
    securityContext: { ipAddress }
  });

  return { release: ins.rows[0] };
}

async function approveControlledRelease(actor, releaseIdOrUid, { ipAddress = null } = {}) {
  if (actor.roleCode !== 'DEVELOPER_OWNER') {
    throw httpError(403, 'DEVELOPER_OWNER_REQUIRED', 'Only the Developer Owner may approve a controlled release.');
  }
  const val = String(releaseIdOrUid || '').trim();
  const isUuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(val);
  const upd = await query(
    `UPDATE cde_controlled_deployments
     SET status = 'APPROVED_FOR_DEPLOY', approved_by = $2, approved_at = NOW(), updated_at = NOW()
     WHERE ${isUuid ? 'id = $1' : 'release_uid = $1'} AND status = 'PENDING_APPROVAL'
     RETURNING *`,
    [val, actor.id]
  );
  if (upd.rowCount === 0) throw httpError(404, 'PENDING_RELEASE_NOT_FOUND', 'Pending controlled release not found.');

  await auditService.appendImmutableAuditEntry({
    actorType: 'DEVELOPER',
    actorIdentityRef: actor.email,
    operation: 'CONTROLLED_RELEASE_APPROVED',
    newState: { releaseUid: upd.rows[0].release_uid, status: 'APPROVED_FOR_DEPLOY' },
    result: 'SUCCESS',
    securityContext: { ipAddress }
  });

  return { release: upd.rows[0] };
}

async function markReleaseDeployed(actor, releaseIdOrUid, { healthCheckPassed = false }, { ipAddress = null } = {}) {
  if (healthCheckPassed !== true) {
    throw httpError(400, 'HEALTH_CHECK_REQUIRED', 'Cannot mark release DEPLOYED_VERIFIED without passing post-deploy healthCheckPassed=true.');
  }
  const val = String(releaseIdOrUid || '').trim();
  const isUuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(val);
  const upd = await query(
    `UPDATE cde_controlled_deployments
     SET status = 'DEPLOYED_VERIFIED', health_check_passed = TRUE, deployed_at = NOW(), updated_at = NOW()
     WHERE ${isUuid ? 'id = $1' : 'release_uid = $1'} AND status = 'APPROVED_FOR_DEPLOY'
     RETURNING *`,
    [val]
  );
  if (upd.rowCount === 0) throw httpError(409, 'RELEASE_APPROVAL_REQUIRED_FIRST', 'Release must be APPROVED_FOR_DEPLOY before marking deployed.');

  await auditService.appendImmutableAuditEntry({
    actorType: 'DEVELOPER',
    actorIdentityRef: actor.email,
    operation: 'CONTROLLED_RELEASE_DEPLOYED_VERIFIED',
    newState: { releaseUid: upd.rows[0].release_uid, versionTag: upd.rows[0].version_tag, healthCheckPassed: true },
    result: 'SUCCESS',
    securityContext: { ipAddress }
  });

  return { release: upd.rows[0] };
}

async function rollbackControlledRelease(actor, releaseIdOrUid, { rollbackReason }, { ipAddress = null } = {}) {
  const val = String(releaseIdOrUid || '').trim();
  const isUuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(val);
  const upd = await query(
    `UPDATE cde_controlled_deployments
     SET status = 'ROLLED_BACK', rolled_back_at = NOW(), rollback_reason = $2, updated_at = NOW()
     WHERE ${isUuid ? 'id = $1' : 'release_uid = $1'} AND status IN ('APPROVED_FOR_DEPLOY', 'DEPLOYED_VERIFIED')
     RETURNING *`,
    [val, rollbackReason.trim()]
  );
  if (upd.rowCount === 0) throw httpError(404, 'DEPLOYABLE_RELEASE_NOT_FOUND', 'Release not found or not eligible for rollback.');

  await auditService.appendImmutableAuditEntry({
    actorType: 'DEVELOPER',
    actorIdentityRef: actor.email,
    operation: 'CONTROLLED_RELEASE_ROLLED_BACK',
    newState: { releaseUid: upd.rows[0].release_uid, rollbackReason },
    result: 'SUCCESS',
    securityContext: { ipAddress }
  });

  return { release: upd.rows[0] };
}

async function listControlledReleases({ systemId = null, targetEnvironment = null } = {}) {
  const conds = [];
  const params = [];
  if (systemId) {
    params.push(String(systemId).toLowerCase());
    conds.push(`s.system_id = $${params.length}`);
  }
  if (targetEnvironment) {
    params.push(String(targetEnvironment).toUpperCase());
    conds.push(`d.target_environment = $${params.length}`);
  }
  const where = conds.length > 0 ? `WHERE ${conds.join(' AND ')}` : '';
  const res = await query(
    `SELECT d.*, s.system_id, s.system_name
     FROM cde_controlled_deployments d
     JOIN cde_registered_systems s ON s.id = d.registered_system_id
     ${where}
     ORDER BY d.created_at DESC
     LIMIT 100`,
    params
  );
  return res.rows;
}

module.exports = {
  createControlledRelease,
  approveControlledRelease,
  markReleaseDeployed,
  rollbackControlledRelease,
  listControlledReleases
};
