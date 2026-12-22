'use strict';

const crypto = require('crypto');
const { getPool, query } = require('../../config/database');
const { config } = require('../../config/env');
const devRepo = require('../../developer/developer.repository');
const governanceService = require('../governance/cde-governance.service');
const socService = require('../soc/cde-soc.service');

const LICENSE_SIGNING_KEY_VERSION = 'v1';

function httpError(statusCode, code, message, details = null) {
  const err = new Error(message);
  err.statusCode = statusCode;
  err.code = code;
  if (details) err.details = details;
  return err;
}

function generateLicenseUid() {
  const d = new Date();
  const stamp = `${d.getUTCFullYear()}${String(d.getUTCMonth() + 1).padStart(2, '0')}${String(d.getUTCDate()).padStart(2, '0')}`;
  return `LIC-${stamp}-${crypto.randomBytes(4).toString('hex').toUpperCase()}`;
}

function getLicenseSigningSecret() {
  return String(process.env.GBS_LICENSE_SIGNING_SECRET || config.security.developerJwtSecret);
}

function buildCanonicalLicensePayload({
  licenseUid,
  systemId,
  systemName,
  tenantId,
  tenantCode,
  officialOrganizationName,
  approvedLogoUrl,
  country,
  issuedAt,
  expiresAt,
  licenseType,
  permittedFeatures,
  subscriptionReference,
  gbsAttributionText
}) {
  return {
    licenseId: licenseUid,
    gbsProduct: { systemId, systemName },
    tenant: { tenantId, tenantCode },
    officialOrganizationName,
    approvedLogoUrl: approvedLogoUrl || null,
    country,
    issueDate: new Date(issuedAt).toISOString(),
    expirationDate: new Date(expiresAt).toISOString(),
    licenseType,
    permittedFeatures: Array.isArray(permittedFeatures) ? [...permittedFeatures].sort() : [],
    subscriptionReference: subscriptionReference || null,
    gbsAttributionText: gbsAttributionText || 'Licensed & Powered by GBS Company of Management Systems',
    verificationKeyVersion: LICENSE_SIGNING_KEY_VERSION
  };
}

function stableStringify(val) {
  if (val === null || typeof val !== 'object') return JSON.stringify(val);
  if (Array.isArray(val)) return `[${val.map(stableStringify).join(',')}]`;
  const keys = Object.keys(val).sort();
  return `{${keys.map((k) => `${JSON.stringify(k)}:${stableStringify(val[k])}`).join(',')}}`;
}

function signLicensePayload(canonicalPayload) {
  const serialized = stableStringify(canonicalPayload);
  return crypto.createHmac('sha256', getLicenseSigningSecret()).update(serialized).digest('hex');
}

