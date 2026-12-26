'use strict';

const express = require('express');
const { z } = require('zod');
const { authenticateAllowLockedBilling } = require('../middleware/auth.middleware');
const { authenticateDeveloper } = require('../middleware/developer-auth.middleware');
const { requireRole } = require('../middleware/rbac.middleware');
const { validateRequest } = require('../middleware/validation.middleware');
const { assertNoForbiddenSecretFields } = require('./payment-providers.service');
const paymentEngine = require('./payment-engine.service');
const { buildPaymentReceiptPdfBuffer } = require('./payment-receipt.service');

const router = express.Router();

function rejectForbiddenPaymentSecretsMiddleware(req, _res, next) {
  try {
    assertNoForbiddenSecretFields(req.body);
    return next();
  } catch (err) {
    return next(err);
  }
}

const createInvoiceSchema = z.object({
  channelType: z.enum(['WORKSHOP_SERVICE', 'GBS_SUBSCRIPTION', 'BANK_SETTLEMENT']).optional().default('WORKSHOP_SERVICE'),
  serviceCategory: z.enum([
    'DIAGNOSTIC_SCAN', 'REPAIR_SERVICE', 'SPARE_PARTS', 'HEAVY_DUTY_INSPECTION',
    'MONTHLY_SUBSCRIPTION', 'RENEWAL_PLAN', 'SYSTEM_ACTIVATION', 'OTHER_SERVICE'
  ]).optional().default('DIAGNOSTIC_SCAN'),
  description: z.string().min(3).max(400),
  totalAmount: z.number().positive().max(100000000),
  currency: z.string().min(3).max(8).optional().default('GHS'),
  allowPartialPayment: z.boolean().optional().default(true),
  machineId: z.string().uuid().optional().nullable(),
  payerUserId: z.string().uuid().optional().nullable(),
  subscriptionInvoiceId: z.string().uuid().optional().nullable(),
  dueAt: z.string().datetime().optional().nullable()
});

const initiatePaymentSchema = z.object({
  invoiceId: z.string().min(3).max(80),
  providerCode: z.enum([
    'PAYSTACK', 'HUBTEL', 'MTN_MOMO', 'TELECEL_CASH', 'AT_MONEY',
    'VISA', 'MASTERCARD', 'BANK_TRANSFER', 'BANK_DEPOSIT'
  ]),
  paymentMethod: z.enum([
    'MTN_MOMO', 'TELECEL_CASH', 'AT_MONEY',
    'VISA', 'MASTERCARD', 'BANK_TRANSFER', 'BANK_DEPOSIT'
  ]),
  amount: z.number().positive().max(100000000).optional().nullable(),
  customerMomoNumber: z.string().max(32).optional().nullable(),
  idempotencyKey: z.string().min(4).max(120).optional().nullable(),
  callbackUrl: z.string().url().max(400).optional().nullable(),
  appUnavailable: z.boolean().optional().default(false)
});

const bankSubmissionSchema = z.object({
  transactionId: z.string().min(3).max(96),
  channelKind: z.enum(['BANK_TRANSFER', 'BANK_DEPOSIT', 'MOMO_AGENT_TRANSFER']),
  institutionOrNetwork: z.string().min(2).max(120),
  payerReference: z.string().min(3).max(120),
  submittedAmount: z.number().positive().max(100000000),
  proofNotes: z.string().max(500).optional().nullable(),
  proofAttachmentName: z.string().max(180).optional().nullable()
});

const reviewSubmissionSchema = z.object({
  decision: z.enum(['VERIFIED', 'REJECTED']),
  reviewNotes: z.string().max(500).optional().default('')
});

const cancelPaymentSchema = z.object({
  reason: z.string().max(300).optional().default('Cancelled by user')
});

const refundPaymentSchema = z.object({
  reason: z.string().min(5).max(400)
});

const retryPaymentSchema = z.object({
  providerCode: z.enum([
    'PAYSTACK', 'HUBTEL', 'MTN_MOMO', 'TELECEL_CASH', 'AT_MONEY',
    'VISA', 'MASTERCARD', 'BANK_TRANSFER', 'BANK_DEPOSIT'
  ]).optional().nullable(),
  paymentMethod: z.enum([
    'MTN_MOMO', 'TELECEL_CASH', 'AT_MONEY',
    'VISA', 'MASTERCARD', 'BANK_TRANSFER', 'BANK_DEPOSIT'
  ]).optional().nullable(),
  customerMomoNumber: z.string().max(32).optional().nullable(),
  appUnavailable: z.boolean().optional().default(false)
});

