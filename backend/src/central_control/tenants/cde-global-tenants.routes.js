'use strict';

const express = require('express');
const { z } = require('zod');
const controller = require('./cde-global-tenants.controller');
const { authenticateCentralDeveloper } = require('../identity/cde-auth.middleware');
const { requireCentralPermission, requireCentralRole } = require('../governance/cde-rbac.middleware');
const { validateRequest } = require('../../middleware/validation.middleware');

const router = express.Router();

const applySchema = z.object({
  systemId: z.string().min(3).max(80),
  organizationName: z.string().min(2).max(200),
  organizationCategory: z.string().min(2).max(80).optional(),
  country: z.string().min(2).max(80).optional(),
  region: z.string().max(120).optional().nullable(),
  city: z.string().max(120).optional().nullable(),
  registeredAddress: z.string().max(400).optional().nullable(),
  latitude: z.number().min(-90).max(90).optional().nullable(),
  longitude: z.number().min(-180).max(180).optional().nullable(),
  locationConsentMode: z.enum(['EXPLICIT_GPS', 'MANUAL_ENTRY']).optional().default('MANUAL_ENTRY'),
  adminFullName: z.string().min(2).max(160),
  adminEmail: z.string().email().max(180),
  adminPhone: z.string().max(48).optional().nullable(),
  documents: z.array(z.object({
    docType: z.string().min(2).max(80),
    fileName: z.string().min(1).max(200),
    sha256: z.string().max(128).optional()
  })).optional()
});

const entitlementSchema = z.object({
  systemId: z.string().min(3).max(80),
  tenantCode: z.string().min(3).max(80)
});

const reviewSchema = z.object({
  action: z.enum(['APPROVE', 'REJECT', 'REQUEST_CORRECTIONS']),
  note: z.string().max(500).optional()
});

const activateSchema = z.object({
  validDays: z.number().int().min(1).max(3650).optional(),
  paymentVerificationRef: z.string().max(120).optional().nullable()
});

// Public Standard Cross-Product Onboarding Gateway (Zero unapproved access granted)
router.post('/gateway/apply', validateRequest(applySchema), controller.apply);
router.get('/gateway/status/:tenantCode', controller.status);
router.post('/gateway/entitlement-check', validateRequest(entitlementSchema), controller.entitlementCheck);

// Protected Developer Global Tenant Directory & Approval Controls
router.use(authenticateCentralDeveloper);

router.get('/', controller.list);
router.get('/:tenantId', controller.detail);
router.post('/:tenantId/review', requireCentralPermission('tenants:manage'), validateRequest(reviewSchema), controller.review);
router.post('/:tenantId/activate', requireCentralRole(['DEVELOPER_OWNER', 'SYSTEM_ADMIN', 'BILLING_ADMIN']), validateRequest(activateSchema), controller.activate);

module.exports = router;