async function issueDigitalLicense(
  actor,
  {
    tenantId,
    licenseType = 'STANDARD',
    permittedFeatures = ['CORE_OPERATIONS'],
    subscriptionReference = null,
    validDays = 365,
    approvedLogoUrl = null,
    supersedeExisting = true
  },
  { ipAddress = null } = {}
) {
  const tRes = await query(
    `SELECT t.*, s.system_id, s.system_name,
            b.institution_name AS approved_brand_name,
            b.logo_url AS approved_brand_logo
     FROM cde_global_tenants t
     JOIN cde_registered_systems s ON s.id = t.registered_system_id
     LEFT JOIN cde_tenant_branding_profiles b ON b.global_tenant_id = t.id
     WHERE t.id = $1
     LIMIT 1`,
    [tenantId]
  );
  if (tRes.rows.length === 0) {
    throw httpError(404, 'GLOBAL_TENANT_NOT_FOUND', 'Target global tenant not found.');
  }
  const tenant = tRes.rows[0];
  if (['PENDING_APPROVAL', 'CORRECTIONS_REQUESTED', 'REJECTED', 'DELETED'].includes(tenant.onboarding_status)) {
    throw httpError(
      409,
      'TENANT_NOT_APPROVED_FOR_LICENSE',
      `Cannot issue a digital license while tenant ${tenant.tenant_code} is in status ${tenant.onboarding_status}.`
    );
  }

  const normalizedType = String(licenseType || 'STANDARD').toUpperCase();
  const issuedAt = new Date();
  const days = normalizedType === 'LIFETIME' ? 36500 : Math.min(3650, Math.max(1, Number(validDays || 365)));
  const expiresAt = new Date(issuedAt.getTime() + days * 24 * 60 * 60 * 1000);
  const licenseUid = generateLicenseUid();
  const officialOrgName = tenant.approved_brand_name || tenant.organization_name;
  const resolvedLogo = approvedLogoUrl || tenant.approved_brand_logo || null;
  const gbsAttribution = 'Licensed & Powered by GBS Company of Management Systems';

  const canonicalPayload = buildCanonicalLicensePayload({
    licenseUid,
    systemId: tenant.system_id,
    systemName: tenant.system_name,
    tenantId: tenant.id,
    tenantCode: tenant.tenant_code,
    officialOrganizationName: officialOrgName,
    approvedLogoUrl: resolvedLogo,
    country: tenant.country || 'Ghana',
    issuedAt,
    expiresAt,
    licenseType: normalizedType,
    permittedFeatures,
    subscriptionReference,
    gbsAttributionText: gbsAttribution
  });

  const digitalSignature = signLicensePayload(canonicalPayload);

  const pool = getPool();
  const client = await pool.connect();
  try {
    await client.query('BEGIN');

    if (supersedeExisting) {
      await client.query(
        `UPDATE cde_digital_licenses
         SET license_status = 'SUPERSEDED', updated_at = NOW()
         WHERE global_tenant_id = $1 AND license_status = 'ACTIVE'`,
        [tenant.id]
      );
    }

    const ins = await client.query(
      `INSERT INTO cde_digital_licenses
        (license_uid, registered_system_id, global_tenant_id, official_organization_name, approved_logo_url,
         country, license_type, permitted_features, subscription_reference, license_status,
         issued_at, expires_at, canonical_payload_json, digital_signature, signature_algorithm,
         verification_key_version, gbs_attribution_text, issued_by)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,'ACTIVE',$10,$11,$12,$13,'HMAC-SHA256',$14,$15,$16)
       RETURNING *`,
      [
        licenseUid,
        tenant.registered_system_id,
        tenant.id,
        officialOrgName,
        resolvedLogo,
        tenant.country || 'Ghana',
        normalizedType,
        JSON.stringify(canonicalPayload.permittedFeatures),
        subscriptionReference,
        issuedAt,
        expiresAt,
        JSON.stringify(canonicalPayload),
        digitalSignature,
        LICENSE_SIGNING_KEY_VERSION,
        gbsAttribution,
        actor.id
      ]
    );

    await client.query(
      `UPDATE cde_global_tenants
       SET license_status = 'ISSUED', updated_at = NOW()
       WHERE id = $1`,
      [tenant.id]
    );

    await client.query('COMMIT');

    await devRepo.recordDeveloperLog({
      channel: 'AUDIT',
      action: 'CDE_DIGITAL_LICENSE_ISSUED',
      ipAddress,
      severity: 'HIGH',
      metadata: {
        actorId: actor.id,
        licenseUid,
        tenantCode: tenant.tenant_code,
        systemId: tenant.system_id,
        licenseType: normalizedType,
        expiresAt: expiresAt.toISOString()
      }
    });

    return {
      license: ins.rows[0],
      certificate: {
        ...canonicalPayload,
        licenseStatus: 'ACTIVE',
        digitalSignature,
        signatureAlgorithm: 'HMAC-SHA256'
      }
    };
  } catch (err) {
    await client.query('ROLLBACK');
    throw err;
  } finally {
    client.release();
  }
}

/**
 * Independent Digital License Verification Engine.
 * Detects signature forgery, payload tampering, expiration, and revocation.
 * Automatically reports LICENSE_TAMPERING incidents to Phase 9 SOC on forged/modified certificates.
 */
