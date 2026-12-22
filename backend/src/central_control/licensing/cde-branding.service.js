'use strict';

const crypto = require('crypto');
const { getPool, query } = require('../../config/database');
const devRepo = require('../../developer/developer.repository');
const socService = require('../soc/cde-soc.service');

const RESERVED_GBS_PARENT_NAMES = [
  'gbscompanyofmanagementsystems',
  'gbscompanyofmanagementsystem',
  'gbscentraldeveloper',
  'gbscentraldeveloperecosystem',
  'gbsheadquarters',
  'gbsdeveloperowner'
];

function httpError(statusCode, code, message, details = null) {
  const err = new Error(message);
  err.statusCode = statusCode;
  err.code = code;
  if (details) err.details = details;
  return err;
}

function normalizeBrandName(name) {
  return String(name || '')
    .toLowerCase()
    .replace(/[^a-z0-9]/g, '');
}

function generateRequestUid() {
  const d = new Date();
  const stamp = `${d.getUTCFullYear()}${String(d.getUTCMonth() + 1).padStart(2, '0')}${String(d.getUTCDate()).padStart(2, '0')}`;
  return `BRD-${stamp}-${crypto.randomBytes(3).toString('hex').toUpperCase()}`;
}

async function assertNoBrandImpersonation({ tenantId, institutionName, ipAddress = null }) {
  const norm = normalizeBrandName(institutionName);
  if (norm.length < 3) {
    throw httpError(400, 'INVALID_BRAND_NAME', 'Institution name must contain at least 3 alphanumeric characters.');
  }

  // 1. Block impersonating GBS parent company / central developer identity
  if (RESERVED_GBS_PARENT_NAMES.some((r) => norm === r || norm.includes(r))) {
    await socService.ingestSecuritySignal(null, {
      eventCategory: 'UNAUTHORIZED_CONFIG_CHANGE',
      tenantId,
      accountIdentifier: tenantId,
      ipAddress,
      detectionReason: `Tenant attempted to adopt reserved GBS parent brand identity: "${institutionName}".`
    }).catch(() => {});
    throw httpError(
      409,
      'BRAND_IMPERSONATION_FORBIDDEN',
      'Institution branding cannot impersonate GBS Company of Management Systems or Central Developer identities.'
    );
  }

  // 2. Block impersonating ANY other registered tenant's official name or approved brand name
  const [otherTenants, otherProfiles] = await Promise.all([
    query('SELECT id, organization_name FROM cde_global_tenants WHERE id <> $1', [tenantId]),
    query('SELECT global_tenant_id, institution_name FROM cde_tenant_branding_profiles WHERE global_tenant_id <> $1 AND normalized_name_key = $2 LIMIT 1', [tenantId, norm])
  ]);

  const tenantCollision = otherTenants.rows.find((r) => normalizeBrandName(r.organization_name) === norm);
  if (tenantCollision || otherProfiles.rows.length > 0) {
    await socService.ingestSecuritySignal(null, {
      eventCategory: 'CROSS_TENANT_ACCESS_ATTEMPT',
      tenantId,
      accountIdentifier: tenantId,
      ipAddress,
      detectionReason: `Tenant branding impersonation blocked: "${institutionName}" matches another registered organization.`
    }).catch(() => {});
    throw httpError(
      409,
      'BRAND_IMPERSONATION_FORBIDDEN',
      `Requested institution name "${institutionName}" conflicts with another registered organization. Tenant impersonation is prohibited.`
    );
  }

  return norm;
}

/**
 * Submits a tenant branding change request (Institution Name, Logo, Brand Colours,
 * Document Branding, Login Page Branding, Official Report Branding).
 * Strictly enforces GBS licensing attribution & anti-impersonation before entering PENDING_APPROVAL.
 */