const updateGatewaySchema = z.object({
  isEnabled: z.boolean().optional(),
  companyAgentMomoNumber: z.string().max(32).optional().nullable(),
  companyAgentMomoName: z.string().max(160).optional().nullable()
});

// =========================================================================
// 1. SIGNED PROVIDER WEBHOOK RECEIVER (Unauthenticated; HMAC verified)
// =========================================================================
router.post('/webhooks/:providerCode', async (req, res, next) => {
  try {
    const rawBody = req.rawBody || JSON.stringify(req.body || {});
    const outcome = await paymentEngine.processSignedProviderWebhook({
      providerCode: req.params.providerCode,
      headers: req.headers,
      rawBody,
      body: req.body || {},
      ipAddress: req.ip,
      requestId: req.requestId || null
    });
    return res.status(200).json({
      success: true,
      code: outcome.code,
      duplicateIgnored: Boolean(outcome.duplicateIgnored),
      transaction: outcome.transaction,
      invoice: outcome.invoice
    });
  } catch (err) {
    return next(err);
  }
});

// =========================================================================
// 2. HIDDEN DEVELOPER PLATFORM PAYMENT CONSOLE ENDPOINTS
// =========================================================================
router.get('/developer/overview', authenticateDeveloper, async (_req, res, next) => {
  try {
    const data = await paymentEngine.getDeveloperPaymentOverview();
    return res.status(200).json({ success: true, code: 'OPERATION_SUCCESS', ...data });
  } catch (err) {
    return next(err);
  }
});

router.patch(
  '/developer/gateways/:providerCode',
  authenticateDeveloper,
  validateRequest(updateGatewaySchema),
  async (req, res, next) => {
    try {
      const gateway = await paymentEngine.updateDeveloperGatewayConfig({
        providerCode: req.params.providerCode,
        isEnabled: req.body.isEnabled,
        companyAgentMomoNumber: req.body.companyAgentMomoNumber,
        companyAgentMomoName: req.body.companyAgentMomoName,
        developerId: req.developer.id
      });
      return res.status(200).json({ success: true, code: 'UPDATE_SUCCESS', gateway });
    } catch (err) {
      return next(err);
    }
  }
);

router.post(
  '/developer/bank-submissions/:submissionId/review',
  authenticateDeveloper,
  validateRequest(reviewSubmissionSchema),
  async (req, res, next) => {
    try {
      const outcome = await paymentEngine.reviewBankOrAgentSubmission({
        submissionId: req.params.submissionId,
        actorType: 'DEVELOPER',
        actorId: req.developer.id,
        decision: req.body.decision,
        reviewNotes: req.body.reviewNotes,
        requestId: req.requestId || null
      });
      return res.status(200).json({
        success: true,
        code: outcome.code,
        submission: outcome.submission,
        transaction: outcome.transaction,
        invoice: outcome.invoice
      });
    } catch (err) {
      return next(err);
    }
  }
);

router.post(
  '/developer/transactions/:transactionId/refund',
  authenticateDeveloper,
  validateRequest(refundPaymentSchema),
  async (req, res, next) => {
    try {
      const outcome = await paymentEngine.refundPaymentTransaction({
        transactionId: req.params.transactionId,
        actorType: 'DEVELOPER',
        actorId: req.developer.id,
        reason: req.body.reason
      });
      return res.status(200).json({
        success: true,
        code: outcome.code,
        transaction: outcome.transaction,
        invoice: outcome.invoice
      });
    } catch (err) {
      return next(err);
    }
  }
);

router.post('/developer/transactions/:idOrRef/reconcile', authenticateDeveloper, async (req, res, next) => {
  try {
    const outcome = await paymentEngine.reconcileDeveloperTransaction({
      idOrRef: req.params.idOrRef,
      developerId: req.developer.id
    });
    return res.status(200).json({
      success: true,
      code: outcome.code,
      verified: outcome.verified,
      message: outcome.message,
      transaction: outcome.transaction,
      invoice: outcome.invoice || null
    });
  } catch (err) {
    return next(err);
  }
});

