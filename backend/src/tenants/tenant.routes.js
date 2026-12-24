'use strict';

const express = require('express');
const { z } = require('zod');
const tenantService = require('./tenant.service');
const { validateRequest } = require('../middleware/validation.middleware');
const { authenticate, authenticateAllowLockedBilling } = require('../middleware/auth.middleware');
const { enforceTenantIsolation } = require('../middleware/tenant-isolation.middleware');
const { requireRole, requirePermission } = require('../middleware/rbac.middleware');
const { ROLES } = require('../config/constants');

const router = express.Router();

const registerInstitutionSchema = z.object({
  institutionName: z.string().min(2).max(200),
  institutionType: z.string().min(2).max(80),
  country: z.string().min(2).max(100),
  region: z.string().min(2).max(120),
  city: z.string().min(2).max(120),
  physicalAddress: z.string().min(4).max(300),
  gpsLatitude: z.number().min(-90).max(90).optional(),
  gpsLongitude: z.number().min(-180).max(180).optional(),
  officialEmail: z.string().email().max(180),
  officialPhone: z.string().min(6).max(40),
  website: z.string().max(255).optional(),
  registrationNumber: z.string().min(2).max(100),
  businessLicenseNumber: z.string().min(2).max(100),
  taxIdNumber: z.string().min(2).max(100),
  institutionLogoUrl: z.string().max(500).optional(),
  repFullName: z.string().min(2).max(160),
  repPosition: z.string().min(2).max(100),
  repEmail: z.string().email().max(180),
  repPhone: z.string().min(6).max(40),
  administratorName: z.string().min(2).max(160),
  administratorEmail: z.string().email().max(180),
  administratorPhone: z.string().min(6).max(40),
  adminPassword: z.string().min(8).max(128),
  confirmPassword: z.string().min(8).max(128),
  termsAccepted: z.literal(true),
  privacyAccepted: z.literal(true),
  dataProcessingConsent: z.literal(true),
  planCode: z.string().max(40).optional(),
  billingCycle: z.enum(['MONTHLY', 'ANNUAL', '4_MONTHS', '8_MONTHS', '12_MONTHS', 'LIFETIME']).optional()
});

const checkoutSchema = z.object({
  planCode: z.string().min(2).max(40),
  billingCycle: z.enum(['MONTHLY', 'ANNUAL', '4_MONTHS', '8_MONTHS', '12_MONTHS', 'LIFETIME']).optional(),
  callbackUrl: z.string().url().optional()
});

const requestOtpSchema = z.object({
  tenantCode: z.string().min(3).max(40),
  channel: z.enum(['EMAIL', 'PHONE'])
});

const confirmOtpSchema = z.object({
  tenantCode: z.string().min(3).max(40),
  channel: z.enum(['EMAIL', 'PHONE']),
  code: z.string().min(4).max(12)
});

const verifyPaystackSchema = z.object({
  reference: z.string().min(3).max(120)
});

const supportMessageSchema = z.object({
  messageText: z.string().min(1).max(2000),
  channel: z.enum(['IN_SYSTEM', 'WHATSAPP']).optional().default('IN_SYSTEM')
});

const supportCallSchema = z.object({
  callMode: z.enum(['VIDEO', 'VOICE']).optional().default('VIDEO')
});

const brandingUpdateSchema = z.object({
  organizationName: z.string().min(2).max(180),
  logoUrl: z.string().max(1500000).optional().nullable()
});

const locationPingSchema = z.object({
  branchName: z.string().min(2).max(160).optional(),
  latitude: z.number().min(-90).max(90),
  longitude: z.number().min(-180).max(180),
  accuracyMeters: z.number().nonnegative().optional(),
  onlineStatus: z.enum(['ONLINE', 'IDLE', 'OFFLINE', 'EMERGENCY']).optional(),
  activeMachinesCount: z.number().int().nonnegative().optional(),
  emergencyFlag: z.boolean().optional(),
  country: z.string().max(100).optional(),
  region: z.string().max(120).optional(),
  city: z.string().max(120).optional()
});

// Public institution onboarding application & active plan catalog
router.post('/register', validateRequest(registerInstitutionSchema), async (req, res, next) => {
  try {
    const result = await tenantService.submitTenantRegistration(req.body);
    res.status(201).json({ success: true, ...result });
  } catch (err) {
    next(err);
  }
});