async function submitBrandingRequest(payload, { ipAddress = null } = {}) {
  // Mandatory GBS licensing attribution cannot be removed
  if (payload.gbsAttributionPreserved === false || payload.removeGbsAttribution === true) {
    throw httpError(
      400,
      'GBS_ATTRIBUTION_MANDATORY',
      'Required GBS licensing attribution must be preserved on all tenant login pages, documents, and official reports.'
    );
  }

  const tRes = await query('SELECT * FROM cde_global_tenants WHERE id = $1 LIMIT 1', [payload.tenantId]);
  if (tRes.rows.length === 0) {
    throw httpError(404, 'GLOBAL_TENANT_NOT_FOUND', 'Tenant not found.');
  }
  const tenant = tRes.rows[0];

  const normKey = await assertNoBrandImpersonation({
    tenantId: tenant.id,
    institutionName: payload.institutionName,
    ipAddress
  });

  const requestUid = generateRequestUid();
  const ins = await query(
    `INSERT INTO cde_tenant_branding_requests
      (request_uid, global_tenant_id, registered_system_id, requested_institution_name, normalized_name_key,
       requested_logo_url, requested_logo_sha256, brand_colors_json, document_branding_json,
       login_page_branding_json, official_report_branding_json, gbs_attribution_preserved,
       status, submitted_by_email)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,TRUE,'PENDING_APPROVAL',$12)
     RETURNING *`,
    [
      requestUid,
      tenant.id,
      tenant.registered_system_id,
      payload.institutionName.trim(),
      normKey,
      payload.logoUrl || null,
      payload.logoSha256 || null,
      JSON.stringify(payload.brandColors || { primary: '#6B0D18', secondary: '#C89B3C', accent: '#F3CB6E' }),
      JSON.stringify(payload.documentBranding || {}),
      JSON.stringify(payload.loginPageBranding || {}),
      JSON.stringify(payload.officialReportBranding || {}),
      payload.submittedByEmail || tenant.admin_email
    ]
  );

  await devRepo.recordDeveloperLog({
    channel: 'AUDIT',
    action: 'CDE_TENANT_BRANDING_REQUEST_SUBMITTED',
    ipAddress,
    severity: 'INFO',
    metadata: {
      requestUid,
      tenantCode: tenant.tenant_code,
      institutionName: payload.institutionName.trim()
    }
  });

  return { request: ins.rows[0] };
}

