'use strict';

const express = require('express');
const multer = require('multer');
const { z } = require('zod');
const controller = require('./migration.controller');
const { authenticate } = require('../middleware/auth.middleware');
const { enforceTenantIsolation } = require('../middleware/tenant-isolation.middleware');
const { requirePermission } = require('../middleware/rbac.middleware');
const { validateRequest } = require('../middleware/validation.middleware');
const { UPLOAD_POLICY } = require('../../../storage/uploads/upload-policy');

const router = express.Router();

const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: UPLOAD_POLICY.maxFileSizeBytes }
});

const mapSchema = z.object({
  fieldMapping: z.record(z.string()),
  saveTemplateName: z.string().min(2).max(140).optional().nullable()
});

const approveSchema = z.object({
  executeImmediately: z.boolean().optional()
});

router.use(authenticate, enforceTenantIsolation, requirePermission('migration:execute_tenant'));

router.get('/jobs', controller.list);
router.post('/jobs', upload.single('file'), controller.createJob);
router.get('/jobs/:jobId', controller.getOne);
router.post('/jobs/:jobId/map', validateRequest(mapSchema), controller.mapJob);
router.post('/jobs/:jobId/preview', controller.previewJob);
router.post('/jobs/:jobId/approve', validateRequest(approveSchema), controller.approveJob);
router.post('/jobs/:jobId/rollback', controller.rollbackJob);

module.exports = router;
