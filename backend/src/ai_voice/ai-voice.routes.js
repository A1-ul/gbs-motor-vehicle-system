'use strict';

const express = require('express');
const { z } = require('zod');
const controller = require('./ai-voice.controller');
const { authenticate } = require('../middleware/auth.middleware');
const { enforceTenantIsolation } = require('../middleware/tenant-isolation.middleware');
const { validateRequest } = require('../middleware/validation.middleware');

const router = express.Router();

const initSessionSchema = z.object({
  sessionUid: z.string().max(64).optional().nullable(),
  resumeLatest: z.boolean().optional(),
  activeSystemId: z.string().max(80).optional(),
  activeRoute: z.string().max(240).optional().nullable(),
  activeMachineId: z.string().uuid().optional().nullable(),
  languageCode: z.string().min(2).max(16).optional(),
  voicePreferences: z.record(z.string(), z.any()).optional()
});

const prefsSchema = z.object({
  languageCode: z.string().min(2).max(16).optional(),
  activeRoute: z.string().max(240).optional().nullable(),
  activeMachineId: z.string().uuid().optional().nullable(),
  voicePreferences: z.record(z.string(), z.any()).optional()
});

const gatewayExecuteSchema = z.object({
  systemId: z.string().min(3).max(80).optional(),
  operation: z.string().min(3).max(80),
  params: z.record(z.string(), z.any()).optional()
});

const converseSchema = z.object({
  sessionUid: z.string().max(64).optional().nullable(),
  utterance: z.string().min(1).max(2000),
  inputMode: z.enum(['VOICE', 'WAKE_WORD', 'TEXT', 'CONFIRMATION']).optional(),
  systemId: z.string().min(3).max(80).optional(),
  activeRoute: z.string().max(240).optional().nullable(),
  activeMachineId: z.string().uuid().optional().nullable(),
  languageCode: z.string().min(2).max(16).optional()
});

const confirmationRespondSchema = z.object({
  decision: z.enum(['CONFIRM', 'CANCEL']),
  password: z.string().max(200).optional(),
  params: z.record(z.string(), z.any()).optional()
});

const telemetrySchema = z.object({
  eventType: z.enum(['WAKE_WORD_DETECTED', 'STT_ERROR', 'AUDIO_PLAYBACK_FAILURE', 'VOICE_SESSION_METRIC']),
  systemId: z.string().min(3).max(80).optional(),
  status: z.enum(['SUCCESS', 'FAILED']).optional(),
  errorMessage: z.string().max(300).optional().nullable(),
  latencyMs: z.number().int().min(0).max(120000).optional(),
  platform: z.string().max(32).optional()
});

// Strictly authenticated & tenant-isolated Universal GBS AI Voice Assistant routes
router.use(authenticate, enforceTenantIsolation);

router.get('/architecture/status', controller.architectureStatus);
router.get('/registry/systems', controller.listRegistrySystems);
router.get('/registry/navigation-map', controller.getNavigationMap);
router.get('/registry/systems/:systemId/health', controller.probeSystemHealth);
router.get('/gateway/operations', controller.listGatewayOperations);
router.post('/gateway/execute', validateRequest(gatewayExecuteSchema), controller.executeGateway);
router.post('/converse', validateRequest(converseSchema), controller.converse);
router.post('/confirmations/:confirmationUid/respond', validateRequest(confirmationRespondSchema), controller.respondConfirmation);
router.post('/telemetry', validateRequest(telemetrySchema), controller.recordTelemetry);
router.post('/sessions', validateRequest(initSessionSchema), controller.initSession);
router.get('/sessions/:sessionUid/turns', controller.listSessionTurns);
router.patch('/sessions/:sessionUid/preferences', validateRequest(prefsSchema), controller.updateSessionPreferences);

module.exports = router;
