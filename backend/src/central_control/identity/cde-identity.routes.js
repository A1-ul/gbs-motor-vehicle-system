'use strict';

const express = require('express');
const { z } = require('zod');
const controller = require('./cde-identity.controller');
const { authenticateCentralDeveloper } = require('./cde-auth.middleware');
const { validateRequest } = require('../../middleware/validation.middleware');
const { authRateLimiter } = require('../../middleware/rate-limit.middleware');

const router = express.Router();

const identifySchema = z.object({
  email: z.string().email().max(180)
});

const loginSchema = z.object({
  email: z.string().email().max(180),
  password: z.string().min(1).max(200),
  totpCode: z.string().max(12).optional().default(''),
  recoveryCode: z.string().max(32).optional().default(''),
  deviceFingerprint: z.string().max(180).optional().default('web-console-workstation'),
  deviceLabel: z.string().max(160).optional()
});

const createIdentitySchema = z.object({
  email: z.string().email().max(180),
  fullName: z.string().min(2).max(160),
  roleCode: z.enum(['DEVELOPER_OWNER', 'SECURITY_ADMIN', 'SYSTEM_ADMIN', 'BILLING_ADMIN', 'AUDITOR']),
  password: z.string().min(8).max(160),
  googleEmailAllowlisted: z.boolean().optional()
});

router.post('/identify', authRateLimiter, validateRequest(identifySchema), controller.identify);
router.post('/login', authRateLimiter, validateRequest(loginSchema), controller.login);
router.post('/refresh', authRateLimiter, controller.refresh);
router.get('/google-oidc/status', controller.googleOidcStatus);

router.use(authenticateCentralDeveloper);

router.get('/me', controller.me);
router.post('/logout', controller.logout);
router.delete('/sessions/:sessionId', controller.revokeSession);
router.post('/sessions/revoke-all', controller.revokeAllSessions);
router.post('/recovery-codes', controller.generateRecoveryCodes);
router.get('/roles', controller.listRoles);
router.get('/identities', controller.listIdentities);
router.post('/identities', validateRequest(createIdentitySchema), controller.createIdentity);

module.exports = router;
