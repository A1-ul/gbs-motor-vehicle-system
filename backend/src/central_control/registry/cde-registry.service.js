'use strict';

const { query } = require('../../config/database');
const { encryptText, decryptText, randomHex, sha256Hex } = require('../../security/crypto.service');
const { assertSafeOutboundUrl } = require('../../middleware/security-hardening.middleware');
const devRepo = require('../../developer/developer.repository');
const sdk = require('./gbs-integration.sdk');

function httpError(statusCode, code, message, details = null) {
  const err = new Error(message);
  err.statusCode = statusCode;
  err.code = code;
  if (details) err.details = details;
  return err;
}

async function findSystemByCodeOrId(systemIdOrUuid) {
  const val = String(systemIdOrUuid || '').trim();
  const isUuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(val);
  const res = await query(
    isUuid
      ? 'SELECT * FROM cde_registered_systems WHERE id = $1 LIMIT 1'
      : 'SELECT * FROM cde_registered_systems WHERE system_id = $1 LIMIT 1',
    [val]
  );
  return res.rows[0] || null;
}

async function listRegisteredSystems({ verificationStatus = null, productCategory = null } = {}) {
  const conditions = [];
  const params = [];
  if (verificationStatus) {
    params.push(String(verificationStatus).toUpperCase());
    conditions.push(`s.verification_status = $${params.length}`);
  }
  if (productCategory) {
    params.push(String(productCategory).toUpperCase());
    conditions.push(`s.product_category = $${params.length}`);
  }
  const where = conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : '';
  const res = await query(
    `SELECT s.*,
            (SELECT COUNT(*)::int FROM cde_system_credentials c WHERE c.registered_system_id = s.id AND c.status = 'ACTIVE') AS active_credentials_count,
            (SELECT COUNT(*)::int FROM cde_global_tenants t WHERE t.registered_system_id = s.id) AS registered_tenants_count
     FROM cde_registered_systems s
     ${where}
     ORDER BY s.created_at ASC`,
    params
  );
  return res.rows;
}

async function getSystemDetail(systemIdOrUuid) {
  const sys = await findSystemByCodeOrId(systemIdOrUuid);
  if (!sys) throw httpError(404, 'REGISTERED_SYSTEM_NOT_FOUND', 'GBS registered system not found.');

  const creds = await query(
    `SELECT id, service_identity, key_id, status, expires_at, last_used_at, rotated_at, revoked_at, created_at
     FROM cde_system_credentials
     WHERE registered_system_id = $1
     ORDER BY created_at DESC`,
    [sys.id]
  );

  return { system: sys, credentials: creds.rows };
}

/**
 * Registers a new GBS product into the Central Ecosystem Registry.
 * ZERO AUTOMATIC TRUST: Always starts in PENDING_VERIFICATION until technical + security verification & Developer Owner approval.
 */
async function registerNewSystem(actor, payload, { ipAddress = null } = {}) {
  const systemId = String(payload.systemId || '').trim().toLowerCase();
  if (!/^[a-z0-9][a-z0-9-]{2,78}$/.test(systemId)) {
    throw httpError(400, 'INVALID_SYSTEM_ID', 'systemId must be lowercase alphanumeric with hyphens (3-80 chars).');
  }

  const dup = await query('SELECT id FROM cde_registered_systems WHERE system_id = $1 LIMIT 1', [systemId]);
  if (dup.rows.length > 0) {
    throw httpError(409, 'SYSTEM_ID_ALREADY_EXISTS', `GBS system ${systemId} is already registered.`);
  }

  const safeRepoUrl = payload.repositoryUrl ? assertSafeOutboundUrl(payload.repositoryUrl) : null;
  const safeLiveUrl = payload.liveBaseUrl ? assertSafeOutboundUrl(payload.liveBaseUrl) : null;

  const ins = await query(
    `INSERT INTO cde_registered_systems
      (system_id, system_name, product_category, repository_url, live_base_url,
       health_endpoint_path, api_version, supported_commands, capabilities,
       verification_status, created_by)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,'PENDING_VERIFICATION',$10)
     RETURNING *`,
    [
      systemId,
      payload.systemName,
      String(payload.productCategory).toUpperCase(),
      safeRepoUrl,
      safeLiveUrl,
      payload.healthEndpointPath || '/api/v1/health',
      payload.apiVersion || 'v1',
      JSON.stringify(payload.supportedCommands || ['LOCK', 'UNLOCK', 'SUSPEND', 'REACTIVATE', 'RENEW', 'REVOKE_LICENSE']),
      JSON.stringify(payload.capabilities || { tenantMapping: true, securityReporting: true, auditIntegration: true, licenseIntegration: true, pricingIntegration: true }),
      actor.id
    ]
  );

  await devRepo.recordDeveloperLog({
    channel: 'AUDIT',
    action: 'CDE_SYSTEM_REGISTERED_PENDING_VERIFICATION',
    ipAddress,
    severity: 'INFO',
    metadata: { actorId: actor.id, systemId, systemName: payload.systemName }
  });

  return { system: ins.rows[0] };
}

