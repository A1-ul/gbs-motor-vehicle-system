'use strict';

const pricingService = require('./cde-pricing.service');
const paymentsService = require('./cde-payments.service');

async function listPlans(req, res, next) {
  try {
    const plans = await pricingService.listPricingPlans({
      systemId: req.query.systemId || null,
      status: req.query.status || null,
      tier: req.query.tier || null,
      includeHistory: req.query.includeHistory === 'true'
    });
    res.json({ success: true, total: plans.length, plans });
  } catch (err) {
    next(err);
  }
}

async function createPlan(req, res, next) {
  try {
    const data = await pricingService.createPricingPlanVersion(req.centralDev, req.body, { ipAddress: req.ip });
    res.status(201).json({ success: true, ...data });
  } catch (err) {
    next(err);
  }
}

async function approvePlan(req, res, next) {
  try {
    const data = await pricingService.approvePricingPlanVersion(req.centralDev, req.params.planId, req.body || {}, { ipAddress: req.ip });
    res.json({ success: true, ...data });
  } catch (err) {
    next(err);
  }
}

async function quote(req, res, next) {
  try {
    const data = await pricingService.calculatePricingQuote(req.body);
    res.json({ success: true, ...data });
  } catch (err) {
    next(err);
  }
}

async function createAgreement(req, res, next) {
  try {
    const data = await pricingService.createTenantAgreement(req.centralDev, req.body, { ipAddress: req.ip });
    res.status(201).json({ success: true, ...data });
  } catch (err) {
    next(err);
  }
}

async function listAgreements(req, res, next) {
  try {
    const agreements = await pricingService.listTenantAgreements({
      tenantId: req.query.tenantId || null,
      systemId: req.query.systemId || null
    });
    res.json({ success: true, total: agreements.length, agreements });
  } catch (err) {
    next(err);
  }
}

async function createInvoice(req, res, next) {
  try {
    const data = await pricingService.generateInvoiceForAgreement(req.centralDev, req.body, { ipAddress: req.ip });
    res.status(201).json({ success: true, ...data });
  } catch (err) {
    next(err);
  }
}

async function listInvoices(req, res, next) {
  try {
    const invoices = await pricingService.listInvoices({
      tenantId: req.query.tenantId || null,
      systemId: req.query.systemId || null,
      status: req.query.status || null
    });
    res.json({ success: true, total: invoices.length, invoices });
  } catch (err) {
    next(err);
  }
}

async function evaluateOverdue(req, res, next) {
  try {
    const data = await pricingService.evaluateOverdueAndGracePeriods();
    res.json({ success: true, ...data });
  } catch (err) {
    next(err);
  }
}

async function listProviders(req, res, next) {
  try {
    res.json({ success: true, providers: paymentsService.getPaymentProvidersStatus() });
  } catch (err) {
    next(err);
  }
}

async function initiatePayment(req, res, next) {
  try {
    const data = await paymentsService.initiatePayment(req.centralDev, req.body, { ipAddress: req.ip });
    res.status(data.idempotentReplay ? 200 : 201).json({ success: true, ...data });
  } catch (err) {
    next(err);
  }
}

async function verifyCallback(req, res, next) {
  try {
    const headerSig = req.headers['x-gbs-payment-signature'] || req.headers['x-paystack-signature'] || null;
    const data = await paymentsService.verifyProviderCallback(req.body, {
      webhookSignature: headerSig,
      ipAddress: req.ip
    });
    res.json({ success: true, ...data });
  } catch (err) {
    next(err);
  }
}

async function settlePayment(req, res, next) {
  try {
    const data = await paymentsService.settleInvoiceFromVerifiedPayment(req.centralDev, req.params.txId, { ipAddress: req.ip });
    res.json({ success: true, ...data });
  } catch (err) {
    next(err);
  }
}

async function activateSubscription(req, res, next) {
  try {
    const data = await paymentsService.activateSubscriptionFromSettledPayment(req.centralDev, req.params.txId, req.body || {}, { ipAddress: req.ip });
    res.json({ success: true, ...data });
  } catch (err) {
    next(err);
  }
}

async function listPayments(req, res, next) {
  try {
    const payments = await paymentsService.listPayments({
      tenantId: req.query.tenantId || null,
      stageStatus: req.query.stageStatus || null
    });
    res.json({ success: true, total: payments.length, payments });
  } catch (err) {
    next(err);
  }
}

async function listReceipts(req, res, next) {
  try {
    const receipts = await paymentsService.listReceipts({ tenantId: req.query.tenantId || null });
    res.json({ success: true, total: receipts.length, receipts });
  } catch (err) {
    next(err);
  }
}

module.exports = {
  listPlans,
  createPlan,
  approvePlan,
  quote,
  createAgreement,
  listAgreements,
  createInvoice,
  listInvoices,
  evaluateOverdue,
  listProviders,
  initiatePayment,
  verifyCallback,
  settlePayment,
  activateSubscription,
  listPayments,
  listReceipts
};
