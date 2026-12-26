'use strict';

const express = require('express');
const { z } = require('zod');
const service = require('./login-background.service');
const { authenticate } = require('../middleware/auth.middleware');
const { enforceTenantIsolation } = require('../middleware/tenant-isolation.middleware');
const { requireRole } = require('../middleware/rbac.middleware');
const { validateRequest } = require('../middleware/validation.middleware');
const { authRateLimiter } = require('../middleware/rate-limit.middleware');
const { ROLES } = require('../config/constants');
const { sendRcceResponse } = require('../rcce/rcce.envelope.middleware');

const router = express.Router();

const resolveSchema = z.object({
  identifier: z.string().min(1).max(180),
  tenantCode: z.string().max(40).optional().nullable(),
  productCode: z.string().max(64).optional().nullable()
});

const uploadPhotoSchema = z.object({
  imageDataUrl: z.string().min(30).max(7200000),
  captureSource: z.enum(['FILE_UPLOAD', 'LIVE_CAMERA']).optional().default('FILE_UPLOAD'),
  productCode: z.string().max(64).optional()
});

const preferenceSchema = z.object({
  enabled: z.boolean(),
  productCode: z.string().max(64).optional()
});

const tenantPolicySchema = z.object({
  personalisedLoginBgPolicyEnabled: z.boolean().optional(),
  requireProfilePhotoForStaff: z.boolean().optional()
});

// Public cross-product integration contract (Section 8)
router.get('/contract', (_req, res) => {
  return sendRcceResponse(res, {
    code: 'OPERATION_SUCCESS',
    message: 'GBS Dynamic Personalised Login Background integration contract retrieved.',
    data: service.getUniversalIntegrationContract()
  });
});

// Rate-limited, privacy-preserving pre-authentication resolver (Sections 4, 7, 9, 15)
router.post('/resolve', authRateLimiter, validateRequest(resolveSchema), async (req, res, next) => {
  try {
    const resolved = await service.resolveLoginBackground({
      identifier: req.body.identifier,
      tenantCode: req.body.tenantCode || null,
      productCode: req.body.productCode || service.DEFAULT_PRODUCT_CODE,
      ipAddress: req.ip
    });
    res.setHeader('Cache-Control', 'private, no-store, max-age=0');
    res.setHeader('Pragma', 'no-cache');
    return res.status(200).json({
      success: true,
      ...resolved
    });
  } catch (err) {
    return next(err);
  }
});

// Controlled signed image delivery with strict private/no-store cache control (Sections 9 & 12)
router.get('/render/:token', async (req, res, next) => {
  try {
    const asset = await service.renderSignedLoginBackground(req.params.token, { ipAddress: req.ip });
    res.setHeader('Content-Type', asset.mimeType);
    res.setHeader('Content-Length', String(asset.byteSize));
    res.setHeader('Cache-Control', 'private, no-store, no-cache, must-revalidate, max-age=0');
    res.setHeader('Pragma', 'no-cache');
    res.setHeader('Expires', '0');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Cross-Origin-Resource-Policy', 'same-origin');
    return res.status(200).send(asset.buffer);
  } catch (err) {
    return next(err);
  }
});

// Authenticated self-service profile photograph & preference controls (Sections 6 & 14)
router.get('/me', authenticate, enforceTenantIsolation, async (req, res, next) => {
  try {
    const profile = await service.getMyLoginBackground(
      req.tenantId,
      req.user.id,
      req.query.productCode || service.DEFAULT_PRODUCT_CODE
    );
    return res.status(200).json({ success: true, profile });
  } catch (err) {
    return next(err);
  }
});

router.get('/me/image', authenticate, enforceTenantIsolation, async (req, res, next) => {
  try {
    const asset = await service.getMyRawLoginBackgroundImage(
      req.tenantId,
      req.user.id,
      req.query.productCode || service.DEFAULT_PRODUCT_CODE
    );
    res.setHeader('Content-Type', asset.mimeType);
    res.setHeader('Content-Length', String(asset.byteSize));
    res.setHeader('Cache-Control', 'private, no-store, max-age=0');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    return res.status(200).send(asset.buffer);
  } catch (err) {
    return next(err);
  }
});

