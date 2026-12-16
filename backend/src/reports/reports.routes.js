'use strict';

const express = require('express');
const { z } = require('zod');
const controller = require('./reports.controller');
const { authenticate } = require('../middleware/auth.middleware');
const { enforceTenantIsolation } = require('../middleware/tenant-isolation.middleware');
const { requirePermission } = require('../middleware/rbac.middleware');
const { validateRequest } = require('../middleware/validation.middleware');

const router = express.Router();

const generateSchema = z.object({
  machineId: z.string().uuid(),
  scanId: z.string().uuid().optional().nullable(),
  caseId: z.string().uuid().optional().nullable(),
  verificationId: z.string().uuid().optional().nullable(),
  reportType: z.enum(['DIAGNOSTIC_REPORT', 'FINAL_REPAIR_VERIFICATION_REPORT', 'HEAVY_DUTY_INSPECTION_REPORT']),
  recommendations: z.array(z.string()).optional(),
  notes: z.string().max(1000).optional()
});

router.use(authenticate, enforceTenantIsolation);

router.get('/', controller.list);
router.post('/generate', requirePermission('reports:generate_certify'), validateRequest(generateSchema), controller.generate);
router.get('/:reportId', controller.getOne);
router.get('/:reportId/download', controller.downloadPdf);

module.exports = router;