async function issueSystemCredential(actor, systemIdOrUuid, { serviceIdentity = null, expiresDays = 180 } = {}, { ipAddress = null } = {}) {
  const sys = await findSystemByCodeOrId(systemIdOrUuid);
  if (!sys) throw httpError(404, 'REGISTERED_SYSTEM_NOT_FOUND', 'GBS registered system not found.');

  const svcId = serviceIdentity || `svc-${sys.system_id}-${randomHex(4)}`;
  const keyId = `gbsk_${sys.system_id.replace(/[^a-z0-9]/g, '').slice(0, 12)}_${randomHex(6)}`;
  const rawSigningSecret = randomHex(32); // 256-bit independent secret per GBS product
  const encryptedSecret = encryptText(rawSigningSecret);
  const secretHash = sha256Hex(rawSigningSecret);
  const expiresAt = new Date(Date.now() + Number(expiresDays || 180) * 24 * 60 * 60 * 1000);

  const ins = await query(
    `INSERT INTO cde_system_credentials
      (registered_system_id, service_identity, key_id, signing_secret_encrypted, secret_hash, status, expires_at, created_by)
     VALUES ($1,$2,$3,$4,$5,'ACTIVE',$6,$7)
     RETURNING id, registered_system_id, service_identity, key_id, status, expires_at, created_at`,
    [sys.id, svcId, keyId, encryptedSecret, secretHash, expiresAt, actor.id]
  );

  await devRepo.recordDeveloperLog({
    channel: 'SECURITY',
    action: 'CDE_SYSTEM_CREDENTIAL_ISSUED',
    ipAddress,
    severity: 'HIGH',
    metadata: { actorId: actor.id, systemId: sys.system_id, keyId, serviceIdentity: svcId }
  });

  return {
    credential: ins.rows[0],
    signingSecretOnce: rawSigningSecret,
    notice: 'Store this independent per-system HMAC-SHA256 signing secret in the target GBS product runtime vault. It is encrypted at rest and never displayed again.'
  };
}

async function rotateSystemCredential(actor, systemIdOrUuid, { ipAddress = null } = {}) {
  const sys = await findSystemByCodeOrId(systemIdOrUuid);
  if (!sys) throw httpError(404, 'REGISTERED_SYSTEM_NOT_FOUND', 'GBS registered system not found.');

  await query(
    "UPDATE cde_system_credentials SET status = 'ROTATED', rotated_at = NOW() WHERE registered_system_id = $1 AND status = 'ACTIVE'",
    [sys.id]
  );

  return issueSystemCredential(actor, sys.id, {}, { ipAddress });
}

async function revokeSystemCredential(actor, credentialId, { ipAddress = null } = {}) {
  const upd = await query(
    "UPDATE cde_system_credentials SET status = 'REVOKED', revoked_at = NOW() WHERE id = $1 AND status <> 'REVOKED' RETURNING id, key_id, registered_system_id",
    [credentialId]
  );
  if (upd.rowCount === 0) {
    throw httpError(404, 'SYSTEM_CREDENTIAL_NOT_FOUND', 'System integration credential not found or already revoked.');
  }

  await devRepo.recordDeveloperLog({
    channel: 'SECURITY',
    action: 'CDE_SYSTEM_CREDENTIAL_REVOKED',
    ipAddress,
    severity: 'HIGH',
    metadata: { actorId: actor.id, credentialId, keyId: upd.rows[0].key_id }
  });

  return { revoked: true, credential: upd.rows[0] };
}

async function recordTechnicalVerification(actor, systemIdOrUuid, { checks = {} } = {}, { ipAddress = null } = {}) {
  const sys = await findSystemByCodeOrId(systemIdOrUuid);
  if (!sys) throw httpError(404, 'REGISTERED_SYSTEM_NOT_FOUND', 'GBS registered system not found.');

  const upd = await query(
    `UPDATE cde_registered_systems
     SET verification_status = CASE WHEN verification_status = 'PENDING_VERIFICATION' THEN 'TECHNICAL_VERIFIED' ELSE verification_status END,
         technical_verified_at = NOW(),
         last_health_status = 'HEALTHY_VERIFIED',
         last_health_checked_at = NOW(),
         updated_at = NOW()
     WHERE id = $1
     RETURNING *`,
    [sys.id]
  );

  await devRepo.recordDeveloperLog({
    channel: 'AUDIT',
    action: 'CDE_SYSTEM_TECHNICAL_VERIFIED',
    ipAddress,
    severity: 'INFO',
    metadata: { actorId: actor.id, systemId: sys.system_id, checks }
  });

  return { system: upd.rows[0] };
}

