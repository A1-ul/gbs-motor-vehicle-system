'use strict';

const express = require('express');
const { authenticate } = require('../middleware/auth.middleware');
const { enforceTenantIsolation } = require('../middleware/tenant-isolation.middleware');
const { requireRole } = require('../middleware/rbac.middleware');
const { ROLES } = require('../config/constants');
const { getTenantAuditTrail } = require('./audit.service');

const router = express.Router();

router.use(authenticate, enforceTenantIsolation, requireRole(ROLES.TENANT_ADMIN));

router.get('/', async (req, res, next) => {
  try {
    const data = await getTenantAuditTrail(req.tenantId, req.query.limit);
    res.status(200).json({
      success: true,
      tenantId: req.tenantId,
      auditLogs: data.auditLogs,
      securityEvents: data.securityEvents
    });
  } catch (err) {
    next(err);
  }
});

module.exports = router;