router.post('/developer/webhooks/:deliveryId/retry', authenticateDeveloper, async (req, res, next) => {
  try {
    const outcome = await paymentEngine.retryFailedWebhookDelivery({
      deliveryId: req.params.deliveryId,
      developerId: req.developer.id
    });
    return res.status(200).json({
      success: true,
      code: outcome.code,
      webhook: outcome.webhook,
      transaction: outcome.transaction,
      invoice: outcome.invoice
    });
  } catch (err) {
    return next(err);
  }
});

router.get('/developer/transactions/:idOrRef/receipt.pdf', authenticateDeveloper, async (req, res, next) => {
  try {
    const tx = await paymentEngine.getTransactionByIdOrReference({
      idOrRef: req.params.idOrRef,
      isDeveloper: true
    });
    if (!['SUCCESSFUL', 'REFUNDED'].includes(tx.transaction_status)) {
      return res.status(402).json({
        success: false,
        code: 'PAYSTACK_PAYMENT_NOT_CONFIRMED',
        message: `Receipt unavailable: transaction is currently ${tx.transaction_status}.`
      });
    }
    const pdfBuf = await buildPaymentReceiptPdfBuffer(tx);
    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Disposition', `attachment; filename="${tx.receipt_number || tx.payment_reference}.pdf"`);
    return res.status(200).send(pdfBuf);
  } catch (err) {
    return next(err);
  }
});

router.get('/developer/reports/export', authenticateDeveloper, async (_req, res, next) => {
  try {
    const csv = await paymentEngine.exportTransactionsCsv({ isDeveloper: true });
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', 'attachment; filename="gbs-platform-payments-ledger.csv"');
    return res.status(200).send(csv);
  } catch (err) {
    return next(err);
  }
});

// =========================================================================
// 3. TENANT & CUSTOMER MULTI-CHANNEL PAYMENT ENGINE ENDPOINTS
// =========================================================================
router.get('/channels', authenticateAllowLockedBilling, async (_req, res, next) => {
  try {
    const data = await paymentEngine.getPaymentChannelsAndConfig();
    return res.status(200).json({ success: true, code: 'OPERATION_SUCCESS', ...data });
  } catch (err) {
    return next(err);
  }
});

router.post(
  '/invoices',
  authenticateAllowLockedBilling,
  requireRole('TENANT_ADMIN', 'ENGINEER', 'MECHANIC', 'MANUFACTURER_TECH', 'OPERATOR'),
  validateRequest(createInvoiceSchema),
  async (req, res, next) => {
    try {
      const invoice = await paymentEngine.createPaymentInvoice({
        tenantId: req.user.tenantId,
        actorUser: req.user,
        ...req.body,
        requestId: req.requestId || null
      });
      return res.status(201).json({ success: true, code: 'PAYMENT_CREATED', invoice });
    } catch (err) {
      return next(err);
    }
  }
);

router.get('/invoices', authenticateAllowLockedBilling, async (req, res, next) => {
  try {
    const invoices = await paymentEngine.listPaymentInvoices({
      tenantId: req.user.tenantId,
      roleCode: req.user.roleCode,
      userId: req.user.id,
      status: req.query.status || null,
      channelType: req.query.channelType || null,
      limit: req.query.limit,
      offset: req.query.offset
    });
    return res.status(200).json({ success: true, code: 'OPERATION_SUCCESS', invoices });
  } catch (err) {
    return next(err);
  }
});

router.get('/invoices/:invoiceId', authenticateAllowLockedBilling, async (req, res, next) => {
  try {
    const detail = await paymentEngine.getPaymentInvoiceDetail({
      tenantId: req.user.tenantId,
      roleCode: req.user.roleCode,
      userId: req.user.id,
      invoiceId: req.params.invoiceId
    });
    return res.status(200).json({ success: true, code: 'OPERATION_SUCCESS', ...detail });
  } catch (err) {
    return next(err);
  }
});