router.post(
  '/me/photo',
  authenticate,
  enforceTenantIsolation,
  validateRequest(uploadPhotoSchema),
  async (req, res, next) => {
    try {
      const profile = await service.uploadUserProfilePhoto({
        tenantId: req.tenantId,
        actorUserId: req.user.id,
        targetUserId: req.user.id,
        actorRole: req.user.roleCode,
        dataUrl: req.body.imageDataUrl,
        captureSource: req.body.captureSource,
        productCode: req.body.productCode || service.DEFAULT_PRODUCT_CODE,
        ipAddress: req.ip
      });
      return sendRcceResponse(res, {
        code: 'LOGIN_BG_UPLOADED',
        statusCode: 201,
        data: { profile }
      });
    } catch (err) {
      return next(err);
    }
  }
);

router.delete('/me/photo', authenticate, enforceTenantIsolation, async (req, res, next) => {
  try {
    const profile = await service.removeUserProfilePhoto({
      tenantId: req.tenantId,
      actorUserId: req.user.id,
      targetUserId: req.user.id,
      actorRole: req.user.roleCode,
      productCode: req.query.productCode || service.DEFAULT_PRODUCT_CODE,
      ipAddress: req.ip
    });
    return sendRcceResponse(res, {
      code: 'LOGIN_BG_REMOVED',
      statusCode: 200,
      data: { profile }
    });
  } catch (err) {
    return next(err);
  }
});

router.patch(
  '/me/preference',
  authenticate,
  enforceTenantIsolation,
  validateRequest(preferenceSchema),
  async (req, res, next) => {
    try {
      const profile = await service.updatePersonalisationPreference({
        tenantId: req.tenantId,
        userId: req.user.id,
        enabled: req.body.enabled,
        productCode: req.body.productCode || service.DEFAULT_PRODUCT_CODE,
        ipAddress: req.ip
      });
      return sendRcceResponse(res, {
        code: 'UPDATE_SUCCESS',
        message: req.body.enabled
          ? 'Personalised login background enabled for your account.'
          : 'Personalised login background disabled. Standard GBS background will be used.',
        data: { profile }
      });
    } catch (err) {
      return next(err);
    }
  }
);

// Strictly reject cross-user profile modification attempts (Section 14 & 17 security guard)
router.post('/users/:targetUserId/photo', authenticate, enforceTenantIsolation, async (req, res, next) => {
  try {
    const profile = await service.uploadUserProfilePhoto({
      tenantId: req.tenantId,
      actorUserId: req.user.id,
      targetUserId: req.params.targetUserId,
      actorRole: req.user.roleCode,
      dataUrl: req.body?.imageDataUrl,
      captureSource: req.body?.captureSource || 'FILE_UPLOAD',
      productCode: req.body?.productCode || service.DEFAULT_PRODUCT_CODE,
      ipAddress: req.ip
    });
    return sendRcceResponse(res, {
      code: 'LOGIN_BG_UPLOADED',
      statusCode: 201,
      data: { profile }
    });
  } catch (err) {
    return next(err);
  }
});

// Tenant Admin organisational policy controls (Section 14)
router.get(
  '/tenant/policy',
  authenticate,
  enforceTenantIsolation,
  requireRole(ROLES.TENANT_ADMIN),
  async (req, res, next) => {
    try {
      const policy = await service.getTenantLoginBgPolicy(req.tenantId);
      return res.status(200).json({ success: true, policy });
    } catch (err) {
      return next(err);
    }
  }
);

router.put(
  '/tenant/policy',
  authenticate,
  enforceTenantIsolation,
  requireRole(ROLES.TENANT_ADMIN),
  validateRequest(tenantPolicySchema),
  async (req, res, next) => {
    try {
      const policy = await service.updateTenantLoginBgPolicy(req.tenantId, req.user, req.body, {
        ipAddress: req.ip
      });
      return sendRcceResponse(res, {
        code: 'LOGIN_BG_POLICY_UPDATED',
        data: { policy }
      });
    } catch (err) {
      return next(err);
    }
  }
);

module.exports = router;
