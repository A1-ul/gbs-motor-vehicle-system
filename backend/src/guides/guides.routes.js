'use strict';

const express = require('express');
const { z } = require('zod');
const controller = require('./guides.controller');
const { authenticate } = require('../middleware/auth.middleware');
const { enforceTenantIsolation } = require('../middleware/tenant-isolation.middleware');
const { validateRequest } = require('../middleware/validation.middleware');

const router = express.Router();

const voiceSchema = z.object({
  question: z.string().min(2).max(1000),
  machineId: z.string().uuid().optional().nullable(),
  faultId: z.string().uuid().optional().nullable(),
  preferredLanguage: z.string().min(2).max(16).optional()
});

// Public role walkthrough guides strictly exclude hidden DEVELOPER role
router.get('/', controller.listPublic);
router.get('/role/:roleCode', controller.getByRole);
router.get('/walkthrough/:roleCode', controller.getWalkthrough);

// Authenticated AI Voice Assistant context engine
router.post('/voice-assistant/ask', authenticate, enforceTenantIsolation, validateRequest(voiceSchema), controller.askVoiceAssistant);

module.exports = router;