router.post(
  '/initiate',
  authenticateAllowLockedBilling,
  rejectForbiddenPaymentSecretsMiddleware,
  validateRequest(initiatePaymentSchema),
  async (req, res, next) => {
    try {
      const idempotencyKey = req.body.idempotencyKey || req.headers['idempotency-key'] || null;
      const outcome = await paymentEngine.initiateMultiChannelPayment({
        tenantId: req.user.tenantId,
        actorUser: req.user,
        rawBody: req.body,
        invoiceId: req.body.invoiceId,
        providerCode: req.body.providerCode,
        paymentMethod: req.body.paymentMethod,
        amount: req.body.amount,
        customerMomoNumber: req.body.customerMomoNumber,
        idempotencyKey,
        callbackUrl: req.body.callbackUrl,
        appUnavailable: req.body.appUnavailable,
        requestId: req.requestId || null
      });
      return res.status(outcome.httpStatus || 201).json({
        success: true,
        code: outcome.code,
        idempotentReplay: outcome.idempotentReplay,
        gatewayConfigured: outcome.gatewayConfigured,
        transaction: outcome.transaction,
        invoice: outcome.invoice,
        fallback: outcome.fallback,
        companyAgentMomo: outcome.companyAgentMomo
      });
    } catch (err) {
      return next(err);
    }
  }
);

router.post(
  '/bank-submissions',
  authenticateAllowLockedBilling,
  rejectForbiddenPaymentSecretsMiddleware,
  validateRequest(bankSubmissionSchema),
  async (req, res, next) => {
    try {
      const outcome = await paymentEngine.submitBankOrAgentReference({
        tenantId: req.user.tenantId,
        actorUser: req.user,
        rawBody: req.body,
        ...req.body,
        requestId: req.requestId || null
      });
      return res.status(outcome.httpStatus || 202).json({
        success: true,
        code: outcome.code,
        submission: outcome.submission,
        transaction: outcome.transaction
      });
    } catch (err) {
      return next(err);
    }
  }
);

router.post(
  '/bank-submissions/:submissionId/review',
  authenticateAllowLockedBilling,
  requireRole('TENANT_ADMIN'),
  validateRequest(reviewSubmissionSchema),
  async (req, res, next) => {
    try {
      const outcome = await paymentEngine.reviewBankOrAgentSubmission({
        submissionId: req.params.submissionId,
        actorType: 'TENANT_ADMIN',
        actorId: req.user.id,
        actorTenantId: req.user.tenantId,
        decision: req.body.decision,
        reviewNotes: req.body.reviewNotes,
        requestId: req.requestId || null
      });
      return res.status(200).json({
        success: true,
        code: outcome.code,
        submission: outcome.submission,
        transaction: outcome.transaction,
        invoice: outcome.invoice
      });
    } catch (err) {
      return next(err);
    }
  }
);

router.get('/transactions', authenticateAllowLockedBilling, async (req, res, next) => {
  try {
    const transactions = await paymentEngine.listPaymentTransactions({
      tenantId: req.user.tenantId,
      roleCode: req.user.roleCode,
      userId: req.user.id,
      status: req.query.status || null,
      channelType: req.query.channelType || null,
      paymentMethod: req.query.paymentMethod || null,
      limit: req.query.limit,
      offset: req.query.offset
    });
    return res.status(200).json({ success: true, code: 'OPERATION_SUCCESS', transactions });
  } catch (err) {
    return next(err);
  }
});

router.get('/transactions/:idOrRef', authenticateAllowLockedBilling, async (req, res, next) => {
  try {
    const transaction = await paymentEngine.getTransactionByIdOrReference({
      tenantId: req.user.tenantId,
      roleCode: req.user.roleCode,
      userId: req.user.id,
      idOrRef: req.params.idOrRef,
      isDeveloper: false
    });
    return res.status(200).json({ success: true, code: 'OPERATION_SUCCESS', transaction });
  } catch (err) {
    return next(err);
  }
});

router.post('/transactions/:idOrRef/verify', authenticateAllowLockedBilling, async (req, res, next) => {
  try {
    const outcome = await paymentEngine.verifyTransactionStatus({
      tenantId: req.user.tenantId,
      roleCode: req.user.roleCode,
      userId: req.user.id,
      reference: req.params.idOrRef
    });
    return res.status(200).json({
      success: true,
      code: outcome.code,
      verified: outcome.verified,
      message: outcome.message,
      transaction: outcome.transaction,
      invoice: outcome.invoice || null
    });
  } catch (err) {
    return next(err);
  }
});