async function verifyDigitalLicense(
  { licenseUid, digitalSignature, canonicalPayload = null, expectedSystemId = null, expectedTenantCode = null },
  { ipAddress = null } = {}
) {
  if (!licenseUid || !digitalSignature) {
    throw httpError(400, 'LICENSE_VERIFICATION_FIELDS_REQUIRED', 'licenseUid and digitalSignature are mandatory.');
  }

  const res = await query(
    `SELECT l.*, s.system_id, s.system_name, t.tenant_code, t.onboarding_status AS tenant_status
     FROM cde_digital_licenses l
     JOIN cde_registered_systems s ON s.id = l.registered_system_id
     JOIN cde_global_tenants t ON t.id = l.global_tenant_id
     WHERE l.license_uid = $1
     LIMIT 1`,
    [String(licenseUid).trim()]
  );

  if (res.rows.length === 0) {
    await socService.ingestSecuritySignal(null, {
      eventCategory: 'LICENSE_TAMPERING',
      accountIdentifier: licenseUid,
      ipAddress,
      detectionReason: `Verification attempted with unknown/fabricated license UID: ${licenseUid}`
    }).catch(() => {});
    throw httpError(404, 'LICENSE_NOT_FOUND', 'Digital license record does not exist.');
  }

  const lic = res.rows[0];
  const payloadToVerify = canonicalPayload || lic.canonical_payload_json;
  const expectedSig = signLicensePayload(payloadToVerify);

  const providedBuf = Buffer.from(String(digitalSignature).trim(), 'hex');
  const expectedBuf = Buffer.from(expectedSig, 'hex');
  const storedBuf = Buffer.from(String(lic.digital_signature), 'hex');

  const matchesComputed = providedBuf.length === expectedBuf.length && crypto.timingSafeEqual(providedBuf, expectedBuf);
  const matchesStored = providedBuf.length === storedBuf.length && crypto.timingSafeEqual(providedBuf, storedBuf);

  if (!matchesComputed || !matchesStored) {
    await socService.ingestSecuritySignal(null, {
      eventCategory: 'LICENSE_TAMPERING',
      systemId: lic.system_id,
      tenantId: lic.global_tenant_id,
      accountIdentifier: lic.license_uid,
      ipAddress,
      detectionReason: `Digital license signature verification failed (tampered payload or forged signature) for ${lic.license_uid}.`
    }).catch(() => {});
    throw httpError(403, 'LICENSE_SIGNATURE_INVALID', 'Cryptographic license signature is invalid or payload has been tampered with.');
  }

  if (expectedSystemId && lic.system_id !== String(expectedSystemId).toLowerCase()) {
    throw httpError(403, 'LICENSE_SYSTEM_MISMATCH', `License belongs to ${lic.system_id}, not ${expectedSystemId}.`);
  }
  if (expectedTenantCode && lic.tenant_code.toUpperCase() !== String(expectedTenantCode).toUpperCase()) {
    throw httpError(403, 'LICENSE_TENANT_MISMATCH', 'License does not belong to the specified tenant.');
  }

  if (lic.license_status !== 'ACTIVE') {
    return {
      valid: false,
      code: `LICENSE_${lic.license_status}`,
      licenseUid: lic.license_uid,
      licenseStatus: lic.license_status,
      revocationReason: lic.revocation_reason || null,
      officialOrganizationName: lic.official_organization_name,
      gbsAttributionText: lic.gbs_attribution_text
    };
  }

  if (new Date(lic.expires_at) <= new Date()) {
    await query("UPDATE cde_digital_licenses SET license_status = 'EXPIRED', updated_at = NOW() WHERE id = $1", [lic.id]);
    return {
      valid: false,
      code: 'LICENSE_EXPIRED',
      licenseUid: lic.license_uid,
      licenseStatus: 'EXPIRED',
      expiresAt: lic.expires_at
    };
  }

  return {
    valid: true,
    code: 'LICENSE_VERIFIED_ACTIVE',
    licenseUid: lic.license_uid,
    licenseStatus: 'ACTIVE',
    systemId: lic.system_id,
    systemName: lic.system_name,
    tenantCode: lic.tenant_code,
    officialOrganizationName: lic.official_organization_name,
    approvedLogoUrl: lic.approved_logo_url,
    country: lic.country,
    licenseType: lic.license_type,
    permittedFeatures: lic.permitted_features,
    subscriptionReference: lic.subscription_reference,
    issuedAt: lic.issued_at,
    expiresAt: lic.expires_at,
    gbsAttributionText: lic.gbs_attribution_text
  };
}

