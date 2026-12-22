'use strict';

const crypto = require('crypto');
const { query } = require('../../config/database');
const { config } = require('../../config/env');
const devRepo = require('../../developer/developer.repository');
const { getSocketServer } = require('../../realtime/socket.server');
const registryService = require('../registry/cde-registry.service');
const { getStatusIndicator } = require('../commands/cde-commands.service');

function httpError(statusCode, code, message, details = null) {
  const err = new Error(message);
  err.statusCode = statusCode;
  err.code = code;
  if (details) err.details = details;
  return err;
}

function generateGlobalTenantCode(systemId) {
  const prefix = String(systemId || 'GBS').replace(/^gbs-/, '').replace(/[^a-z0-9]/gi, '').slice(0, 4).toUpperCase() || 'GBS';
  const rand = crypto.randomBytes(3).toString('hex').toUpperCase();
  return `GBS-${prefix}-${rand}`;
}

function signLocalEntitlementToken({ tenantId, tenantCode, systemId, validUntil }) {
  const payload = JSON.stringify({ tenantId, tenantCode, systemId, validUntil });
  const sig = crypto.createHmac('sha256', config.security.developerJwtSecret).update(payload).digest('hex');
  return { payload, signature: sig, validUntil };
}

/**
 * Standard Cross-Product Onboarding Gateway (Works across ALL registered GBS products)
 * Strictly starts every new organization in PENDING_APPROVAL — NEVER activates unapproved tenants.
 * Enforces explicit location consent (EXPLICIT_GPS) OR manual address fallback (MANUAL_ENTRY).
 */
async function submitGlobalTenantApplication(payload, { ipAddress = null } = {}) {
  const sys = await registryService.findSystemByCodeOrId(payload.systemId);
  if (!sys) {
    throw httpError(404, 'REGISTERED_SYSTEM_NOT_FOUND', `Selected GBS product (${payload.systemId}) is not registered.`);
  }

  const consentMode = String(payload.locationConsentMode || 'MANUAL_ENTRY').toUpperCase();
  if (consentMode === 'EXPLICIT_GPS' && (payload.latitude == null || payload.longitude == null)) {
    throw httpError(400, 'GPS_COORDINATES_REQUIRED', 'Latitude and longitude are required when explicit GPS consent is selected (or switch to MANUAL_ENTRY).');
  }
  if (consentMode === 'MANUAL_ENTRY' && !String(payload.registeredAddress || '').trim()) {
    throw httpError(400, 'MANUAL_ADDRESS_REQUIRED', 'Registered organization street/city address is required when location permission is declined.');
  }

  const tenantCode = generateGlobalTenantCode(sys.system_id);

  const ins = await query(
    `INSERT INTO cde_global_tenants
      (registered_system_id, tenant_code, organization_name, organization_category,
       country, region, city, registered_address, latitude, longitude, location_consent_mode,
       admin_full_name, admin_email, admin_phone, onboarding_status, license_status, subscription_status, documents_json)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,'PENDING_APPROVAL','NOT_ISSUED','PENDING',$15)
     RETURNING *`,
    [
      sys.id,
      tenantCode,
      payload.organizationName.trim(),
      String(payload.organizationCategory || 'ENTERPRISE').toUpperCase(),
      payload.country || 'Ghana',
      payload.region || null,
      payload.city || null,
      payload.registeredAddress || null,
      payload.latitude ?? null,
      payload.longitude ?? null,
      consentMode,
      payload.adminFullName.trim(),
      payload.adminEmail.trim().toLowerCase(),
      payload.adminPhone || null,
      JSON.stringify(payload.documents || [])
    ]
  );

  const tenant = ins.rows[0];

  await devRepo.recordDeveloperLog({
    channel: 'AUDIT',
    action: 'CDE_GLOBAL_TENANT_APPLICATION_SUBMITTED',
    ipAddress,
    severity: 'INFO',
    metadata: {
      globalTenantId: tenant.id,
      tenantCode: tenant.tenant_code,
      systemId: sys.system_id,
      organizationName: tenant.organization_name,
      locationConsentMode: consentMode
    }
  });

  const io = getSocketServer();
  if (io) {
    io.of('/developer').emit('developer:global-tenant-submitted', {
      globalTenantId: tenant.id,
      tenantCode: tenant.tenant_code,
      systemId: sys.system_id,
      organizationName: tenant.organization_name,
      submittedAt: tenant.created_at
    });
  }

  return {
    tenant,
    system: { systemId: sys.system_id, systemName: sys.system_name },
    operationalAccessGranted: false,
    message: 'Application received and placed in PENDING_APPROVAL. Developer verification and approval are required before operational access is granted.'
  };
}

