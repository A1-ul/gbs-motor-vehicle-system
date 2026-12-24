'use strict';

const express = require('express');
const { z } = require('zod');
const controller = require('./rcce.controller');
const { authenticate } = require('../middleware/auth.middleware');
const { enforceTenantIsolation } = require('../middleware/tenant-isolation.middleware');
const { requireRole } = require('../middleware/rbac.middleware');
const { validateRequest } = require('../middleware/validation.middleware');
const { ROLES } = require('../config/constants');

const router = express.Router();

const ruleEvalSchema = z.object({
  requiredFields: z.array(z.string().max(64)).optional(),
  payload: z.record(z.string(), z.any()).optional(),
  allowedRoles: z.array(z.string().max(40)).optional().nullable(),
  targetRecord: z.record(z.string(), z.any()).optional().nullable(),
  requiredApprovalState: z.string().max(40).optional().nullable(),
  numericChecks: z.array(z.object({
    field: z.string().max(64),
    min: z.number().optional(),
    max: z.number().optional(),
    message: z.string().max(240).optional()
  })).optional()
});

router.get('/status', controller.status);

router.use(authenticate, enforceTenantIsolation);
router.get('/catalogue', controller.getCatalogue);
router.post('/rules/evaluate', validateRequest(ruleEvalSchema), controller.evaluateRules);
router.get('/events', requireRole(ROLES.TENANT_ADMIN, ROLES.ENGINEER), controller.getEvents);

module.exports = router;