async function revokeDigitalLicense(actor, licenseIdOrUid, { reason, approvalReference }, { ipAddress = null } = {}) {
  const val = String(licenseIdOrUid || '').trim();
  const isUuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(val);
  const res = await query(
    `SELECT * FROM cde_digital_licenses WHERE ${isUuid ? 'id = $1' : 'license_uid = $1'} LIMIT 1`,
    [val]
  );
  if (res.rows.length === 0) {
    throw httpError(404, 'LICENSE_NOT_FOUND', 'Digital license not found.');
  }
  const lic = res.rows[0];
  if (lic.license_status === 'REVOKED') {
    throw httpError(409, 'LICENSE_ALREADY_REVOKED', 'License is already revoked.');
  }

  if (!approvalReference) {
    throw httpError(403, 'DUAL_APPROVAL_REQUIRED', 'Revoking an active digital license requires an approved REVOKE_LICENSE dual-approval reference.');
  }
  await governanceService.consumeApprovedDualRequest(approvalReference, 'REVOKE_LICENSE', {
    licenseUid: lic.license_uid,
    reason
  });

  const pool = getPool();
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const upd = await client.query(
      `UPDATE cde_digital_licenses
       SET license_status = 'REVOKED',
           revoked_by = $2,
           revoked_at = NOW(),
           revocation_reason = $3,
           approval_reference = $4,
           updated_at = NOW()
       WHERE id = $1
       RETURNING *`,
      [lic.id, actor.id, reason, approvalReference]
    );

    await client.query(
      `UPDATE cde_global_tenants
       SET license_status = 'REVOKED', onboarding_status = 'SUSPENDED', local_entitlement_valid_until = NULL, updated_at = NOW()
       WHERE id = $1`,
      [lic.global_tenant_id]
    );

    await client.query('COMMIT');

    await devRepo.recordDeveloperLog({
      channel: 'SECURITY',
      action: 'CDE_DIGITAL_LICENSE_REVOKED',
      ipAddress,
      severity: 'CRITICAL',
      metadata: { actorId: actor.id, licenseUid: lic.license_uid, reason, approvalReference }
    });

    return { license: upd.rows[0] };
  } catch (err) {
    await client.query('ROLLBACK');
    throw err;
  } finally {
    client.release();
  }
}

async function listLicenses({ tenantId = null, systemId = null, status = null } = {}) {
  const conds = [];
  const params = [];
  if (tenantId) {
    params.push(tenantId);
    conds.push(`l.global_tenant_id = $${params.length}`);
  }
  if (systemId) {
    params.push(String(systemId).toLowerCase());
    conds.push(`s.system_id = $${params.length}`);
  }
  if (status) {
    params.push(String(status).toUpperCase());
    conds.push(`l.license_status = $${params.length}`);
  }
  const where = conds.length > 0 ? `WHERE ${conds.join(' AND ')}` : '';
  const res = await query(
    `SELECT l.*, s.system_id, s.system_name, t.tenant_code, t.organization_name
     FROM cde_digital_licenses l
     JOIN cde_registered_systems s ON s.id = l.registered_system_id
     JOIN cde_global_tenants t ON t.id = l.global_tenant_id
     ${where}
     ORDER BY l.issued_at DESC
     LIMIT 200`,
    params
  );
  return res.rows;
}

module.exports = {
  buildCanonicalLicensePayload,
  signLicensePayload,
  issueDigitalLicense,
  verifyDigitalLicense,
  revokeDigitalLicense,
  listLicenses
};
