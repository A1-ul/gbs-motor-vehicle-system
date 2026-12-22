'use strict';

const express = require('express');
const { z } = require('zod');
const controller = require('./cde-verification.controller');
const { authenticateCentralDeveloper } = require('../identity/cde-auth.middleware');
const { validateRequest } = require('../../middleware/validation.middleware');

const router = express.Router();

const cameraAssessSchema = z.object({
  consentRecorded: z.boolean(),
  width: z.number().int().min(0).max(8192),
  height: z.number().int().min(0).max(8192),
  faceVisible: z.boolean(),
  faceCenteredScore: z.number().min(0).max(1),
  lightingScore: z.number().min(0).max(1),
  focusSharpnessScore: z.number().min(0).max(1),
  obstructionDetected: z.boolean(),
  frameComplete: z.boolean()
});

const registerPasskeySchema = z.object({
  challengeId: z.string().min(8).max(128),
  credentialId: z.string().min(4).max(512),
  publicKeySpki: z.string().min(32).max(4096),
  deviceName: z.string().min(2).max(160),
  transports: z.array(z.string().max(32)).optional(),
  isHardwareKey: z.boolean().optional()
});

const verifyPasskeySchema = z.object({
  challengeId: z.string().min(8).max(128),
  credentialId: z.string().min(4).max(512),
  signatureBase64: z.string().min(16).max(4096),
  signCount: z.number().int().min(0).optional()
});

const riskEvalSchema = z.object({
  operationCode: z.string().min(2).max(80).optional()
});

const stepUpReauthSchema = z.object({
  totpCode: z.string().min(6).max(10)
});

router.get('/biometric-provider/status', controller.biometricProviderStatus);

router.use(authenticateCentralDeveloper);

router.post('/camera/assess', validateRequest(cameraAssessSchema), controller.assessCamera);
router.get('/camera/history', controller.cameraHistory);

router.post('/passkeys/register/options', controller.beginPasskeyRegister);
router.post('/passkeys/register/verify', validateRequest(registerPasskeySchema), controller.verifyPasskeyRegister);
router.get('/passkeys', controller.listPasskeys);
router.delete('/passkeys/:id', controller.revokePasskey);
router.post('/passkeys/authenticate/options', controller.beginPasskeyAuth);
router.post('/passkeys/authenticate/verify', validateRequest(verifyPasskeySchema), controller.verifyPasskeyAuth);

router.post('/reauth/evaluate', validateRequest(riskEvalSchema), controller.evaluateRisk);
router.post('/reauth/verify', validateRequest(stepUpReauthSchema), controller.verifyReauth);

module.exports = router;
