'use strict';

const express = require('express');
const { z } = require('zod');
const reviewService = require('./developer-review.service');
const provisioningEngine = require('./provisioning-engine.service');
const registryStudio = require('./registry-studio.service');
const { validateRequest } = require('../middleware/validation.middleware');

const router = express.Router();

const reviewActionSchema = z.object({
  action: z.enum(['START_REVIEW', 'START_DOCUMENT_VERIFICATION', 'REQUEST_CORRECTIONS', 'ADD_NOTE', 'APPROVE', 'REJECT']),
  internalNotes: z.string().max(2000).optional(),
  applicantFeedback: z.string().max(2000).optional(),
  reason: z.string().max(2000).optional()
});

const verifyDocSchema = z.object({
  verificationStatus: z.enum(['VERIFIED', 'REJECTED', 'CORRECTION_REQUIRED']),
  reviewNotes: z.string().max(1000).optional()
});

const confirmPaymentSchema = z.object({
  provider: z.enum(['paystack', 'stripe', 'bank_transfer', 'mobile_money', 'manual_verified']).optional(),
  paymentReference: z.string().min(4).max(140),
  amountUsd: z.number().nonnegative(),
  currency: z.string().max(8).optional(),
  billingCycle: z.enum(['4_MONTHS', '8_MONTHS', '12_MONTHS', 'LIFETIME', 'MONTHLY', 'ANNUAL']).optional(),
  verificationNotes: z.string().max(1000).optional(),
  screenshotOnly: z.boolean().optional()
});

const provisionSchema = z.object({
  idempotencyKey: z.string().min(4).max(120).optional(),
  trialDays: z.number().int().min(1).max(365).optional(),
  simulatePartialFailure: z.boolean().optional()
});

const createProductSchema = z.object({
  productCode: z.string().min(3).max(64),
  productName: z.string().min(3).max(180),
  description: z.string().min(5).max(1500),
  productCategory: z.string().min(2).max(80).optional(),
  currentVersion: z.string().max(32).optional(),
  availabilityStatus: z.enum(['INACTIVE', 'UPCOMING']).optional(),
  supportedInstitutionTypes: z.array(z.string()).min(1),
  requiredRegistrationInfo: z.array(z.any()).optional(),
  requiredDocuments: z.array(z.any()).optional(),
  provisioningConfig: z.record(z.any()).optional(),
  subscriptionConfig: z.record(z.any()).optional(),
  onboardingInstructions: z.string().max(2000).optional(),
  serviceBaseUrl: z.string().max(255).optional().nullable(),
  isConfigurationComplete: z.boolean().optional()
});

const createTemplateSchema = z.object({
  templateCode: z.string().min(3).max(80).optional(),
  templateName: z.string().min(3).max(180),
  gbsProductId: z.string().optional(),
  productCode: z.string().optional(),
  categoryCode: z.string().max(64).optional().nullable(),
  countryCode: z.string().max(16).optional().nullable(),
  description: z.string().max(1500).optional(),
  submissionInstructions: z.string().max(2000).optional(),
  requiredDocuments: z.array(z.any()).optional(),
  sections: z.array(z.any()).min(1),
  conditionalRules: z.array(z.any()).optional(),
  publishNow: z.boolean().optional()
});

// -----------------------------------------------------------------------------
// Developer Onboarding Dashboard, Application Review & Provisioning
// -----------------------------------------------------------------------------
router.get('/overview', async (req, res, next) => {
  try {
    const data = await reviewService.getOnboardingOverviewAndList({
      status: req.query.status || null,
      productCode: req.query.productCode || null,
      categoryCode: req.query.categoryCode || null,
      search: req.query.search || null
    });
    res.status(200).json({ success: true, ...data });
  } catch (err) {
    next(err);
  }
});

router.get('/applications/:applicationId', async (req, res, next) => {
  try {
    const detail = await reviewService.getApplicationDetailForDeveloper(req.params.applicationId);
    res.status(200).json({ success: true, ...detail });
  } catch (err) {
    next(err);
  }
});

router.post('/applications/:applicationId/review', validateRequest(reviewActionSchema), async (req, res, next) => {
  try {
    const result = await reviewService.reviewApplicationAction({
      applicationId: req.params.applicationId,
      developer: req.developer,
      ...req.body
    });
    res.status(200).json({ success: true, ...result });
  } catch (err) {
    next(err);
  }
});

router.post('/applications/:applicationId/documents/:documentId/verify', validateRequest(verifyDocSchema), async (req, res, next) => {
  try {
    const out = await reviewService.verifyApplicationDocument({
      applicationId: req.params.applicationId,
      documentId: req.params.documentId,
      developer: req.developer,
      ...req.body
    });
    res.status(200).json({ success: true, ...out });
  } catch (err) {
    next(err);
  }
});

