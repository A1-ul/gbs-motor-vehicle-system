'use strict';

const devRepo = require('../../developer/developer.repository');

function hasPermission(permissions, required) {
  const list = Array.isArray(permissions) ? permissions : [];
  return list.includes('*') || list.includes(required);
}

function requireCentralPermission(permissionCode) {
  return async (req, res, next) => {
    const dev = req.centralDev;
    if (!dev) {
      return res.status(401).json({
        success: false,
        error: { code: 'CENTRAL_AUTH_REQUIRED', message: 'Central Developer authentication required.' }
      });
    }
    if (!hasPermission(dev.permissions, permissionCode)) {
      try {
        await devRepo.recordDeveloperLog({
          channel: 'SECURITY',
          action: 'CDE_PERMISSION_DENIED',
          ipAddress: req.ip,
          severity: 'HIGH',
          metadata: {
            identityId: dev.id,
            roleCode: dev.roleCode,
            requiredPermission: permissionCode,
            path: req.originalUrl
          }
        });
      } catch (_) {}
      return res.status(403).json({
        success: false,
        error: {
          code: 'CENTRAL_PERMISSION_DENIED',
          message: `Role ${dev.roleCode} lacks required permission (${permissionCode}).`
        }
      });
    }
    return next();
  };
}

function requireCentralRole(allowedRoles) {
  const allowed = Array.isArray(allowedRoles) ? allowedRoles : [allowedRoles];
  return async (req, res, next) => {
    const dev = req.centralDev;
    if (!dev) {
      return res.status(401).json({
        success: false,
        error: { code: 'CENTRAL_AUTH_REQUIRED', message: 'Central Developer authentication required.' }
      });
    }
    if (!allowed.includes(dev.roleCode)) {
      try {
        await devRepo.recordDeveloperLog({
          channel: 'SECURITY',
          action: 'CDE_ROLE_DENIED',
          ipAddress: req.ip,
          severity: 'HIGH',
          metadata: {
            identityId: dev.id,
            roleCode: dev.roleCode,
            allowedRoles: allowed,
            path: req.originalUrl
          }
        });
      } catch (_) {}
      return res.status(403).json({
        success: false,
        error: {
          code: 'CENTRAL_ROLE_FORBIDDEN',
          message: `Operation requires one of roles: ${allowed.join(', ')}.`
        }
      });
    }
    return next();
  };
}

module.exports = {
  hasPermission,
  requireCentralPermission,
  requireCentralRole
};
