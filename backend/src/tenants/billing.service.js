'use strict';

const crypto = require('crypto');
const { config } = require('../config/env');
const { query } = require('../config/database');
const { findPlanByCode, listActivePlans } = require('./tenant.repository');
const { recordAuditLog } = require('../audit/audit.service');
const { getSocketServer } = require('../realtime/socket.server');

function httpError(statusCode, code, message) {
  const err = new Error(message);
  err.statusCode = statusCode;
  err.code = code;
  return err;
}

async function getPlans() {
  return listActivePlans();
}

async function listTenantInvoices(tenantId) {
  const res = await query(
    `SELECT i.*,
            COALESCE(json_agg(bt.*) FILTER (WHERE bt.id IS NOT NULL), '[]'::json) AS transactions
     FROM invoices i
     LEFT JOIN billing_transactions bt ON bt.invoice_id = i.id
     WHERE i.tenant_id = $1
     GROUP BY i.id
     ORDER BY i.created_at DESC`,
    [tenantId]
  );
  return res.rows;
}

async function getTenantInvoiceDetail(tenantId, invoiceId) {
  const res = await query(
    `SELECT i.*,
            s.status AS subscription_status,
            p.plan_code,
            p.plan_name,
            COALESCE(json_agg(bt.*) FILTER (WHERE bt.id IS NOT NULL), '[]'::json) AS transactions
     FROM invoices i
     LEFT JOIN subscriptions s ON s.id = i.subscription_id
     LEFT JOIN subscription_plans p ON p.id = s.plan_id
     LEFT JOIN billing_transactions bt ON bt.invoice_id = i.id
     WHERE i.id = $1 AND i.tenant_id = $2
     GROUP BY i.id, s.status, p.plan_code, p.plan_name`,
    [invoiceId, tenantId]
  );
  if (res.rows.length === 0) {
    throw httpError(404, 'INVOICE_NOT_FOUND', 'Invoice record not found for this organization.');
  }
  return res.rows[0];
}

