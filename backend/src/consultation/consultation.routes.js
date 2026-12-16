'use strict';

const express = require('express');
const multer = require('multer');
const { z } = require('zod');
const controller = require('./consultation.controller');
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

const requestSchema = z.object({
  machineId: z.string().uuid(),
  caseId: z.string().uuid().optional().nullable(),
  consultationMode: z.enum(['VIDEO_VOICE_MESH', 'VOICE_ONLY']).optional(),
  guidanceNotes: z.string().max(1000).optional()
});

const inviteSchema = z.object({
  userId: z.string().uuid(),
  roleInCall: z.enum(['INVITED_TECHNICIAN', 'OBSERVER']).optional()
});

const completeSchema = z.object({
  guidanceNotes: z.string().max(2000).optional()
});

router.use(authenticate, enforceTenantIsolation);

router.get('/', controller.list);
router.post('/', requirePermission('consultation:request'), validateRequest(requestSchema), controller.request);
router.get('/:id', controller.getOne);
router.post('/:id/start', requirePermission('consultation:host'), controller.start);
router.post('/:id/invite', requirePermission('consultation:host'), validateRequest(inviteSchema), controller.invite);
router.post('/:id/join', controller.join);
router.post('/:id/leave', controller.leave);
router.post('/:id/artifacts', upload.single('file'), controller.postArtifact);
router.post('/:id/complete', requirePermission('consultation:host'), validateRequest(completeSchema), controller.complete);

module.exports = router;