router.get('/plans', async (_req, res, next) => {
  try {
    const plans = await tenantService.getPlans();
    res.status(200).json({ success: true, plans, renewalPolicy: tenantService.getRenewalPolicy() });
  } catch (err) {
    next(err);
  }
});

router.get('/renewal-policy', (_req, res) => {
  res.status(200).json({ success: true, renewalPolicy: tenantService.getRenewalPolicy() });
});

router.post('/verify-contact/request', validateRequest(requestOtpSchema), async (req, res, next) => {
  try {
    const out = await tenantService.requestOnboardingVerification(req.body);
    res.status(200).json({ success: true, ...out });
  } catch (err) {
    next(err);
  }
});

router.post('/verify-contact/confirm', validateRequest(confirmOtpSchema), async (req, res, next) => {
  try {
    const out = await tenantService.confirmOnboardingVerification(req.body);
    res.status(200).json({ success: true, ...out });
  } catch (err) {
    next(err);
  }
});

router.post('/webhooks/payment', async (req, res, next) => {
  try {
    const paystackSig = req.get('x-paystack-signature');
    const sig = paystackSig || req.get('x-gbs-signature') || req.get('stripe-signature');
    const out = await tenantService.processPaymentWebhook({
      rawBody: req.rawBody || JSON.stringify(req.body),
      signature: sig,
      payload: req.body,
      isPaystackHeader: Boolean(paystackSig)
    });
    res.status(200).json({ success: true, ...out });
  } catch (err) {
    next(err);
  }
});

// Tenant branch/machine GPS heartbeat submission (write-only for tenants; view is Developer-only)
router.post(
  '/me/location/ping',
  authenticate,
  enforceTenantIsolation,
  validateRequest(locationPingSchema),
  async (req, res, next) => {
    try {
      const result = await tenantService.recordBranchLocationPing(req.tenantId, req.body);
      res.status(200).json({ success: true, ...result });
    } catch (err) {
      next(err);
    }
  }
);

// Tenant Admin own subscription & billing management (accessible even when locked due to expiry so admin can renew & unlock)
router.get(
  '/me/subscription',
  authenticateAllowLockedBilling,
  enforceTenantIsolation,
  requireRole(ROLES.TENANT_ADMIN),
  async (req, res, next) => {
    try {
      const data = await tenantService.getTenantSubscriptionOverview(req.tenantId);
      res.status(200).json({ success: true, ...data });
    } catch (err) {
      next(err);
    }
  }
);

router.get(
  '/me/invoices',
  authenticateAllowLockedBilling,
  enforceTenantIsolation,
  requireRole(ROLES.TENANT_ADMIN),
  requirePermission('billing:manage_tenant'),
  async (req, res, next) => {
    try {
      const invoices = await tenantService.listTenantInvoices(req.tenantId);
      res.status(200).json({ success: true, count: invoices.length, invoices });
    } catch (err) {
      next(err);
    }
  }
);

router.get(
  '/me/invoices/:invoiceId',
  authenticateAllowLockedBilling,
  enforceTenantIsolation,
  requireRole(ROLES.TENANT_ADMIN),
  requirePermission('billing:manage_tenant'),
  async (req, res, next) => {
    try {
      const invoice = await tenantService.getTenantInvoiceDetail(req.tenantId, req.params.invoiceId);
      res.status(200).json({ success: true, invoice });
    } catch (err) {
      next(err);
    }
  }
);

router.post(
  '/me/checkout',
  authenticateAllowLockedBilling,
  enforceTenantIsolation,
  requireRole(ROLES.TENANT_ADMIN),
  requirePermission('billing:manage_tenant'),
  validateRequest(checkoutSchema),
  async (req, res, next) => {
    try {
      const result = await tenantService.createSubscriptionCheckout(req.tenantId, req.body, req.user);
      res.status(201).json({ success: true, ...result });
    } catch (err) {
      next(err);
    }
  }
);