async function getGlobalTenantApplicationStatus(tenantCode) {
  const res = await query(
    `SELECT t.id, t.tenant_code, t.organization_name, t.organization_category, t.country, t.city,
            t.onboarding_status, t.license_status, t.subscription_status, t.rejection_reason,
            t.created_at, t.updated_at, s.system_id, s.system_name
     FROM cde_global_tenants t
     JOIN cde_registered_systems s ON s.id = t.registered_system_id
     WHERE UPPER(t.tenant_code) = UPPER($1)
     LIMIT 1`,
    [String(tenantCode || '').trim()]
  );
  if (res.rows.length === 0) {
    throw httpError(404, 'TENANT_APPLICATION_NOT_FOUND', 'No global tenant application found for that reference code.');
  }
  return { application: res.rows[0] };
}

async function listGlobalTenants({ systemId = null, status = null, search = null } = {}) {
  const conds = [];
  const params = [];
  if (systemId) {
    params.push(String(systemId).trim().toLowerCase());
    conds.push(`s.system_id = $${params.length}`);
  }
  if (status) {
    params.push(String(status).trim().toUpperCase());
    conds.push(`t.onboarding_status = $${params.length}`);
  }
  if (search) {
    params.push(`%${String(search).trim().toLowerCase()}%`);
    conds.push(`(LOWER(t.organization_name) LIKE $${params.length} OR LOWER(t.tenant_code) LIKE $${params.length} OR LOWER(t.admin_email) LIKE $${params.length})`);
  }
  const where = conds.length > 0 ? `WHERE ${conds.join(' AND ')}` : '';

  const [rowsRes, summaryRes] = await Promise.all([
    query(
      `SELECT t.*, s.system_id, s.system_name, s.product_category
       FROM cde_global_tenants t
       JOIN cde_registered_systems s ON s.id = t.registered_system_id
       ${where}
       ORDER BY t.created_at DESC
       LIMIT 200`,
      params
    ),
    query(
      `SELECT onboarding_status, COUNT(*)::int AS count
       FROM cde_global_tenants
       GROUP BY onboarding_status`
    )
  ]);

  const byStatus = {};
  for (const r of summaryRes.rows) byStatus[r.onboarding_status] = r.count;

  return {
    tenants: rowsRes.rows.map((t) => ({ ...t, statusIndicator: getStatusIndicator(t.onboarding_status) })),
    summary: {
      total: rowsRes.rows.length,
      byStatus
    }
  };
}

async function getGlobalTenantDetail(tenantId) {
  const res = await query(
    `SELECT t.*, s.system_id, s.system_name, s.product_category, s.live_base_url
     FROM cde_global_tenants t
     JOIN cde_registered_systems s ON s.id = t.registered_system_id
     WHERE t.id = $1
     LIMIT 1`,
    [tenantId]
  );
  if (res.rows.length === 0) {
    throw httpError(404, 'GLOBAL_TENANT_NOT_FOUND', 'Global tenant record not found.');
  }
  const tenant = res.rows[0];
  return { tenant: { ...tenant, statusIndicator: getStatusIndicator(tenant.onboarding_status) } };
}

/**
 * Developer Verification Review: APPROVE -> APPROVED_AWAITING_PAYMENT, REQUEST_CORRECTIONS, or REJECT
 */
async function reviewGlobalTenant(actor, tenantId, { action, note = '' }, { ipAddress = null } = {}) {
  const existing = await query('SELECT * FROM cde_global_tenants WHERE id = $1 LIMIT 1', [tenantId]);
  if (existing.rows.length === 0) {
    throw httpError(404, 'GLOBAL_TENANT_NOT_FOUND', 'Global tenant record not found.');
  }
  const row = existing.rows[0];
  const act = String(action || '').toUpperCase();

  let nextStatus;
  let approvedBy = row.approved_by;
  let approvedAt = row.approved_at;
  let rejectionReason = row.rejection_reason;

  if (act === 'APPROVE') {
    nextStatus = 'APPROVED_AWAITING_PAYMENT';
    approvedBy = actor.id;
    approvedAt = new Date().toISOString();
    rejectionReason = null;
  } else if (act === 'REQUEST_CORRECTIONS') {
    if (!String(note || '').trim()) {
      throw httpError(400, 'CORRECTION_NOTE_REQUIRED', 'Please provide clear correction instructions for the applicant.');
    }
    nextStatus = 'CORRECTIONS_REQUESTED';
    rejectionReason = note.trim();
  } else if (act === 'REJECT') {
    if (!String(note || '').trim()) {
      throw httpError(400, 'REJECTION_REASON_REQUIRED', 'Please provide a reason for rejecting this application.');
    }
    nextStatus = 'REJECTED';
    rejectionReason = note.trim();
  } else {
    throw httpError(400, 'INVALID_REVIEW_ACTION', `Unsupported review action: ${action}`);
  }

  const upd = await query(
    `UPDATE cde_global_tenants
     SET onboarding_status = $2,
         approved_by = $3,
         approved_at = $4,
         rejection_reason = $5,
         updated_at = NOW()
     WHERE id = $1
     RETURNING *`,
    [tenantId, nextStatus, approvedBy, approvedAt, rejectionReason]
  );

  await devRepo.recordDeveloperLog({
    channel: 'AUDIT',
    action: `CDE_GLOBAL_TENANT_${act}`,
    ipAddress,
    severity: 'INFO',
    metadata: { actorId: actor.id, globalTenantId: tenantId, previousStatus: row.onboarding_status, newStatus: nextStatus, note }
  });

  return { tenant: upd.rows[0], previousStatus: row.onboarding_status };
}

