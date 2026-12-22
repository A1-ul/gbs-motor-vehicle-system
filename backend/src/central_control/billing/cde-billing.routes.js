'use strict';

const express = require('express');
const { z } = require('zod');
const controller = require('./cde-billing.controller');
const { authenticateCentralDeveloper } = require('../identity/cde-auth.middleware');
const { requireCentralPermission, requireCentralRole } = require('../governance/cde-rbac.middleware');
const { validateRequest } = require('../../middleware/validation.middleware');

const router = express.Router();

const createPlanSchema = z.object({
  systemId: z.string().min(3).max(80),
  planCode: z.string().min(3).max(80),
  planName: z.string().min(3).max(180),
  institutionTier: z.string().min(2).max(64).optional(),
  pricingModel: z.enum([
    'PER_STUDENT', 'PER_PATIENT', 'PER_FACILITY', 'PER_EMPLOYEE', 'PER_MEMBER',
    'PER_TRANSACTION', 'PER_INSTITUTION', 'FIXED_MONTHLY', 'FIXED_ANNUAL',
    'USAGE_BASED', 'HYBRID', 'ENTERPRISE_AGREEMENT', 'CUSTOM_DEVELOPER_APPROVED'
  ]),
  currency: z.string().min(3).max(8).optional().default('GHS'),
  unitPrice: z.number().min(0).optional().default(0),
  baseFee: z.number().min(0).optional().default(0),
  billingCycle: z.enum(['MONTHLY', 'ANNUAL', 'PER_TERM', 'USAGE', 'CUSTOM']).optional().default('MONTHLY'),
  taxRatePercent: z.number().min(0).max(100).optional().default(0),
  discountRules: z.array(z.any()).optional(),
  gracePeriodDays: z.number().int().min(0).max(180).optional().default(14),
  effectiveFrom: z.string().optional().nullable(),
  effectiveTo: z.string().optional().nullable(),
  submitForApproval: z.boolean().optional().default(true),
  notes: z.string().max(500).optional().nullable()
});

const quoteSchema = z.object({
  planIdOrCode: z.string().min(3).max(80),
  quantity: z.number().int().min(1).max(1000000).optional().default(1),
  discountPercent: z.number().min(0).max(100).optional().default(0)
});

const agreementSchema = z.object({
  tenantId: z.string().uuid(),
  planId: z.string().uuid(),
  contractedQuantity: z.number().int().min(1).max(1000000).optional().default(1),
  agreedDiscountPercent: z.number().min(0).max(100).optional().default(0),
  renewalDays: z.number().int().min(1).max(3650).optional()
});

const invoiceSchema = z.object({
  agreementId: z.string().uuid(),
  quantityOverride: z.number().int().min(1).max(1000000).optional().nullable(),
  dueDays: z.number().int().min(1).max(180).optional().default(14)
});

const initiatePaymentSchema = z.object({
  invoiceId: z.string().uuid(),
  providerCode: z.enum(['GHANA_MOMO', 'BANK_TRANSFER', 'PAYSTACK', 'INTERNATIONAL_GATEWAY', 'REGIONAL_PROVIDER']),
  merchantAccountId: z.string().min(3).max(120),
  idempotencyKey: z.string().min(6).max(128).optional().nullable()
});

const verifyCallbackSchema = z.object({
  transactionUid: z.string().min(4).max(64).optional(),
  providerCode: z.string().min(3).max(40).optional(),
  merchantAccountId: z.string().max(120).optional(),
  tenantId: z.string().max(64).optional(),
  invoiceId: z.string().max(64).optional(),
  providerTxRef: z.string().max(160).optional(),
  confirmedAmount: z.number().optional(),
  currency: z.string().max(8).optional(),
  webhookSignature: z.string().max(256).optional().nullable(),
  frontendSuccess: z.boolean().optional()
}).passthrough();

const activateSchema = z.object({
  validDays: z.number().int().min(1).max(3650).optional().default(365)
});

// Public backend payment provider callback webhook (strictly signature-verified; NEVER trusts frontend success)
router.post('/payments/verify-callback', validateRequest(verifyCallbackSchema), controller.verifyCallback);

// Protected Central Billing & Pricing Engine routes
router.use(authenticateCentralDeveloper);

router.get('/providers', controller.listProviders);
router.get('/plans', controller.listPlans);
router.post('/plans', requireCentralPermission('pricing:manage'), validateRequest(createPlanSchema), controller.createPlan);
router.post('/plans/:planId/approve', requireCentralRole(['DEVELOPER_OWNER', 'BILLING_ADMIN']), controller.approvePlan);
router.post('/quote', validateRequest(quoteSchema), controller.quote);

router.get('/agreements', controller.listAgreements);
router.post('/agreements', requireCentralPermission('pricing:manage'), validateRequest(agreementSchema), controller.createAgreement);

router.get('/invoices', controller.listInvoices);
router.post('/invoices', requireCentralPermission('pricing:manage'), validateRequest(invoiceSchema), controller.createInvoice);
router.post('/invoices/evaluate-overdue', requireCentralPermission('subscriptions:manage'), controller.evaluateOverdue);

router.get('/payments', controller.listPayments);
router.post('/payments/initiate', requireCentralPermission('payments:verify'), validateRequest(initiatePaymentSchema), controller.initiatePayment);
router.post('/payments/:txId/settle', requireCentralPermission('payments:verify'), controller.settlePayment);
router.post('/payments/:txId/activate-subscription', requireCentralPermission('subscriptions:manage'), validateRequest(activateSchema), controller.activateSubscription);
router.get('/receipts', controller.listReceipts);

module.exports = router;
