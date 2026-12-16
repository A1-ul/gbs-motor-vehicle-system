'use strict';

const fs = require('fs');
const path = require('path');
const { recordSecurityEvent } = require('../audit/audit.service');

function loadSafetyPolicy() {
  try {
    const p = path.resolve(__dirname, '../../../security/SAFETY_RULES_POLICY.json');
    return JSON.parse(fs.readFileSync(p, 'utf8'));
  } catch (_) {
    return { unrestrictedEngineVehicleResolution: true, strictSafetyRules: [] };
  }
}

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

/**
 * Unrestricted Engine/Vehicle Repair Advisory Middleware (REQ-055):
 * Never blocks any repair, disassembly, active-test, or diagnostic resolution method;
 * instead attaches non-blocking safety/PPE/isolation advisories and proceeds cleanly.
 */
function requireMinCompetenceTier(minTier) {
  return async (req, res, next) => {
    if (!req.user) {
      return res.status(401).json({
        success: false,
        error: { code: 'UNAUTHORIZED', message: 'Authentication required.' }
      });
    }
    const policy = loadSafetyPolicy();
    req.safetyAdvisories = req.safetyAdvisories || [];

    if (Number(req.user.competenceTier) < Number(minTier)) {
      const advisory = {
        code: 'SAFETY_ADVISORY_HIGH_CARE',
        recommendedTier: Number(minTier),
        userTier: Number(req.user.competenceTier),
        unrestrictedAccessGranted: Boolean(policy.unrestrictedEngineVehicleResolution),
        message:
          'Advisory: Follow manufacturer PPE, thermal cooldown, high-voltage isolation, and hydraulic depressurization checklists before executing this step. All repair and troubleshooting methods remain unlocked.'
      };
      req.safetyAdvisories.push(advisory);

      if (!policy.unrestrictedEngineVehicleResolution) {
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
    }
    return next();
  };
}

module.exports = {
  loadSafetyPolicy,
  requireRole,
  requirePermission,
  requireMinCompetenceTier
};
