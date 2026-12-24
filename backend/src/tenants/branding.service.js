'use strict';

const { query } = require('../config/database');
const { recordAuditLog } = require('../audit/audit.service');
const { getSocketServer } = require('../realtime/socket.server');

function httpError(statusCode, code, message) {
  const err = new Error(message);
  err.status = statusCode;
  err.statusCode = statusCode;
  err.code = code;
  return err;
}

function sanitizeLogoUrl(raw) {
  if (raw === null || raw === undefined || raw === '') return null;
  const trimmed = String(raw).trim();
  if (/^data:image\/(png|jpeg|jpg|webp);base64,[A-Za-z0-9+/=]+$/i.test(trimmed)) {
    if (trimmed.length > 1400000) {
      throw httpError(400, 'LOGO_TOO_LARGE', 'Uploaded logo image exceeds maximum 1 MB encoded limit.');
    }
    return trimmed;
  }
  if (/^https?:\/\/[^\s<>'"]+$/i.test(trimmed) || /^\/assets\/[A-Za-z0-9/._-]+$/.test(trimmed)) {
    return trimmed;
  }
  throw httpError(400, 'INVALID_LOGO_URL', 'Logo must be a valid PNG/JPEG/WebP image upload or HTTPS image URL.');
}

async function getTenantBranding(tenantId) {
  const tRes = await query(
    `SELECT t.id, t.tenant_code, t.name, t.custom_brand_name, t.custom_logo_url,
            i.institution_name, i.institution_logo_url
     FROM tenants t
     LEFT JOIN institutions i ON i.tenant_id = t.id
     WHERE t.id = $1`,
    [tenantId]
  );

  if (tRes.rows.length === 0) {
    throw httpError(404, 'TENANT_NOT_FOUND', 'Organization not found.');
  }

  const row = tRes.rows[0];
  const displayName = row.custom_brand_name || row.name || row.institution_name || 'GBS Verified Organization';
  const logoUrl = row.custom_logo_url || row.institution_logo_url || null;

  return {
    tenantId: row.id,
    tenantCode: row.tenant_code,
    organizationName: displayName,
    officialTenantName: row.name,
    logoUrl
  };
}

async function updateTenantBranding(tenantId, actor, { organizationName, logoUrl = undefined }, { ipAddress = null } = {}) {
  const cleanName = String(organizationName || '').trim();
  if (cleanName.length < 2 || cleanName.length > 180) {
    throw httpError(400, 'INVALID_ORGANIZATION_NAME', 'Organization name must be between 2 and 180 characters.');
  }

  const existing = await getTenantBranding(tenantId);
  const nextLogo = logoUrl !== undefined ? sanitizeLogoUrl(logoUrl) : existing.logoUrl;

  await query(
    `UPDATE tenants
     SET name = $2,
         custom_brand_name = $2,
         custom_logo_url = $3,
         updated_at = NOW()
     WHERE id = $1`,
    [tenantId, cleanName, nextLogo]
  );

  await query(
    `UPDATE institutions
     SET institution_name = $2,
         institution_logo_url = COALESCE($3, institution_logo_url),
         updated_at = NOW()
     WHERE tenant_id = $1`,
    [tenantId, cleanName, nextLogo]
  ).catch(() => {});

  await recordAuditLog({
    tenantId,
    actorType: 'USER',
    actorId: actor.id,
    actorRole: actor.roleCode,
    action: 'TENANT_BRANDING_UPDATED',
    entityType: 'tenants',
    entityId: tenantId,
    ipAddress,
    beforeState: { organizationName: existing.organizationName, hasLogo: Boolean(existing.logoUrl) },
    afterState: { organizationName: cleanName, hasLogo: Boolean(nextLogo) }
  });

  const updated = await getTenantBranding(tenantId);

  const io = getSocketServer();
  if (io) {
    io.of('/telemetry').to(`tenant:${tenantId}`).emit('tenant:branding-updated', updated);
  }

  return updated;
}

module.exports = {
  getTenantBranding,
  updateTenantBranding
};
