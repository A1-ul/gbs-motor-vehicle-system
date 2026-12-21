'use strict';

const express = require('express');
const multer = require('multer');
const { z } = require('zod');
const controller = require('./ai-diagnostics.controller');
const { authenticate } = require('../middleware/auth.middleware');
const { enforceTenantIsolation } = require('../middleware/tenant-isolation.middleware');
const { validateRequest } = require('../middleware/validation.middleware');

const router = express.Router();
const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 25 * 1024 * 1024 }
});

const verifySchema = z.object({
  verificationStatus: z.enum(['VERIFIED_CONFIRMED', 'VERIFIED_REFUTED', 'RESOLVED_AFTER_REPAIR']),
  followUpNotes: z.string().max(1000).optional()
});

const bypassPlanSchema = z.object({
  machineId: z.string().uuid(),
  issueSummary: z.string().min(4).max(500),
  subsystem: z.string().min(2).max(120).optional()
});

router.use(authenticate, enforceTenantIsolation);

router.post('/analyze', upload.single('file'), controller.postAnalyze);
router.get('/', controller.getList);
router.get('/:analysisId', controller.getDetail);
router.patch('/:analysisId/verify', validateRequest(verifySchema), controller.patchVerify);
router.post('/unrestricted-bypass-plan', validateRequest(bypassPlanSchema), controller.postBypassPlan);

module.exports = router;
