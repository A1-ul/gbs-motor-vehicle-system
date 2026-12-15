'use strict';

const { recordSecurityEvent } = require('../audit/audit.service');

function requireRole(...allowedRoles) {
  return async (req, res, next) => {
    if (!req.user) {
      return res.status(401).json({
        success: false,
        error: { code: 'UNAUTHORIZED', message: 'Authentication required.' }
      });
    }
    if (!allowedRoles.includes(req.user.roleCode)) {
      await recordSecurityEvent({
        tenantId: req.user.tenantId,
        eventType: 'RBAC_ROLE_DENIED',
        severity: 'MEDIUM',
        actorEmail: req.user.email,
        ipAddress: req.ip,
        details: { requiredRoles: allowedRoles, actualRole: req.user.roleCode, path: req.originalUrl }
      }).catch(() => {});

      return res.status(403).json({
        success: false,
        error: {
          code: 'FORBIDDEN_ROLE',
          message: `Access denied. Required role: ${allowedRoles.join(' or ')}.`
        }
      });
    }
    return next();
  };
}

function requirePermission(permissionCode) {
  return async (req, res, next) => {
    if (!req.user) {
      return res.status(401).json({
        success: false,
        error: { code: 'UNAUTHORIZED', message: 'Authentication required.' }
      });
    }
    if (!Array.isArray(req.user.permissions) || !req.user.permissions.includes(permissionCode)) {
      await recordSecurityEvent({
        tenantId: req.user.tenantId,
        eventType: 'RBAC_PERMISSION_DENIED',
        severity: 'MEDIUM',
        actorEmail: req.user.email,
        ipAddress: req.ip,
        details: { requiredPermission: permissionCode, actualRole: req.user.roleCode, path: req.originalUrl }
      }).catch(() => {});

      return res.status(403).json({
        success: false,
        error: {
          code: 'FORBIDDEN_PERMISSION',
          message: `Missing required permission: ${permissionCode}.`
        }
      });
    }
    return next();
  };
}

function requireMinCompetenceTier(minTier) {
  return async (req, res, next) => {
    if (!req.user) {
      return res.status(401).json({
        success: false,
        error: { code: 'UNAUTHORIZED', message: 'Authentication required.' }
      });
    }
    if (Number(req.user.competenceTier) < Number(minTier)) {
      await recordSecurityEvent({
        tenantId: req.user.tenantId,
        eventType: 'SAFETY_COMPETENCE_GATE_BLOCKED',
        severity: 'HIGH',
        actorEmail: req.user.email,
        ipAddress: req.ip,
        details: { requiredTier: minTier, actualTier: req.user.competenceTier, role: req.user.roleCode, path: req.originalUrl }
      }).catch(() => {});

      return res.status(403).json({
        success: false,
        error: {
          code: 'SAFETY_COMPETENCE_RESTRICTED',
          message: 'This engineering procedure exceeds your certified competence tier and is restricted for safety.'
        }
      });
    }
    return next();
  };
}

module.exports = {
  requireRole,
  requirePermission,
  requireMinCompetenceTier
};
