'use strict';

const express = require('express');
const { z } = require('zod');
const controller = require('./layer-b-adapter.controller');
const { validateRequest } = require('../middleware/validation.middleware');

const router = express.Router();

const signedEnvelopeSchema = z.object({
  envelope: z.record(z.string(), z.any()).optional(),
  digitalSignature: z.string().max(256).optional().nullable()
});

// Secret-free Layer B Integration Adapter manifest
router.get('/manifest', controller.manifest);

// Zero-trust independently verified signed endpoints (HMAC-SHA256 + TTL + Nonce Replay Guard)
router.post('/handshake', validateRequest(signedEnvelopeSchema), controller.handshake);
router.post('/commands/receive', validateRequest(signedEnvelopeSchema), controller.receiveCommand);
router.post('/tenants/sync-status', validateRequest(signedEnvelopeSchema), controller.syncTenantStatus);

module.exports = router;
