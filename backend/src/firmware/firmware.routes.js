'use strict';

const express = require('express');
const { z } = require('zod');
const controller = require('./firmware.controller');
const { authenticate } = require('../middleware/auth.middleware');
const { enforceTenantIsolation } = require('../middleware/tenant-isolation.middleware');
const { requirePermission } = require('../middleware/rbac.middleware');
const { validateRequest } = require('../middleware/validation.middleware');

const router = express.Router();

const checkSchema = z.object({
  ecuModuleName: z.string().min(2).max(120),
  installedVersion: z.string().min(1).max(60),
  latestOemVersion: z.string().max(60).optional().nullable(),
  configIntegrityStatus: z.enum(['VALID', 'MISCONFIGURED', 'CORRUPTED', 'UNVERIFIED']).optional()
});

const updateSchema = z.object({
  ecuModuleName: z.string().min(2).max(120),
  targetVersion: z.string().min(1).max(60),
  precheckBatteryVoltageV: z.number().nonnegative(),
  compatibilityVerified: z.boolean(),
  applyImmediately: z.boolean().optional(),
  emergencyBypassAcknowledged: z.boolean().optional(),
  bypassReason: z.string().min(5).max(300).optional()
});

router.use(authenticate, enforceTenantIsolation);

router.get('/machines/:machineId', controller.getHistory);
router.post('/machines/:machineId/check', requirePermission('firmware:validate_update'), validateRequest(checkSchema), controller.postCheck);
router.post('/machines/:machineId/updates', requirePermission('firmware:validate_update'), validateRequest(updateSchema), controller.postUpdate);

module.exports = router;
