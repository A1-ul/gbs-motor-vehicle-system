'use strict';

const express = require('express');
const { z } = require('zod');
const controller = require('./cde-localization.controller');
const { authenticateCentralDeveloper } = require('../identity/cde-auth.middleware');
const { requireCentralPermission, requireCentralRole } = require('../governance/cde-rbac.middleware');
const { validateRequest } = require('../../middleware/validation.middleware');

const router = express.Router();

const addCurrencySchema = z.object({
  currencyCode: z.string().min(3).max(8),
  currencyName: z.string().min(2).max(80),
  symbol: z.string().min(1).max(12),
  minorUnitDecimals: z.number().int().min(0).max(4).optional().default(2),
  defaultLocale: z.string().min(2).max(24).optional().default('en-US')
});

const recordRateSchema = z.object({
  baseCurrency: z.string().min(3).max(8),
  targetCurrency: z.string().min(3).max(8),
  rate: z.number().positive(),
  rateSource: z.string().min(2).max(80),
  validHours: z.number().int().min(1).max(720).optional().default(24),
  retrievedAt: z.string().optional().nullable(),
  notes: z.string().max(400).optional().nullable()
});

const convertSchema = z.object({
  amount: z.number().min(0),
  fromCurrency: z.string().min(3).max(8),
  toCurrency: z.string().min(3).max(8),
  asOfTimestamp: z.string().optional().nullable()
});

const languagePackSchema = z.object({
  languageCode: z.string().min(2).max(16),
  displayName: z.string().min(2).max(80),
  nativeName: z.string().min(2).max(80),
  direction: z.enum(['ltr', 'rtl']).optional().default('ltr'),
  fallbackLanguageCode: z.string().min(2).max(16).optional().default('en-GH'),
  dateFormatHint: z.string().max(32).optional().default('DD/MM/YYYY'),
  numberLocale: z.string().max(24).optional().default('en-GH'),
  status: z.enum(['DRAFT', 'APPROVED', 'DEPRECATED']).optional().default('APPROVED')
});

const translationSchema = z.object({
  languageCode: z.string().min(2).max(16),
  translationKey: z.string().min(2).max(120),
  translatedText: z.string().min(1).max(2000),
  domainCategory: z.enum(['UI', 'NOTIFICATION', 'LEGAL', 'FINANCIAL', 'CONTRACT', 'TAX', 'INVOICE', 'LICENSE']).optional().default('UI'),
  isLegalOrFinancial: z.boolean().optional().default(false),
  translatedByAuto: z.boolean().optional().default(false),
  autoApprove: z.boolean().optional().default(false)
});

const tenantLocaleSchema = z.object({
  languageCode: z.string().min(2).max(16),
  billingCurrency: z.string().min(3).max(8).optional().default('GHS'),
  displayCurrency: z.string().min(3).max(8).optional().default('GHS'),
  timezone: z.string().min(3).max(64).optional().default('Africa/Accra'),
  dateFormat: z.string().min(4).max(32).optional().default('DD/MM/YYYY')
});

const formatRegionalSchema = z.object({
  locale: z.string().min(2).max(24).optional().default('en-GH'),
  currency: z.string().min(3).max(8).optional().default('GHS'),
  amount: z.number().optional().default(0),
  isoDate: z.string().optional(),
  timezone: z.string().optional().default('Africa/Accra')
});

// Public / Product-Facing Approved Catalog & Resolved Translations
router.get('/currencies', controller.listCurrencies);
router.get('/languages', controller.listLanguages);
router.get('/translations/:languageCode', controller.resolveTranslations);
router.post('/format-regional', validateRequest(formatRegionalSchema), controller.formatRegional);

// Protected Central Currency & Multilingual Governance
router.use(authenticateCentralDeveloper);

router.get('/fx/provider-status', controller.fxProviderStatus);
router.post('/currencies', requireCentralPermission('currency:manage'), validateRequest(addCurrencySchema), controller.addCurrency);
router.get('/fx/rates', controller.listRates);
router.post('/fx/rates', requireCentralPermission('currency:manage'), validateRequest(recordRateSchema), controller.recordRate);
router.post('/fx/convert', validateRequest(convertSchema), controller.convert);
router.get('/fx/invoice-audit/:invoiceId', controller.invoiceCurrencyAudit);

router.post('/languages', requireCentralRole(['DEVELOPER_OWNER', 'SYSTEM_ADMIN']), validateRequest(languagePackSchema), controller.upsertLanguage);
router.post('/translations', requireCentralRole(['DEVELOPER_OWNER', 'SYSTEM_ADMIN', 'BILLING_ADMIN']), validateRequest(translationSchema), controller.upsertTranslation);
router.post('/translations/:translationId/approve', requireCentralRole(['DEVELOPER_OWNER', 'BILLING_ADMIN']), controller.approveTranslation);

router.get('/tenants/:tenantId/locale', controller.getTenantLocale);
router.put('/tenants/:tenantId/locale', requireCentralRole(['DEVELOPER_OWNER', 'SYSTEM_ADMIN', 'BILLING_ADMIN']), validateRequest(tenantLocaleSchema), controller.setTenantLocale);

module.exports = router;