async function reviewBrandingRequest(actor, requestIdOrUid, { action, reviewNote = '' }, { ipAddress = null } = {}) {
  const val = String(requestIdOrUid || '').trim();
  const isUuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(val);
  const res = await query(
    `SELECT * FROM cde_tenant_branding_requests WHERE ${isUuid ? 'id = $1' : 'request_uid = $1'} LIMIT 1`,
    [val]
  );
  if (res.rows.length === 0) {
    throw httpError(404, 'BRANDING_REQUEST_NOT_FOUND', 'Tenant branding request not found.');
  }
  const reqRow = res.rows[0];
  const act = String(action || '').toUpperCase();

  if (act !== 'APPROVE' && !String(reviewNote || '').trim()) {
    throw httpError(400, 'REVIEW_NOTE_REQUIRED', 'Please provide review feedback when rejecting or requesting branding corrections.');
  }

  if (act === 'APPROVE') {
    // Re-verify anti-impersonation at approval time
    await assertNoBrandImpersonation({
      tenantId: reqRow.global_tenant_id,
      institutionName: reqRow.requested_institution_name,
      ipAddress
    });

    const pool = getPool();
    const client = await pool.connect();
    try {
      await client.query('BEGIN');

      const updReq = await client.query(
        `UPDATE cde_tenant_branding_requests
         SET status = 'APPROVED', reviewed_by = $2, review_note = $3, reviewed_at = NOW(), updated_at = NOW()
         WHERE id = $1
         RETURNING *`,
        [reqRow.id, actor.id, reviewNote || 'Branding approved by Developer']
      );

      const prof = await client.query(
        `INSERT INTO cde_tenant_branding_profiles
          (global_tenant_id, registered_system_id, institution_name, normalized_name_key,
           logo_url, logo_sha256, brand_colors_json, document_branding_json,
           login_page_branding_json, official_report_branding_json,
           gbs_attribution_preserved, approved_by, approved_at, version_number)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,TRUE,$11,NOW(),1)
         ON CONFLICT (global_tenant_id) DO UPDATE SET
           institution_name = EXCLUDED.institution_name,
           normalized_name_key = EXCLUDED.normalized_name_key,
           logo_url = EXCLUDED.logo_url,
           logo_sha256 = EXCLUDED.logo_sha256,
           brand_colors_json = EXCLUDED.brand_colors_json,
           document_branding_json = EXCLUDED.document_branding_json,
           login_page_branding_json = EXCLUDED.login_page_branding_json,
           official_report_branding_json = EXCLUDED.official_report_branding_json,
           gbs_attribution_preserved = TRUE,
           approved_by = EXCLUDED.approved_by,
           approved_at = NOW(),
           version_number = cde_tenant_branding_profiles.version_number + 1,
           updated_at = NOW()
         RETURNING *`,
        [
          reqRow.global_tenant_id,
          reqRow.registered_system_id,
          reqRow.requested_institution_name,
          reqRow.normalized_name_key,
          reqRow.requested_logo_url,
          reqRow.requested_logo_sha256,
          JSON.stringify(reqRow.brand_colors_json || {}),
          JSON.stringify(reqRow.document_branding_json || {}),
          JSON.stringify(reqRow.login_page_branding_json || {}),
          JSON.stringify(reqRow.official_report_branding_json || {}),
          actor.id
        ]
      );

      await client.query('COMMIT');

      await devRepo.recordDeveloperLog({
        channel: 'AUDIT',
        action: 'CDE_TENANT_BRANDING_APPROVED',
        ipAddress,
        severity: 'INFO',
        metadata: { actorId: actor.id, requestUid: reqRow.request_uid, tenantId: reqRow.global_tenant_id }
      });

      return { request: updReq.rows[0], activeProfile: prof.rows[0] };
    } catch (err) {
      await client.query('ROLLBACK');
      throw err;
    } finally {
      client.release();
    }
  }

  const nextStatus = act === 'REJECT' ? 'REJECTED' : 'CORRECTIONS_REQUESTED';
  const upd = await query(
    `UPDATE cde_tenant_branding_requests
     SET status = $2, reviewed_by = $3, review_note = $4, reviewed_at = NOW(), updated_at = NOW()
     WHERE id = $1
     RETURNING *`,
    [reqRow.id, nextStatus, actor.id, reviewNote.trim()]
  );

  return { request: upd.rows[0] };
}

async function listBrandingRequests({ tenantId = null, status = null } = {}) {
  const conds = [];
  const params = [];
  if (tenantId) {
    params.push(tenantId);
    conds.push(`r.global_tenant_id = $${params.length}`);
  }
  if (status) {
    params.push(String(status).toUpperCase());
    conds.push(`r.status = $${params.length}`);
  }
  const where = conds.length > 0 ? `WHERE ${conds.join(' AND ')}` : '';
  const res = await query(
    `SELECT r.*, t.tenant_code, t.organization_name, s.system_id
     FROM cde_tenant_branding_requests r
     JOIN cde_global_tenants t ON t.id = r.global_tenant_id
     JOIN cde_registered_systems s ON s.id = r.registered_system_id
     ${where}
     ORDER BY r.created_at DESC
     LIMIT 200`,
    params
  );
  return res.rows;
}

async function getActiveBrandingByTenantCode(tenantCode) {
  const res = await query(
    `SELECT b.*, t.tenant_code, s.system_id, s.system_name
     FROM cde_tenant_branding_profiles b
     JOIN cde_global_tenants t ON t.id = b.global_tenant_id
     JOIN cde_registered_systems s ON s.id = b.registered_system_id
     WHERE UPPER(t.tenant_code) = UPPER($1)
     LIMIT 1`,
    [String(tenantCode || '').trim()]
  );
  if (res.rows.length === 0) {
    throw httpError(404, 'APPROVED_BRANDING_NOT_FOUND', 'No developer-approved branding profile exists for this tenant yet.');
  }
  return { branding: res.rows[0] };
}

module.exports = {
  normalizeBrandName,
  submitBrandingRequest,
  reviewBrandingRequest,
  listBrandingRequests,
  getActiveBrandingByTenantCode
};