router.post(
  '/transactions/:idOrRef/cancel',
  authenticateAllowLockedBilling,
  validateRequest(cancelPaymentSchema),
  async (req, res, next) => {
    try {
      const outcome = await paymentEngine.cancelPaymentTransaction({
        tenantId: req.user.tenantId,
        actorUser: req.user,
        transactionId: req.params.idOrRef,
        reason: req.body.reason
      });
      return res.status(200).json({ success: true, code: outcome.code, transaction: outcome.transaction });
    } catch (err) {
      return next(err);
    }
  }
);

router.post(
  '/transactions/:idOrRef/retry',
  authenticateAllowLockedBilling,
  rejectForbiddenPaymentSecretsMiddleware,
  validateRequest(retryPaymentSchema),
  async (req, res, next) => {
    try {
      const outcome = await paymentEngine.retryPaymentTransaction({
        tenantId: req.user.tenantId,
        actorUser: req.user,
        rawBody: req.body,
        transactionId: req.params.idOrRef,
        providerCode: req.body.providerCode,
        paymentMethod: req.body.paymentMethod,
        customerMomoNumber: req.body.customerMomoNumber,
        appUnavailable: req.body.appUnavailable,
        requestId: req.requestId || null
      });
      return res.status(outcome.httpStatus || 201).json({
        success: true,
        code: outcome.code,
        gatewayConfigured: outcome.gatewayConfigured,
        transaction: outcome.transaction,
        invoice: outcome.invoice,
        fallback: outcome.fallback,
        companyAgentMomo: outcome.companyAgentMomo
      });
    } catch (err) {
      return next(err);
    }
  }
);

router.post(
  '/transactions/:idOrRef/refund',
  authenticateAllowLockedBilling,
  requireRole('TENANT_ADMIN'),
  validateRequest(refundPaymentSchema),
  async (req, res, next) => {
    try {
      const outcome = await paymentEngine.refundPaymentTransaction({
        transactionId: req.params.idOrRef,
        actorType: 'TENANT_ADMIN',
        actorId: req.user.id,
        actorTenantId: req.user.tenantId,
        reason: req.body.reason
      });
      return res.status(200).json({
        success: true,
        code: outcome.code,
        transaction: outcome.transaction,
        invoice: outcome.invoice
      });
    } catch (err) {
      return next(err);
    }
  }
);

router.get('/transactions/:idOrRef/receipt.pdf', authenticateAllowLockedBilling, async (req, res, next) => {
  try {
    const tx = await paymentEngine.getTransactionByIdOrReference({
      tenantId: req.user.tenantId,
      roleCode: req.user.roleCode,
      userId: req.user.id,
      idOrRef: req.params.idOrRef,
      isDeveloper: false
    });
    if (!['SUCCESSFUL', 'REFUNDED'].includes(tx.transaction_status)) {
      return res.status(402).json({
        success: false,
        code: 'PAYSTACK_PAYMENT_NOT_CONFIRMED',
        message: `Receipt unavailable: transaction is currently ${tx.transaction_status}.`
      });
    }
    const pdfBuf = await buildPaymentReceiptPdfBuffer(tx);
    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Disposition', `attachment; filename="${tx.receipt_number || tx.payment_reference}.pdf"`);
    return res.status(200).send(pdfBuf);
  } catch (err) {
    return next(err);
  }
});

router.get(
  '/reports/summary',
  authenticateAllowLockedBilling,
  requireRole('TENANT_ADMIN', 'ENGINEER'),
  async (req, res, next) => {
    try {
      const report = await paymentEngine.getFinancialReportSummary({
        tenantId: req.user.tenantId,
        isDeveloper: false,
        fromDate: req.query.from || null,
        toDate: req.query.to || null
      });
      return res.status(200).json({ success: true, code: 'OPERATION_SUCCESS', report });
    } catch (err) {
      return next(err);
    }
  }
);

router.get(
  '/reports/export',
  authenticateAllowLockedBilling,
  requireRole('TENANT_ADMIN'),
  async (req, res, next) => {
    try {
      const csv = await paymentEngine.exportTransactionsCsv({
        tenantId: req.user.tenantId,
        isDeveloper: false
      });
      res.setHeader('Content-Type', 'text/csv; charset=utf-8');
      res.setHeader('Content-Disposition', 'attachment; filename="workshop-payments-ledger.csv"');
      return res.status(200).send(csv);
    } catch (err) {
      return next(err);
    }
  }
);

module.exports = router;
