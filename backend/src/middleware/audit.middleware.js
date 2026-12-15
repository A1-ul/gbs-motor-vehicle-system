'use strict';

const { recordAuditLog } = require('../audit/audit.service');

function auditAction(action, entityType) {
  return (req, res, next) => {
    res.on('finish', () => {
      if (res.statusCode >= 200 && res.statusCode < 400) {
        recordAuditLog({
          tenantId: req.tenantId || (req.user && req.user.tenantId) || null,
          actorType: req.developer ? 'DEVELOPER' : (req.user ? 'USER' : 'SYSTEM'),
          actorId: (req.developer && req.developer.id) || (req.user && req.user.id) || null,
          actorRole: (req.developer && 'DEVELOPER') || (req.user && req.user.roleCode) || 'SYSTEM',
          action,
          entityType,
          entityId: req.params && req.params.id ? String(req.params.id) : null,
          ipAddress: req.ip,
          userAgent: req.headers['user-agent'] || null
        }).catch(() => {});
      }
    });
    return next();
  };
}

module.exports = {
  auditAction
};
