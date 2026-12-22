'use strict';

const express = require('express');
const { z } = require('zod');
const controller = require('./cde-commands.controller');
const { authenticateCentralDeveloper } = require('../identity/cde-auth.middleware');
const { validateRequest } = require('../../middleware/validation.middleware');

const router = express.Router();

const executeSchema = z.object({
  systemId: z.string().min(3).max(80),
  tenantId: z.string().min(3).max(120).optional().nullable(),
  operation: z.string().min(3).max(48),
  payload: z.record(z.string(), z.any()).optional().default({}),
  idempotencyKey: z.string().min(6).max(128).optional().nullable(),
  approvalReference: z.string().uuid().optional().nullable(),
  ttlSeconds: z.number().int().min(30).max(900).optional().default(300)
});

const verifyEnvelopeSchema = z.object({
  envelope: z.record(z.string(), z.any()),
  digitalSignature: z.string().min(16).max(256).optional().nullable(),
  expectedSystemId: z.string().min(3).max(80).optional().nullable(),
  consumeNonce: z.boolean().optional().default(true)
});

// Independent receiving-system envelope verifier (validates HMAC-SHA256 signature, TTL, system/tenant ownership & nonce replay)
router.post('/verify-envelope', validateRequest(verifyEnvelopeSchema), controller.verifyEnvelope);

// Protected Central Developer Command Orchestration endpoints
router.use(authenticateCentralDeveloper);

router.get('/operations', controller.operations);
router.get('/', controller.list);
router.get('/:commandUid', controller.detail);
router.post('/execute', validateRequest(executeSchema), controller.execute);

module.exports = router;