/**
 * Activates an APPROVED tenant after verified payment (or approved trial grant) and issues
 * a signed local-entitlement continuity window so the tenant keeps working even during central outages.
 */
async function activateGlobalTenant(actor, tenantId, { validDays = 90, paymentVerificationRef = null } = {}, { ipAddress = null } = {}) {
  const res = await query(
    `SELECT t.*, s.system_id
     FROM cde_global_tenants t
     JOIN cde_registered_systems s ON s.id = t.registered_system_id
     WHERE t.id = $1
     LIMIT 1`,
    [tenantId]
  );
  if (res.rows.length === 0) {
    throw httpError(404, 'GLOBAL_TENANT_NOT_FOUND', 'Global tenant record not found.');
  }
  const row = res.rows[0];
  if (!['APPROVED_AWAITING_PAYMENT', 'EXPIRED', 'SUSPENDED'].includes(row.onboarding_status)) {
    throw httpError(
      409,
      'UNAPPROVED_TENANT_CANNOT_ACTIVATE',
      `Tenant status is ${row.onboarding_status}. Only developer-approved tenants may be activated.`
    );
  }

  const validUntil = new Date(Date.now() + Number(validDays || 90) * 24 * 60 * 60 * 1000).toISOString();
  const upd = await query(
    `UPDATE cde_global_tenants
     SET onboarding_status = 'ACTIVE',
         license_status = 'ACTIVE',
         subscription_status = 'ACTIVE',
         local_entitlement_valid_until = $2,
         updated_at = NOW()
     WHERE id = $1
     RETURNING *`,
    [tenantId, validUntil]
  );

  const localEntitlement = signLocalEntitlementToken({
    tenantId: row.id,
    tenantCode: row.tenant_code,
    systemId: row.system_id,
    validUntil
  });

  await devRepo.recordDeveloperLog({
    channel: 'AUDIT',
    action: 'CDE_GLOBAL_TENANT_ACTIVATED',
    ipAddress,
    severity: 'HIGH',
    metadata: {
      actorId: actor.id,
      globalTenantId: tenantId,
      validDays: Number(validDays || 90),
      paymentVerificationRef
    }
  });

  return { tenant: upd.rows[0], localEntitlement };
}

/**
 * Cross-System Operational Entitlement Check:
 * - Blocks unapproved/locked/suspended/rejected tenants (allowed: false).
 * - Grants approved ACTIVE tenants verified access + signed local continuity token.
 */
async function checkTenantOperationalEntitlement({ systemId, tenantCode }) {
  const res = await query(
    `SELECT t.*, s.system_id, s.system_name
     FROM cde_global_tenants t
     JOIN cde_registered_systems s ON s.id = t.registered_system_id
     WHERE UPPER(t.tenant_code) = UPPER($1) AND s.system_id = $2
     LIMIT 1`,
    [String(tenantCode || '').trim(), String(systemId || '').trim().toLowerCase()]
  );

  if (res.rows.length === 0) {
    return {
      allowed: false,
      code: 'TENANT_UNREGISTERED',
      message: 'Organization is not registered for this GBS product. Redirect to official onboarding gateway.'
    };
  }

  const t = res.rows[0];
  if (t.onboarding_status !== 'ACTIVE') {
    return {
      allowed: false,
      code: 'TENANT_NOT_ACTIVE',
      onboardingStatus: t.onboarding_status,
      licenseStatus: t.license_status,
      message: `Operational access blocked: tenant status is ${t.onboarding_status}.`
    };
  }

  const validUntil = t.local_entitlement_valid_until
    ? new Date(t.local_entitlement_valid_until).toISOString()
    : new Date(Date.now() + 24 * 60 * 60 * 1000).toISOString();

  return {
    allowed: true,
    code: 'ENTITLED_ACTIVE',
    tenantCode: t.tenant_code,
    organizationName: t.organization_name,
    systemId: t.system_id,
    onboardingStatus: t.onboarding_status,
    licenseStatus: t.license_status,
    localEntitlement: signLocalEntitlementToken({
      tenantId: t.id,
      tenantCode: t.tenant_code,
      systemId: t.system_id,
      validUntil
    })
  };
}

module.exports = {
  submitGlobalTenantApplication,
  getGlobalTenantApplicationStatus,
  listGlobalTenants,
  getGlobalTenantDetail,
  reviewGlobalTenant,
  activateGlobalTenant,
  checkTenantOperationalEntitlement
};
