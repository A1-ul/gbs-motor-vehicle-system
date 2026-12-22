'use strict';

const express = require('express');
const { z } = require('zod');
const controller = require('./cde-licensing.controller');
const { authenticateCentralDeveloper } = require('../identity/cde-auth.middleware');
const { requireCentralPermission, requireCentralRole } = require('../governance/cde-rbac.middleware');
const { validateRequest } = require('../../middleware/validation.middleware');

const router = express.Router();

const issueLicenseSchema = z.object({
  tenantId: z.string().uuid(),
  licenseType: z.enum(['TRIAL', 'STANDARD', 'PROFESSIONAL', 'ENTERPRISE', 'LIFETIME', 'CUSTOM']).optional().default('STANDARD'),
  permittedFeatures: z.array(z.string().min(2).max(80)).min(1).optional().default(['CORE_OPERATIONS']),
  subscriptionReference: z.string().max(120).optional().nullable(),
  validDays: z.number().int().min(1).max(36500).optional().default(365),
  approvedLogoUrl: z.string().max(500).optional().nullable(),
  supersedeExisting: z.boolean().optional().default(true)
});

const verifyLicenseSchema = z.object({
  licenseUid: z.string().min(4).max(64),
  digitalSignature: z.string().min(16).max(256),
  canonicalPayload: z.record(z.string(), z.any()).optional().nullable(),
  expectedSystemId: z.string().max(80).optional().nullable(),
  expectedTenantCode: z.string().max(80).optional().nullable()
});

const revokeLicenseSchema = z.object({
  reason: z.string().min(5).max(500),
  approvalReference: z.string().uuid().optional().nullable()
});

const submitBrandingSchema = z.object({
  tenantId: z.string().uuid(),
  institutionName: z.string().min(3).max(200),
  logoUrl: z.string().max(500).optional().nullable(),
  logoSha256: z.string().max(64).optional().nullable(),
  brandColors: z.record(z.string(), z.string()).optional(),
  documentBranding: z.record(z.string(), z.any()).optional(),
  loginPageBranding: z.record(z.string(), z.any()).optional(),
  officialReportBranding: z.record(z.string(), z.any()).optional(),
  gbsAttributionPreserved: z.boolean().optional(),
  removeGbsAttribution: z.boolean().optional(),
  submittedByEmail: z.string().email().optional()
}).passthrough();

const reviewBrandingSchema = z.object({
  action: z.enum(['APPROVE', 'REJECT', 'REQUEST_CORRECTIONS']),
  reviewNote: z.string().max(500).optional()
});

// Public / Product-Facing Verification & Active Approved Branding Lookup
router.post('/verify', validateRequest(verifyLicenseSchema), controller.verifyLicense);
router.get('/branding/active/:tenantCode', controller.getActiveBranding);

// Protected Central License Issuance & Developer Branding Governance
router.use(authenticateCentralDeveloper);

router.get('/licenses', controller.listLicenses);
router.post('/licenses', requireCentralPermission('licenses:manage'), validateRequest(issueLicenseSchema), controller.issueLicense);
router.post('/licenses/:licenseId/revoke', requireCentralPermission('licenses:manage'), validateRequest(revokeLicenseSchema), controller.revokeLicense);

router.get('/branding/requests', controller.listBrandingRequests);
router.post('/branding/requests', validateRequest(submitBrandingSchema), controller.submitBranding);
router.post('/branding/requests/:requestId/review', requireCentralRole(['DEVELOPER_OWNER', 'SYSTEM_ADMIN']), validateRequest(reviewBrandingSchema), controller.reviewBranding);

module.exports = router;