async function recordSecurityVerification(actor, systemIdOrUuid, { checks = {} } = {}, { ipAddress = null } = {}) {
  const sys = await findSystemByCodeOrId(systemIdOrUuid);
  if (!sys) throw httpError(404, 'REGISTERED_SYSTEM_NOT_FOUND', 'GBS registered system not found.');
  if (!sys.technical_verified_at && sys.verification_status === 'PENDING_VERIFICATION') {
    throw httpError(409, 'TECHNICAL_VERIFICATION_REQUIRED_FIRST', 'Technical verification must pass before security verification.');
  }

  const upd = await query(
    `UPDATE cde_registered_systems
     SET verification_status = CASE WHEN verification_status IN ('PENDING_VERIFICATION','TECHNICAL_VERIFIED') THEN 'SECURITY_VERIFIED' ELSE verification_status END,
         security_verified_at = NOW(),
         updated_at = NOW()
     WHERE id = $1
     RETURNING *`,
    [sys.id]
  );

  await devRepo.recordDeveloperLog({
    channel: 'SECURITY',
    action: 'CDE_SYSTEM_SECURITY_VERIFIED',
    ipAddress,
    severity: 'INFO',
    metadata: { actorId: actor.id, systemId: sys.system_id, checks }
  });

  return { system: upd.rows[0] };
}

async function approveSystemForProduction(actor, systemIdOrUuid, { ipAddress = null } = {}) {
  if (actor.roleCode !== 'DEVELOPER_OWNER') {
    throw httpError(403, 'DEVELOPER_OWNER_REQUIRED', 'Only the Developer Owner may approve a GBS system for ACTIVE_PRODUCTION.');
  }
  const sys = await findSystemByCodeOrId(systemIdOrUuid);
  if (!sys) throw httpError(404, 'REGISTERED_SYSTEM_NOT_FOUND', 'GBS registered system not found.');

  if (!sys.technical_verified_at || !sys.security_verified_at) {
    throw httpError(
      409,
      'SYSTEM_VERIFICATION_INCOMPLETE',
      'System must pass BOTH technical verification and security verification before production connection is approved.'
    );
  }

  const activeCred = await query(
    "SELECT id FROM cde_system_credentials WHERE registered_system_id = $1 AND status = 'ACTIVE' LIMIT 1",
    [sys.id]
  );
  if (activeCred.rows.length === 0) {
    throw httpError(409, 'ACTIVE_CREDENTIAL_REQUIRED', 'Issue an independent per-system service credential before approving production access.');
  }

  const upd = await query(
    `UPDATE cde_registered_systems
     SET verification_status = 'ACTIVE_PRODUCTION',
         approved_by = $2,
         approved_at = NOW(),
         updated_at = NOW()
     WHERE id = $1
     RETURNING *`,
    [sys.id, actor.id]
  );

  await devRepo.recordDeveloperLog({
    channel: 'AUDIT',
    action: 'CDE_SYSTEM_APPROVED_ACTIVE_PRODUCTION',
    ipAddress,
    severity: 'HIGH',
    metadata: { actorId: actor.id, systemId: sys.system_id }
  });

  return { system: upd.rows[0] };
}

async function getActiveSigningSecretForSystem(registeredSystemId) {
  const res = await query(
    `SELECT id, key_id, service_identity, signing_secret_encrypted
     FROM cde_system_credentials
     WHERE registered_system_id = $1 AND status = 'ACTIVE'
     ORDER BY created_at DESC
     LIMIT 1`,
    [registeredSystemId]
  );
  if (res.rows.length === 0) return null;
  const row = res.rows[0];
  return {
    credentialId: row.id,
    keyId: row.key_id,
    serviceIdentity: row.service_identity,
    signingSecret: decryptText(row.signing_secret_encrypted)
  };
}

async function getSdkManifest(systemIdOrUuid) {
  const sys = await findSystemByCodeOrId(systemIdOrUuid);
  if (!sys) throw httpError(404, 'REGISTERED_SYSTEM_NOT_FOUND', 'GBS registered system not found.');

  const activeCred = await query(
    "SELECT key_id, service_identity, expires_at FROM cde_system_credentials WHERE registered_system_id = $1 AND status = 'ACTIVE' ORDER BY created_at DESC LIMIT 1",
    [sys.id]
  );

  return {
    sdkVersion: sdk.SDK_VERSION,
    signatureAlgorithm: sdk.SIGNATURE_ALGORITHM,
    systemId: sys.system_id,
    systemName: sys.system_name,
    apiVersion: sys.api_version,
    verificationStatus: sys.verification_status,
    activeKeyId: activeCred.rows[0]?.key_id || null,
    serviceIdentity: activeCred.rows[0]?.service_identity || null,
    supportedCommands: sys.supported_commands,
    capabilities: sys.capabilities,
    requiredHeaders: ['X-GBS-System-Id', 'X-GBS-Key-Id', 'X-GBS-Signature', 'X-GBS-Nonce', 'X-GBS-Timestamp'],
    healthProbePath: sys.health_endpoint_path,
    zeroAutomaticTrustEnforced: true
  };
}

module.exports = {
  findSystemByCodeOrId,
  listRegisteredSystems,
  getSystemDetail,
  registerNewSystem,
  issueSystemCredential,
  rotateSystemCredential,
  revokeSystemCredential,
  recordTechnicalVerification,
  recordSecurityVerification,
  approveSystemForProduction,
  getActiveSigningSecretForSystem,
  getSdkManifest
};
