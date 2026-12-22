'use strict';

const express = require('express');
const { z } = require('zod');
const onboardingService = require('./onboarding.service');
const { readPrivateDocumentBySignedToken } = require('./document-vault.service');
const { validateRequest } = require('../middleware/validation.middleware');
const { authenticate } = require('../middleware/auth.middleware');
const { enforceTenantIsolation } = require('../middleware/tenant-isolation.middleware');
const { requireRole } = require('../middleware/rbac.middleware');
const { ROLES } = require('../config/constants');

const router = express.Router();

const startApplicationSchema = z.object({
  productCode: z.string().min(2).max(64),
  categoryCode: z.string().min(2).max(64),
  institutionName: z.string().min(2).max(220),
  institutionType: z.string().min(2).max(100).optional(),
  ownershipClassification: z.string().min(2).max(80),
  authorizationStatus: z.string().max(80).optional(),
  country: z.string().min(2).max(100),
  countryCode: z.string().min(2).max(16).optional(),
  regionOrState: z.string().min(2).max(120),
  districtOrArea: z.string().max(120).optional().nullable(),
  physicalAddress: z.string().min(3).max(400),
  officialEmail: z.string().email().max(180),
  officialPhone: z.string().min(6).max(48),
  website: z.string().max(255).optional().nullable(),
  registrationNumber: z.string().max(120).optional().nullable(),
  taxOrLicenseNumber: z.string().max(120).optional().nullable(),
  authorizedRepName: z.string().min(2).max(160),
  authorizedRepRole: z.string().min(2).max(120),
  authorizedRepEmail: z.string().email().max(180).optional(),
  authorizedRepPhone: z.string().min(6).max(48).optional(),
  administratorName: z.string().min(2).max(160).optional(),
  administratorEmail: z.string().email().max(180).optional(),
  administratorPhone: z.string().min(6).max(48).optional(),
  adminPassword: z.string().min(8).max(128).optional(),
  selectedPlanCode: z.string().max(40).optional(),
  selectedBillingCycle: z.enum(['4_MONTHS', '8_MONTHS', '12_MONTHS', 'LIFETIME', 'MONTHLY', 'ANNUAL']).optional(),
  termsAccepted: z.boolean().optional(),
  privacyAccepted: z.boolean().optional(),
  dataProtectionConsent: z.boolean().optional(),
  responses: z.record(z.any()).optional(),
  status: z.string().optional()
});

const trackApplicationSchema = z.object({
  referenceNumber: z.string().min(5).max(64),
  resumeToken: z.string().min(8).max(160)
});

const saveDraftSchema = z.object({
  resumeToken: z.string().min(8).max(160).optional(),
  responses: z.record(z.any()).optional(),
  selectedPlanCode: z.string().max(40).optional(),
  selectedBillingCycle: z.enum(['4_MONTHS', '8_MONTHS', '12_MONTHS', 'LIFETIME', 'MONTHLY', 'ANNUAL']).optional(),
  termsAccepted: z.boolean().optional(),
  privacyAccepted: z.boolean().optional(),
  dataProtectionConsent: z.boolean().optional(),
  status: z.string().optional()
});

const uploadDocSchema = z.object({
  resumeToken: z.string().min(8).max(160).optional(),
  documentCategory: z.string().min(2).max(80),
  documentName: z.string().min(2).max(180).optional(),
  originalFilename: z.string().min(2).max(255),
  mimeType: z.string().min(3).max(120),
  contentBase64: z.string().min(4),
  expiryDate: z.string().max(32).optional().nullable()
});

const submitApplicationSchema = z.object({
  resumeToken: z.string().min(8).max(160).optional(),
  termsAccepted: z.boolean().optional(),
  privacyAccepted: z.boolean().optional(),
  dataProtectionConsent: z.boolean().optional(),
  administratorName: z.string().min(2).max(160).optional(),
  administratorEmail: z.string().email().max(180).optional(),
  administratorPhone: z.string().min(6).max(48).optional(),
  adminPassword: z.string().min(8).max(128).optional()
});

const additionalProductSchema = z.object({
  productCode: z.string().min(2).max(64),
  categoryCode: z.string().min(2).max(64).optional(),
  countryCode: z.string().min(2).max(16).optional(),
  selectedPlanCode: z.string().max(40).optional(),
  selectedBillingCycle: z.enum(['4_MONTHS', '8_MONTHS', '12_MONTHS', 'LIFETIME', 'MONTHLY', 'ANNUAL']).optional(),
  termsAccepted: z.boolean().optional(),
  privacyAccepted: z.boolean().optional(),
  dataProtectionConsent: z.boolean().optional(),
  responses: z.record(z.any()).optional()
});

function extractResumeToken(req) {
  return req.headers['x-onboarding-resume-token'] || req.body?.resumeToken || req.query?.resumeToken || '';
}

// -----------------------------------------------------------------------------
// Public Catalog & Dynamic Form Resolution
// -----------------------------------------------------------------------------
router.get('/categories', async (_req, res, next) => {
  try {
    const categories = await onboardingService.listCategories();
    res.status(200).json({ success: true, count: categories.length, categories });
  } catch (err) {
    next(err);
  }
});

router.get('/products', async (req, res, next) => {
  try {
    const products = await onboardingService.listProducts({ categoryCode: req.query.categoryCode || null });
    res.status(200).json({ success: true, count: products.length, products });
  } catch (err) {
    next(err);
  }
});