router.post(
  '/me/payments/verify',
  authenticateAllowLockedBilling,
  enforceTenantIsolation,
  requireRole(ROLES.TENANT_ADMIN),
  requirePermission('billing:manage_tenant'),
  validateRequest(verifyPaystackSchema),
  async (req, res, next) => {
    try {
      const result = await tenantService.verifyPaystackTransaction(req.tenantId, req.body.reference);
      res.status(200).json({ success: true, ...result });
    } catch (err) {
      next(err);
    }
  }
);

// Direct Tenant-Admin <-> GBS Platform Support (Developer Authority) Messaging, WhatsApp & Voice/Video Calls
router.get(
  '/me/developer-support',
  authenticate,
  enforceTenantIsolation,
  requireRole(ROLES.TENANT_ADMIN),
  async (req, res, next) => {
    try {
      const supportSvc = require('../developer/developer-support-channel.service');
      const data = await supportSvc.getTenantSupportChannel(req.tenantId);
      res.status(200).json({ success: true, ...data });
    } catch (err) {
      next(err);
    }
  }
);

router.post(
  '/me/developer-support/messages',
  authenticate,
  enforceTenantIsolation,
  requireRole(ROLES.TENANT_ADMIN),
  validateRequest(supportMessageSchema),
  async (req, res, next) => {
    try {
      const supportSvc = require('../developer/developer-support-channel.service');
      const out = await supportSvc.sendMessageFromTenantAdmin(req.tenantId, req.user, req.body);
      res.status(201).json({ success: true, ...out });
    } catch (err) {
      next(err);
    }
  }
);

router.post(
  '/me/developer-support/calls',
  authenticate,
  enforceTenantIsolation,
  requireRole(ROLES.TENANT_ADMIN),
  validateRequest(supportCallSchema),
  async (req, res, next) => {
    try {
      const supportSvc = require('../developer/developer-support-channel.service');
      const out = await supportSvc.initiateSupportCall({
        tenantId: req.tenantId,
        initiatedBy: 'TENANT_ADMIN',
        callerName: req.user.fullName,
        callerUserId: req.user.id,
        callMode: req.body.callMode
      });
      res.status(201).json({ success: true, ...out });
    } catch (err) {
      next(err);
    }
  }
);

router.post(
  '/me/developer-support/calls/:callUid/answer',
  authenticate,
  enforceTenantIsolation,
  requireRole(ROLES.TENANT_ADMIN),
  async (req, res, next) => {
    try {
      const supportSvc = require('../developer/developer-support-channel.service');
      const out = await supportSvc.answerSupportCall({
        callUid: req.params.callUid,
        actorType: 'TENANT_ADMIN',
        actorId: req.user.id,
        actorName: req.user.fullName,
        tenantId: req.tenantId
      });
      res.status(200).json({ success: true, ...out });
    } catch (err) {
      next(err);
    }
  }
);

router.post(
  '/me/developer-support/calls/:callUid/end',
  authenticate,
  enforceTenantIsolation,
  requireRole(ROLES.TENANT_ADMIN),
  async (req, res, next) => {
    try {
      const supportSvc = require('../developer/developer-support-channel.service');
      const out = await supportSvc.endSupportCall({
        callUid: req.params.callUid,
        tenantId: req.tenantId,
        status: req.body?.status === 'DECLINED' ? 'DECLINED' : 'ENDED'
      });
      res.status(200).json({ success: true, ...out });
    } catch (err) {
      next(err);
    }
  }
);

// Custom Organization Branding (Name + Logo reflected across dashboards & official documents)
router.get(
  '/me/branding',
  authenticate,
  enforceTenantIsolation,
  async (req, res, next) => {
    try {
      const brandingSvc = require('./branding.service');
      const branding = await brandingSvc.getTenantBranding(req.tenantId);
      res.status(200).json({ success: true, branding });
    } catch (err) {
      next(err);
    }
  }
);

router.put(
  '/me/branding',
  authenticate,
  enforceTenantIsolation,
  requireRole(ROLES.TENANT_ADMIN),
  validateRequest(brandingUpdateSchema),
  async (req, res, next) => {
    try {
      const brandingSvc = require('./branding.service');
      const branding = await brandingSvc.updateTenantBranding(req.tenantId, req.user, req.body, {
        ipAddress: req.ip
      });
      res.status(200).json({ success: true, branding });
    } catch (err) {
      next(err);
    }
  }
);

module.exports = router;
