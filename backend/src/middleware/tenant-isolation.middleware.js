'use strict';

const { recordSecurityEvent } = require('../audit/audit.service');

/**
 * 6-Layer Tenant Isolation — API & Authorization Enforcement Middleware
 * Rejects any cross-tenant header, query, or body spoofing attempt immediately.
 */
async function enforceTenantIsolation(req, res, next) {
  if (!req.user || !req.user.tenantId) {
    return res.status(401).json({
      success: false,
      error: { code: 'UNAUTHORIZED', message: 'Authenticated tenant context required.' }
    });
  }

  const headerTenant = req.headers['x-tenant-id'];
  const queryTenant = req.query && (req.query.tenantId || req.query.tenant_id);
  const bodyTenant = req.body && typeof req.body === 'object' && (req.body.tenantId || req.body.tenant_id);

  const candidates = [headerTenant, queryTenant, bodyTenant].filter(Boolean);
  for (const supplied of candidates) {
    if (String(supplied) !== String(req.user.tenantId)) {
      await recordSecurityEvent({
        tenantId: req.user.tenantId,
        eventType: 'CROSS_TENANT_ACCESS_BLOCKED',
        severity: 'CRITICAL',
        actorEmail: req.user.email,
        ipAddress: req.ip,
        details: {
          authenticatedTenantId: req.user.tenantId,
          attemptedTenantId: supplied,
          path: req.originalUrl,
          method: req.method
        }
      }).catch(() => {});

      return res.status(403).json({
        success: false,
        error: {
          code: 'TENANT_ISOLATION_VIOLATION',
          message: 'Cross-tenant data access is strictly prohibited.'
        }
      });
    }
  }

  req.tenantId = req.user.tenantId;
  return next();
}

module.exports = {
  enforceTenantIsolation
};