router.post('/applications/:applicationId/documents/:documentId/signed-url', async (req, res, next) => {
  try {
    const out = await reviewService.issueDeveloperSignedDocumentUrl(
      req.params.applicationId,
      req.params.documentId,
      req.developer.id
    );
    res.status(200).json({ success: true, ...out });
  } catch (err) {
    next(err);
  }
});

router.post('/applications/:applicationId/payments/confirm', validateRequest(confirmPaymentSchema), async (req, res, next) => {
  try {
    const out = await reviewService.confirmVerifiedOnboardingPayment({
      applicationId: req.params.applicationId,
      developer: req.developer,
      ...req.body
    });
    res.status(200).json({ success: true, ...out });
  } catch (err) {
    next(err);
  }
});

router.post('/applications/:applicationId/provision', validateRequest(provisionSchema), async (req, res, next) => {
  try {
    const out = await provisioningEngine.provisionApprovedApplication({
      applicationId: req.params.applicationId,
      developer: req.developer,
      ...req.body
    });
    res.status(200).json({ success: true, ...out });
  } catch (err) {
    next(err);
  }
});

// -----------------------------------------------------------------------------
// GBS Product Registry Management
// -----------------------------------------------------------------------------
router.get('/products', async (_req, res, next) => {
  try {
    const products = await registryStudio.listAllProductsForDeveloper();
    res.status(200).json({ success: true, count: products.length, products });
  } catch (err) {
    next(err);
  }
});

router.post('/products', validateRequest(createProductSchema), async (req, res, next) => {
  try {
    const product = await registryStudio.createGbsProduct(req.body, req.developer);
    res.status(201).json({ success: true, product });
  } catch (err) {
    next(err);
  }
});

router.patch('/products/:productId', async (req, res, next) => {
  try {
    const product = await registryStudio.updateGbsProduct(req.params.productId, req.body || {}, req.developer);
    res.status(200).json({ success: true, product });
  } catch (err) {
    next(err);
  }
});

router.post('/products/:productId/availability', async (req, res, next) => {
  try {
    const product = await registryStudio.setProductAvailability(
      req.params.productId,
      req.body?.availabilityStatus || 'ACTIVE',
      req.developer
    );
    res.status(200).json({ success: true, product });
  } catch (err) {
    next(err);
  }
});

// -----------------------------------------------------------------------------
// Versioned Form Template Studio
// -----------------------------------------------------------------------------
router.get('/templates', async (_req, res, next) => {
  try {
    const templates = await registryStudio.listTemplatesForDeveloper();
    res.status(200).json({ success: true, count: templates.length, templates });
  } catch (err) {
    next(err);
  }
});

router.post('/templates', validateRequest(createTemplateSchema), async (req, res, next) => {
  try {
    const out = await registryStudio.createTemplateWithVersion(req.body, req.developer);
    res.status(201).json({ success: true, ...out });
  } catch (err) {
    next(err);
  }
});

router.post('/templates/:templateId/versions', async (req, res, next) => {
  try {
    const out = await registryStudio.createNewTemplateVersion(req.params.templateId, req.body || {}, req.developer);
    res.status(201).json({ success: true, ...out });
  } catch (err) {
    next(err);
  }
});

router.post('/templates/:templateId/versions/:versionId/publish', async (req, res, next) => {
  try {
    const bundle = await registryStudio.publishTemplateVersion(req.params.templateId, req.params.versionId, req.developer);
    res.status(200).json({ success: true, bundle });
  } catch (err) {
    next(err);
  }
});

router.post('/templates/:templateId/rollback', async (req, res, next) => {
  try {
    const out = await registryStudio.rollbackTemplateVersion(
      req.params.templateId,
      req.body?.targetVersionId,
      req.developer
    );
    res.status(200).json({ success: true, ...out });
  } catch (err) {
    next(err);
  }
});

router.post('/templates/:templateId/duplicate', async (req, res, next) => {
  try {
    const out = await registryStudio.duplicateTemplate(req.params.templateId, req.body || {}, req.developer);
    res.status(201).json({ success: true, ...out });
  } catch (err) {
    next(err);
  }
});

router.get('/templates/:templateId/preview', async (req, res, next) => {
  try {
    const bundle = await registryStudio.previewTemplateVersion(req.params.templateId, req.query.versionId || null);
    res.status(200).json({ success: true, bundle });
  } catch (err) {
    next(err);
  }
});

module.exports = router;