router.get('/form-schema', async (req, res, next) => {
  try {
    const productCode = String(req.query.productCode || '').trim();
    if (!productCode) {
      return res.status(400).json({ success: false, error: { code: 'PRODUCT_CODE_REQUIRED', message: 'Query parameter productCode is required.' } });
    }
    const form = await onboardingService.resolveDynamicForm({
      productCode,
      categoryCode: req.query.categoryCode || null,
      countryCode: req.query.countryCode || null
    });
    res.status(200).json({ success: true, form });
  } catch (err) {
    next(err);
  }
});

router.post('/form-schema/evaluate', async (req, res, next) => {
  try {
    const { productCode, categoryCode = null, countryCode = null, responses = {}, uploadedDocCategories = [] } = req.body || {};
    if (!productCode) {
      return res.status(400).json({ success: false, error: { code: 'PRODUCT_CODE_REQUIRED', message: 'productCode is required.' } });
    }
    const out = await onboardingService.previewDynamicFormEvaluation({
      productCode,
      categoryCode,
      countryCode,
      responses,
      uploadedDocCategories
    });
    res.status(200).json({ success: true, ...out });
  } catch (err) {
    next(err);
  }
});

// -----------------------------------------------------------------------------
// Public Applicant Draft, Resume, Private Document Vault & Submission Endpoints
// -----------------------------------------------------------------------------
router.post('/applications', validateRequest(startApplicationSchema), async (req, res, next) => {
  try {
    const result = await onboardingService.startApplication(req.body);
    res.status(201).json({ success: true, ...result });
  } catch (err) {
    next(err);
  }
});

router.post('/applications/track', validateRequest(trackApplicationSchema), async (req, res, next) => {
  try {
    const detail = await onboardingService.getApplicationDetailForApplicant(req.body);
    res.status(200).json({ success: true, ...detail });
  } catch (err) {
    next(err);
  }
});

router.patch('/applications/:referenceNumber/draft', validateRequest(saveDraftSchema), async (req, res, next) => {
  try {
    const out = await onboardingService.saveApplicationDraft({
      referenceNumber: req.params.referenceNumber,
      resumeToken: extractResumeToken(req),
      payload: req.body
    });
    res.status(200).json({ success: true, ...out });
  } catch (err) {
    next(err);
  }
});

router.post('/applications/:referenceNumber/documents', validateRequest(uploadDocSchema), async (req, res, next) => {
  try {
    const out = await onboardingService.uploadApplicationDocument({
      referenceNumber: req.params.referenceNumber,
      resumeToken: extractResumeToken(req),
      documentPayload: req.body
    });
    res.status(201).json({ success: true, ...out });
  } catch (err) {
    next(err);
  }
});

router.post('/applications/:referenceNumber/documents/:documentId/signed-url', async (req, res, next) => {
  try {
    const out = await onboardingService.issueApplicantSignedDocumentUrl({
      referenceNumber: req.params.referenceNumber,
      resumeToken: extractResumeToken(req),
      documentId: req.params.documentId
    });
    res.status(200).json({ success: true, ...out });
  } catch (err) {
    next(err);
  }
});

// Private temporary signed-URL document download (NEVER publicly accessible without valid unexpired HMAC token)
router.get('/documents/download/:documentId', async (req, res, next) => {
  try {
    const token = String(req.query.token || '');
    const { doc, buffer } = await readPrivateDocumentBySignedToken(req.params.documentId, token);
    res.setHeader('Content-Type', doc.mime_type);
    res.setHeader('Cache-Control', 'no-store, private');
    res.setHeader('Content-Disposition', `inline; filename="${String(doc.original_filename || 'document').replace(/"/g, '')}"`);
    res.status(200).send(buffer);
  } catch (err) {
    next(err);
  }
});

router.post('/applications/:referenceNumber/submit', validateRequest(submitApplicationSchema), async (req, res, next) => {
  try {
    const out = await onboardingService.submitApplication({
      referenceNumber: req.params.referenceNumber,
      resumeToken: extractResumeToken(req),
      payload: req.body
    });
    res.status(200).json({ success: true, ...out });
  } catch (err) {
    next(err);
  }
});

router.post('/applications/:referenceNumber/cancel', async (req, res, next) => {
  try {
    const out = await onboardingService.cancelApplicationByApplicant({
      referenceNumber: req.params.referenceNumber,
      resumeToken: extractResumeToken(req),
      reason: req.body?.reason || 'Cancelled by applicant'
    });
    res.status(200).json({ success: true, ...out });
  } catch (err) {
    next(err);
  }
});

// -----------------------------------------------------------------------------
// Existing Verified Institution: Multi-Product Request & Connected Products
// -----------------------------------------------------------------------------
router.post(
  '/institutions/additional-product',
  authenticate,
  enforceTenantIsolation,
  requireRole(ROLES.TENANT_ADMIN),
  validateRequest(additionalProductSchema),
  async (req, res, next) => {
    try {
      const out = await onboardingService.requestAdditionalProductForInstitution(req.tenantId, req.user, req.body);
      res.status(201).json({ success: true, ...out });
    } catch (err) {
      next(err);
    }
  }
);

router.get(
  '/institutions/my-products',
  authenticate,
  enforceTenantIsolation,
  requireRole(ROLES.TENANT_ADMIN),
  async (req, res, next) => {
    try {
      const out = await onboardingService.listTenantProductsAndApplications(req.tenantId);
      res.status(200).json({ success: true, ...out });
    } catch (err) {
      next(err);
    }
  }
);

module.exports = router;
