'use strict';

const express = require('express');
const { z } = require('zod');
const controller = require('./auth.controller');
const { validateRequest } = require('../middleware/validation.middleware');
const { authenticate } = require('../middleware/auth.middleware');
const { authRateLimiter } = require('../middleware/rate-limit.middleware');

const router = express.Router();

const registerSchema = z.object({
  tenantCode: z.string().min(3).max(40),
  roleCode: z.string().min(3).max(40),
  fullName: z.string().min(2).max(160),
  email: z.string().email().max(180),
  phone: z.string().min(6).max(40).optional(),
  password: z.string().min(8).max(128),
  certificationRef: z.string().max(120).optional()
});

const loginSchema = z.object({
  tenantCode: z.string().min(3).max(40).optional().nullable(),
  roleCode: z.string().min(3).max(40).optional(),
  email: z.string().email().max(180),
  password: z.string().min(1).max(128),
  deviceFingerprint: z.string().max(160).optional()
});

const refreshSchema = z.object({
  refreshToken: z.string().min(20).max(256)
});

const logoutSchema = z.object({
  refreshToken: z.string().min(20).max(256).optional()
});

router.post('/register', authRateLimiter, validateRequest(registerSchema), controller.register);
router.post('/login', authRateLimiter, validateRequest(loginSchema), controller.login);
router.post('/refresh', authRateLimiter, validateRequest(refreshSchema), controller.refresh);
router.post('/logout', authenticate, validateRequest(logoutSchema), controller.logout);
router.get('/me', authenticate, controller.me);

module.exports = router;