async function createSubscriptionCheckout(tenantId, { planCode, billingCycle = 'MONTHLY', callbackUrl = null }, actor) {
  const plan = await findPlanByCode(planCode);
  if (!plan) {
    throw httpError(404, 'PLAN_NOT_FOUND', `Subscription plan ${planCode} not found.`);
  }

  const subRes = await query('SELECT * FROM subscriptions WHERE tenant_id = $1', [tenantId]);
  if (subRes.rows.length === 0) {
    throw httpError(404, 'SUBSCRIPTION_NOT_FOUND', 'Tenant subscription record not found.');
  }
  const sub = subRes.rows[0];
  const amount = billingCycle === 'ANNUAL' ? Number(plan.annual_price_usd) : Number(plan.monthly_price_usd);
  const invoiceNumber = `INV-${new Date().getUTCFullYear()}-${Date.now().toString().slice(-6)}-${Math.floor(100 + Math.random() * 899)}`;
  const dueAt = new Date(Date.now() + 7 * 24 * 60 * 60 * 1000);
  const activeProvider = (config.integrations.payments.provider || 'paystack').toLowerCase();

  const invRes = await query(
    `INSERT INTO invoices (tenant_id, subscription_id, invoice_number, amount_usd, currency, status, due_at, line_items, payment_provider)
     VALUES ($1, $2, $3, $4, 'USD', 'UNPAID', $5, $6, $7)
     RETURNING *`,
    [
      tenantId,
      sub.id,
      invoiceNumber,
      amount,
      dueAt.toISOString(),
      JSON.stringify([{ description: `${plan.plan_name} (${billingCycle})`, amountUsd: amount }]),
      activeProvider
    ]
  );
  const invoice = invRes.rows[0];

  await recordAuditLog({
    tenantId,
    actorType: 'USER',
    actorId: actor.id,
    actorRole: actor.roleCode,
    action: 'BILLING_INVOICE_CREATED',
    entityType: 'invoices',
    entityId: invoice.id,
    afterState: { invoiceNumber, planCode, billingCycle, amountUsd: amount, provider: activeProvider }
  });

  // STRICT NO-MOCK RULE: If payment gateway secrets are NOT configured, expose truthful UNCONFIGURED state!
  if (!config.integrations.payments.configured) {
    return {
      gatewayConfigured: false,
      gatewayStatus: 'UNCONFIGURED',
      provider: activeProvider,
      invoice,
      message: `Invoice ${invoice.invoice_number} created in PostgreSQL. Live payment gateway (${activeProvider}) credentials are not yet configured in environment — payment was NOT falsely marked as paid.`
    };
  }

  const txRef = `GBS-PS-${crypto.randomBytes(6).toString('hex').toUpperCase()}`;

  // Real Paystack Checkout Initialization (REQ-076)
  if (activeProvider === 'paystack' && config.integrations.payments.paystackConfigured) {
    const currency = config.integrations.payments.paystackCurrency || 'GHS';
    const converted = currency === 'GHS'
      ? Math.round(amount * (config.integrations.payments.paystackUsdToGhsRate || 15.0) * 100)
      : Math.round(amount * 100);
    const payerEmail = actor.email || 'billing@gbs-uimdes.local';

    const psResp = await fetch('https://api.paystack.co/transaction/initialize', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${config.integrations.payments.paystackSecretKey}`,
        'Content-Type': 'application/json'
      },
      body: JSON.stringify({
        email: payerEmail,
        amount: converted,
        currency,
        reference: txRef,
        callback_url: callbackUrl || config.integrations.payments.paystackCallbackUrl || undefined,
        metadata: {
          invoiceId: invoice.id,
          invoiceNumber: invoice.invoice_number,
          tenantId,
          planCode,
          billingCycle
        }
      })
    });

    const psJson = await psResp.json().catch(() => ({}));
    if (!psResp.ok || !psJson.status) {
      throw httpError(502, 'PAYSTACK_INITIALIZE_FAILED', psJson.message || `Paystack initialization failed (HTTP ${psResp.status}).`);
    }

    const txRes = await query(
      `INSERT INTO billing_transactions (tenant_id, invoice_id, provider, external_reference, amount_usd, status, gateway_payload)
       VALUES ($1, $2, 'paystack', $3, $4, 'INITIATED', $5)
       RETURNING *`,
      [tenantId, invoice.id, txRef, amount, JSON.stringify({ billingCycle, planCode, currency, paystackInit: psJson.data })]
    );

    return {
      gatewayConfigured: true,
      gatewayStatus: 'INITIATED',
      provider: 'paystack',
      authorizationUrl: psJson.data.authorization_url,
      accessCode: psJson.data.access_code,
      reference: psJson.data.reference || txRef,
      invoice,
      transaction: txRes.rows[0]
    };
  }

  // Fallback Stripe / Generic Configured Gateway initiation path
  const txRes = await query(
    `INSERT INTO billing_transactions (tenant_id, invoice_id, provider, external_reference, amount_usd, status, gateway_payload)
     VALUES ($1, $2, $3, $4, $5, 'INITIATED', $6)
     RETURNING *`,
    [tenantId, invoice.id, activeProvider, txRef, amount, JSON.stringify({ billingCycle, planCode })]
  );

  return {
    gatewayConfigured: true,
    gatewayStatus: 'INITIATED',
    provider: activeProvider,
    reference: txRef,
    invoice,
    transaction: txRes.rows[0]
  };
}

function timingSafeHexEquals(expectedHex, providedHex) {
  try {
    const a = Buffer.from(String(expectedHex || '').trim().toLowerCase(), 'utf8');
    const b = Buffer.from(String(providedHex || '').trim().toLowerCase(), 'utf8');
    return a.length === b.length && crypto.timingSafeEqual(a, b);
  } catch (_) {
    return false;
  }
}

/**
 * Verifies BOTH Paystack HMAC-SHA512 (x-paystack-signature) AND GBS/Stripe HMAC-SHA256 signatures.
 */
function verifyWebhookSignature(rawBody, signatureHeader, { isPaystack = false } = {}) {
  if (!signatureHeader) {
    return false;
  }
  const bodyStr = String(rawBody || '');

  // Paystack uses HMAC-SHA512 with PAYSTACK_SECRET_KEY
  if (config.integrations.payments.paystackSecretKey) {
    const expectedSha512 = crypto
      .createHmac('sha512', config.integrations.payments.paystackSecretKey)
      .update(bodyStr)
      .digest('hex');
    if (timingSafeHexEquals(expectedSha512, signatureHeader)) {
      return true;
    }
    if (isPaystack) {
      return false;
    }
  }

  // Stripe / GBS HMAC-SHA256 verification (preserves Phase 4 compatibility)
  const hmacSecret = config.integrations.payments.stripeWebhookSecret || config.integrations.payments.paystackSecretKey;
  if (!hmacSecret) {
    return false;
  }
  const expectedSha256 = crypto.createHmac('sha256', hmacSecret).update(bodyStr).digest('hex');
  return timingSafeHexEquals(expectedSha256, signatureHeader);
}

async function settlePaidInvoice({ invoiceId, externalReference, provider, rawGatewayPayload }) {
  const invRes = await query(
    `SELECT i.*, s.billing_cycle, s.status AS subscription_status
     FROM invoices i
     JOIN subscriptions s ON s.id = i.subscription_id
     WHERE i.id = $1`,
    [invoiceId]
  );
  if (invRes.rows.length === 0) {
    throw httpError(404, 'INVOICE_NOT_FOUND', 'Invoice not found.');
  }
  const inv = invRes.rows[0];
  if (inv.status === 'PAID') {
    return {
      alreadyProcessed: true,
      paymentStatus: 'PAYMENT_SUCCESSFUL',
      receiptNumber: inv.receipt_number,
      invoice: inv
    };
  }

  const days = inv.billing_cycle === 'ANNUAL' ? 365 : 30;
  const now = new Date();
  const subEnd = new Date(now.getTime() + days * 24 * 60 * 60 * 1000);
  const receiptNumber = `RCPT-${now.getUTCFullYear()}-${Date.now().toString().slice(-6)}-${Math.floor(100 + Math.random() * 899)}`;

  await query(
    "UPDATE invoices SET status = 'PAID', paid_at = NOW(), receipt_number = $2, payment_provider = $3 WHERE id = $1",
    [inv.id, receiptNumber, provider]
  );

  const txRes = await query(
    `INSERT INTO billing_transactions (tenant_id, invoice_id, provider, external_reference, amount_usd, status, gateway_payload)
     VALUES ($1, $2, $3, $4, $5, 'SUCCEEDED', $6)
     RETURNING *`,
    [inv.tenant_id, inv.id, provider, externalReference || `WH-${Date.now()}`, inv.amount_usd, JSON.stringify(rawGatewayPayload || {})]
  );

  await query(
    `UPDATE subscriptions
     SET status = 'ACTIVE_PAID', subscription_start_at = COALESCE(subscription_start_at, $2),
         subscription_end_at = $3, updated_at = NOW()
     WHERE id = $1`,
    [inv.subscription_id, now.toISOString(), subEnd.toISOString()]
  );
  await query("UPDATE tenants SET status = 'ACTIVE_PAID', is_locked = FALSE, lock_reason = NULL, updated_at = NOW() WHERE id = $1", [inv.tenant_id]);
  await query(
    `INSERT INTO subscription_history (subscription_id, tenant_id, previous_status, new_status, changed_by_actor_type, reason)
     VALUES ($1, $2, $3, 'ACTIVE_PAID', 'PAYMENT_WEBHOOK', $4)`,
    [inv.subscription_id, inv.tenant_id, inv.subscription_status, `Verified ${provider} payment for invoice ${inv.invoice_number} (Receipt ${receiptNumber})`]
  );

  await recordAuditLog({
    tenantId: inv.tenant_id,
    actorType: 'SYSTEM',
    action: 'PAYMENT_VERIFIED_AND_ACTIVATED',
    entityType: 'invoices',
    entityId: inv.id,
    afterState: { invoiceNumber: inv.invoice_number, receiptNumber, provider, externalReference }
  });

  const io = getSocketServer();
  if (io) {
    io.of('/telemetry').to(`tenant:${inv.tenant_id}`).emit('billing:payment-successful', {
      invoiceId: inv.id,
      receiptNumber,
      subscriptionStatus: 'ACTIVE_PAID',
      subscriptionEndAt: subEnd.toISOString()
    });
    io.of('/developer').emit('developer:tenant-updated', {
      tenantId: inv.tenant_id,
      status: 'ACTIVE_PAID',
      receiptNumber
    });
  }

  return {
    processed: true,
    paymentStatus: 'PAYMENT_SUCCESSFUL',
    receiptNumber,
    invoiceId: inv.id,
    subscriptionStatus: 'ACTIVE_PAID',
    subscriptionEndAt: subEnd.toISOString(),
    transaction: txRes.rows[0]
  };
}

async function processPaymentWebhook({ rawBody, signature, payload, isPaystackHeader = false }) {
  const secret = config.integrations.payments.stripeWebhookSecret || config.integrations.payments.paystackSecretKey;
  if (!secret) {
    throw httpError(503, 'GATEWAY_UNCONFIGURED', 'Payment gateway webhook secret is not configured in environment.');
  }
  if (!verifyWebhookSignature(rawBody, signature, { isPaystack: isPaystackHeader })) {
    throw httpError(401, 'INVALID_WEBHOOK_SIGNATURE', 'Payment webhook signature verification failed.');
  }

  // Native Paystack webhook event format: { event: 'charge.success', data: { reference, metadata: { invoiceId } } }
  if (payload && payload.event) {
    if (payload.event !== 'charge.success') {
      return { ignored: true, event: payload.event };
    }
    const psData = payload.data || {};
    const invoiceId = psData.metadata?.invoiceId;
    if (!invoiceId) {
      throw httpError(400, 'MISSING_INVOICE_ID', 'Paystack webhook metadata requires invoiceId.');
    }
    return settlePaidInvoice({
      invoiceId,
      externalReference: psData.reference || `PS-${Date.now()}`,
      provider: 'paystack',
      rawGatewayPayload: payload
    });
  }

  const { invoiceId, externalReference, provider = config.integrations.payments.provider } = payload || {};
  if (!invoiceId) {
    throw httpError(400, 'MISSING_INVOICE_ID', 'Webhook payload requires invoiceId.');
  }

  return settlePaidInvoice({
    invoiceId,
    externalReference,
    provider,
    rawGatewayPayload: payload
  });
}

async function verifyPaystackTransaction(tenantId, reference) {
  if (!config.integrations.payments.paystackConfigured) {
    throw httpError(503, 'PAYSTACK_UNCONFIGURED', 'Paystack secret key is not configured in environment.');
  }
  const resp = await fetch(`https://api.paystack.co/transaction/verify/${encodeURIComponent(reference)}`, {
    method: 'GET',
    headers: {
      Authorization: `Bearer ${config.integrations.payments.paystackSecretKey}`
    }
  });
  const json = await resp.json().catch(() => ({}));
  if (!resp.ok || !json.status || json.data?.status !== 'success') {
    throw httpError(400, 'PAYSTACK_PAYMENT_NOT_CONFIRMED', json.message || 'Paystack transaction has not succeeded.');
  }

  const invoiceId = json.data?.metadata?.invoiceId;
  if (!invoiceId) {
    throw httpError(400, 'MISSING_INVOICE_METADATA', 'Verified Paystack transaction is missing invoiceId metadata.');
  }

  // Enforce tenant ownership of invoice
  const own = await query('SELECT id FROM invoices WHERE id = $1 AND tenant_id = $2', [invoiceId, tenantId]);
  if (own.rows.length === 0) {
    throw httpError(404, 'INVOICE_NOT_FOUND', 'Invoice does not belong to this organization.');
  }

  return settlePaidInvoice({
    invoiceId,
    externalReference: json.data.reference || reference,
    provider: 'paystack',
    rawGatewayPayload: json.data
  });
}

module.exports = {
  getPlans,
  listTenantInvoices,
  getTenantInvoiceDetail,
  createSubscriptionCheckout,
  verifyWebhookSignature,
  processPaymentWebhook,
  verifyPaystackTransaction
};
