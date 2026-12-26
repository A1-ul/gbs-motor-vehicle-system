'use strict';

const crypto = require('crypto');
const { getPool, query } = require('../config/database');
const { config } = require('../config/env');
const { recordAuditLog, recordSecurityEvent } = require('../audit/audit.service');
const { emitDomainEvent } = require('../rcce/rcce.events.service');
const { getSocketServer } = require('../realtime/socket.server');
const {
  GBS_COMPANY_AGENT_MOMO,
  PAYMENT_STATES_11,
  PAYMENT_STATE_MESSAGES,
  assertNoForbiddenSecretFields,
  validateAndNormalizeGhanaMomoNumber,
  getProviderReadinessMatrix,
  initiateWithProviderAdapter,
  generatePaymentReference
} = require('./payment-providers.service');

const VALID_CHANNELS = new Set(['WORKSHOP_SERVICE', 'GBS_SUBSCRIPTION', 'BANK_SETTLEMENT']);
const VALID_SERVICE_CATEGORIES = new Set([
  'DIAGNOSTIC_SCAN',
  'REPAIR_SERVICE',
  'SPARE_PARTS',
  'HEAVY_DUTY_INSPECTION',
  'MONTHLY_SUBSCRIPTION',
  'RENEWAL_PLAN',
  'SYSTEM_ACTIVATION',
  'OTHER_SERVICE'
]);
const CANCELLABLE_STATES = new Set(['CREATED', 'PENDING', 'REQUIRES_CUSTOMER_ACTION']);
const RETRYABLE_STATES = new Set(['FAILED', 'CANCELLED', 'EXPIRED']);

function httpError(statusCode, code, message, details = null) {
  const err = new Error(message);
  err.statusCode = statusCode;
  err.code = code;
  if (details) err.details = details;
  return err;
}

function roundMoney(value) {
  return Math.round(Number(value) * 100) / 100;
}

function generateReceiptNumber() {
  const stamp = new Date().toISOString().slice(0, 10).replace(/-/g, '');
  return `RCPT-PAY-${stamp}-${crypto.randomBytes(4).toString('hex').toUpperCase()}`;
}

function sanitizeGatewayPayload(obj) {
  if (!obj || typeof obj !== 'object') return {};
  const scrubbed = {};
  const blocked = /secret|token|password|pin|cvv|cvc|pan|authorization|apikey|key/i;
  for (const [k, v] of Object.entries(obj)) {
    if (blocked.test(k)) continue;
    if (v && typeof v === 'object' && !Array.isArray(v)) {
      scrubbed[k] = sanitizeGatewayPayload(v);
    } else {
      scrubbed[k] = v;
    }
  }
  return scrubbed;
}

function emitDeveloperPaymentRealtime(eventPayload) {
  try {
    const io = getSocketServer();
    if (io) {
      io.of('/developer').emit('developer:payment-updated', {
        ...eventPayload,
        timestamp: new Date().toISOString()
      });
    }
  } catch (_) {}
}

async function withDbTransaction(work) {
  const client = await getPool().connect();
  try {
    await client.query('BEGIN');
    const result = await work(client);
    await client.query('COMMIT');
    return result;
  } catch (err) {
    try {
      await client.query('ROLLBACK');
    } catch (_) {}
    throw err;
  } finally {
    client.release();
  }
}

async function getPaymentChannelsAndConfig() {
  const dbRows = await query(
    `SELECT provider_code, display_name, is_enabled, supported_methods, supported_currencies,
            supports_phone_prompt, supports_hosted_checkout, supports_ussd_fallback,
            supports_manual_reference, company_agent_momo_number, company_agent_momo_name,
            updated_at
     FROM payment_gateway_configs
     ORDER BY provider_code ASC`
  );
  const readiness = getProviderReadinessMatrix();
  const readinessByCode = new Map(readiness.providers.map((p) => [p.providerCode, p]));

  const providers = dbRows.rows.map((row) => {
    const live = readinessByCode.get(row.provider_code) || {};
    return {
      providerCode: row.provider_code,
      displayName: row.display_name,
      isEnabled: Boolean(row.is_enabled),
      configured: Boolean(live.configured),
      readinessStatus: live.status || 'UNCONFIGURED',
      supportedMethods: Array.isArray(row.supported_methods) ? row.supported_methods : [],
      supportedCurrencies: Array.isArray(row.supported_currencies) ? row.supported_currencies : ['GHS'],
      supportsPhonePrompt: Boolean(row.supports_phone_prompt && (live.supportsPhonePrompt !== false)),
      supportsHostedCheckout: Boolean(row.supports_hosted_checkout && (live.supportsHostedCheckout !== false)),
      supportsUssdFallback: Boolean(row.supports_ussd_fallback),
      supportsManualReference: Boolean(row.supports_manual_reference),
      companyAgentMomoNumber: row.company_agent_momo_number || null,
      companyAgentMomoName: row.company_agent_momo_name || null,
      updatedAt: row.updated_at
    };
  });

  return {
    companyAgentMomo: readiness.companyAgentMomo,
    providers,
    transactionStates: PAYMENT_STATES_11,
    stateMessages: PAYMENT_STATE_MESSAGES,
    securityNotice:
      'GBS never requests, accepts, or stores Mobile Money PINs, full debit/credit card numbers, CVVs, or banking OTP credentials.'
  };
}

async function createPaymentInvoice({
  tenantId,
  actorUser,
  channelType = 'WORKSHOP_SERVICE',
  serviceCategory = 'DIAGNOSTIC_SCAN',
  description,
  totalAmount,
  currency = 'GHS',
  allowPartialPayment = true,
  machineId = null,
  payerUserId = null,
  subscriptionInvoiceId = null,
  dueAt = null,
  requestId = null
}) {
  const channel = String(channelType || '').toUpperCase();
  const category = String(serviceCategory || '').toUpperCase();
  if (!VALID_CHANNELS.has(channel)) {
    throw httpError(422, 'BUSINESS_RULE_VIOLATION', `Unsupported payment channel "${channel}".`);
  }
  if (!VALID_SERVICE_CATEGORIES.has(category)) {
    throw httpError(422, 'BUSINESS_RULE_VIOLATION', `Unsupported service category "${category}".`);
  }
  const amount = roundMoney(totalAmount);
  if (!Number.isFinite(amount) || amount <= 0) {
    throw httpError(422, 'PAYMENT_AMOUNT_MISMATCH', 'Invoice total amount must be greater than zero.');
  }

  const tenantRes = await query(
    `SELECT id, COALESCE(custom_brand_name, name) AS display_name
     FROM tenants WHERE id = $1 LIMIT 1`,
    [tenantId]
  );
  if (tenantRes.rows.length === 0) {
    throw httpError(404, 'RECORD_NOT_FOUND', 'Organization not found.');
  }

  const isGbsSub = channel === 'GBS_SUBSCRIPTION';
  const destinationAccount = isGbsSub ? GBS_COMPANY_AGENT_MOMO.number : tenantRes.rows[0].display_name;
  const destinationName = isGbsSub ? GBS_COMPANY_AGENT_MOMO.accountName : tenantRes.rows[0].display_name;

  const insertRes = await query(
    `INSERT INTO payment_invoices (
       tenant_id, subscription_invoice_id, machine_id, payer_user_id,
       channel_type, service_category, description, currency,
       total_amount, paid_amount, outstanding_balance, allow_partial_payment,
       invoice_status, destination_account, destination_name, due_at,
       record_source, app_environment
     )
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,0,$9,$10,'UNPAID',$11,$12,$13,'APPLICATION',$14)
     RETURNING *`,
    [
      tenantId,
      subscriptionInvoiceId || null,
      machineId || null,
      payerUserId || actorUser.id,
      channel,
      category,
      String(description || '').trim(),
      String(currency || 'GHS').toUpperCase(),
      amount,
      Boolean(allowPartialPayment),
      destinationAccount,
      destinationName,
      dueAt || null,
      String(config.nodeEnv || 'development').toUpperCase()
    ]
  );

  const invoice = insertRes.rows[0];
  await recordAuditLog({
    tenantId,
    actorUserId: actorUser.id,
    actorRole: actorUser.roleCode,
    action: 'PAYMENT_INVOICE_CREATED',
    entityType: 'payment_invoice',
    entityId: invoice.id,
    details: {
      invoiceUid: invoice.invoice_uid,
      channelType: channel,
      serviceCategory: category,
      totalAmount: amount,
      currency: invoice.currency
    }
  }).catch(() => {});

  await emitDomainEvent({
    eventType: 'PAYMENT_INVOICE_CREATED',
    sourceModule: 'PAYMENT_ENGINE',
    tenantId,
    actorId: actorUser.id,
    actorRole: actorUser.roleCode,
    entityType: 'payment_invoice',
    entityId: invoice.id,
    requestId,
    responseCode: 'PAYMENT_CREATED',
    payload: {
      invoiceUid: invoice.invoice_uid,
      channelType: channel,
      totalAmount: amount,
      currency: invoice.currency
    }
  }).catch(() => {});

  return invoice;
}

async function listPaymentInvoices({
  tenantId,
  roleCode,
  userId,
  status = null,
  channelType = null,
  limit = 50,
  offset = 0
}) {
  const params = [tenantId];
  const where = ['pi.tenant_id = $1'];

  if (roleCode === 'VEHICLE_OWNER') {
    params.push(userId);
    where.push(`pi.payer_user_id = $${params.length}`);
  }
  if (status) {
    params.push(String(status).toUpperCase());
    where.push(`pi.invoice_status = $${params.length}`);
  }
  if (channelType) {
    params.push(String(channelType).toUpperCase());
    where.push(`pi.channel_type = $${params.length}`);
  }

  const safeLimit = Math.min(Math.max(Number(limit) || 50, 1), 200);
  const safeOffset = Math.max(Number(offset) || 0, 0);
  params.push(safeLimit, safeOffset);

  const res = await query(
    `SELECT pi.*, u.full_name AS payer_name, u.email AS payer_email
     FROM payment_invoices pi
     LEFT JOIN users u ON u.id = pi.payer_user_id
     WHERE ${where.join(' AND ')}
     ORDER BY pi.created_at DESC
     LIMIT $${params.length - 1} OFFSET $${params.length}`,
    params
  );

  return res.rows;
}

async function getPaymentInvoiceDetail({ tenantId, roleCode, userId, invoiceId }) {
  const invRes = await query(
    `SELECT pi.*, u.full_name AS payer_name, u.email AS payer_email
     FROM payment_invoices pi
     LEFT JOIN users u ON u.id = pi.payer_user_id
     WHERE pi.tenant_id = $1 AND (pi.id::text = $2 OR pi.invoice_uid = $2)
     LIMIT 1`,
    [tenantId, String(invoiceId)]
  );
  if (invRes.rows.length === 0) {
    throw httpError(404, 'RECORD_NOT_FOUND', 'Payment invoice not found.');
  }
  const invoice = invRes.rows[0];
  if (roleCode === 'VEHICLE_OWNER' && invoice.payer_user_id !== userId) {
    throw httpError(403, 'FORBIDDEN_ROLE', 'You may only inspect invoices assigned to your account.');
  }

  const [txRes, subRes] = await Promise.all([
    query(
      `SELECT * FROM payment_transactions_ledger
       WHERE tenant_id = $1 AND payment_invoice_id = $2
       ORDER BY created_at DESC`,
      [tenantId, invoice.id]
    ),
    query(
      `SELECT * FROM bank_payment_submissions
       WHERE tenant_id = $1 AND payment_invoice_id = $2
       ORDER BY created_at DESC`,
      [tenantId, invoice.id]
    )
  ]);

  return {
    invoice,
    transactions: txRes.rows,
    bankSubmissions: subRes.rows
  };
}

async function initiateMultiChannelPayment({
  tenantId,
  actorUser,
  rawBody,
  invoiceId,
  providerCode,
  paymentMethod,
  amount = null,
  customerMomoNumber = null,
  idempotencyKey = null,
  callbackUrl = null,
  appUnavailable = false,
  requestId = null
}) {
  // Strict zero-PIN / zero-CVV / zero-PAN guard BEFORE any processing or logging
  assertNoForbiddenSecretFields(rawBody);

  const normalizedProvider = String(providerCode || '').toUpperCase();
  const normalizedMethod = String(paymentMethod || '').toUpperCase();

  // Check idempotency key first
  if (idempotencyKey) {
    const existingRes = await query(
      `SELECT t.*, pi.invoice_uid, pi.total_amount AS invoice_total, pi.paid_amount AS invoice_paid,
              pi.outstanding_balance AS invoice_outstanding, pi.invoice_status
       FROM payment_transactions_ledger t
       JOIN payment_invoices pi ON pi.id = t.payment_invoice_id
       WHERE t.tenant_id = $1 AND t.idempotency_key = $2
       LIMIT 1`,
      [tenantId, String(idempotencyKey).trim()]
    );
    if (existingRes.rows.length > 0) {
      return {
        code: 'PAYMENT_DUPLICATE_IGNORED',
        httpStatus: 200,
        idempotentReplay: true,
        transaction: existingRes.rows[0],
        companyAgentMomo: GBS_COMPANY_AGENT_MOMO
      };
    }
  }

  // Validate gateway configuration in DB
  const gwRes = await query(
    `SELECT * FROM payment_gateway_configs WHERE provider_code = $1 LIMIT 1`,
    [normalizedProvider]
  );
  if (gwRes.rows.length === 0 || !gwRes.rows[0].is_enabled) {
    throw httpError(400, 'INVALID_PAYMENT_METHOD', `Payment provider "${normalizedProvider}" is unavailable or disabled.`);
  }
  const gw = gwRes.rows[0];
  const allowedMethods = Array.isArray(gw.supported_methods) ? gw.supported_methods : [];
  if (!allowedMethods.includes(normalizedMethod)) {
    throw httpError(
      400,
      'INVALID_PAYMENT_METHOD',
      `Method "${normalizedMethod}" is not supported by provider "${normalizedProvider}". Allowed: ${allowedMethods.join(', ')}.`
    );
  }

  // Validate Ghanaian Mobile Money phone number when MoMo method chosen
  let normalizedMomo = null;
  if (['MTN_MOMO', 'TELECEL_CASH', 'AT_MONEY'].includes(normalizedMethod)) {
    normalizedMomo = validateAndNormalizeGhanaMomoNumber(customerMomoNumber, normalizedMethod);
  }

  // Lock invoice row and create CREATED transaction atomically
  const created = await withDbTransaction(async (client) => {
    const invRes = await client.query(
      `SELECT * FROM payment_invoices
       WHERE tenant_id = $1 AND (id::text = $2 OR invoice_uid = $2)
       FOR UPDATE`,
      [tenantId, String(invoiceId)]
    );
    if (invRes.rows.length === 0) {
      throw httpError(404, 'RECORD_NOT_FOUND', 'Payment invoice not found.');
    }
    const invoice = invRes.rows[0];
    if (actorUser.roleCode === 'VEHICLE_OWNER' && invoice.payer_user_id !== actorUser.id) {
      throw httpError(403, 'FORBIDDEN_ROLE', 'You may only pay invoices assigned to your account.');
    }
    if (['PAID', 'VOID', 'REFUNDED'].includes(invoice.invoice_status)) {
      throw httpError(409, 'DUPLICATE_SUBMISSION', `Invoice ${invoice.invoice_uid} is already ${invoice.invoice_status}.`);
    }

    const outstanding = roundMoney(invoice.outstanding_balance);
    const payAmount = amount === null || amount === undefined ? outstanding : roundMoney(amount);
    if (!Number.isFinite(payAmount) || payAmount <= 0) {
      throw httpError(422, 'PAYMENT_AMOUNT_MISMATCH', 'Payment amount must be greater than zero.');
    }
    if (payAmount > outstanding) {
      throw httpError(
        422,
        'PAYMENT_AMOUNT_MISMATCH',
        `Payment amount (${payAmount.toFixed(2)}) exceeds invoice outstanding balance (${outstanding.toFixed(2)}).`
      );
    }
    if (payAmount < outstanding && !invoice.allow_partial_payment) {
      throw httpError(
        422,
        'PAYMENT_AMOUNT_MISMATCH',
        `Partial payments are disabled on invoice ${invoice.invoice_uid}. Full balance ${outstanding.toFixed(2)} is required.`
      );
    }

    const paymentReference = generatePaymentReference(
      invoice.channel_type === 'GBS_SUBSCRIPTION' ? 'GBS-SUB' : 'GBS-PAY'
    );

    const txRes = await client.query(
      `INSERT INTO payment_transactions_ledger (
         payment_reference, idempotency_key, tenant_id, payment_invoice_id, payer_user_id,
         channel_type, provider_code, payment_method, customer_momo_number,
         currency, amount, transaction_status,
         destination_account, destination_name, record_source, app_environment
       )
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,'CREATED',$12,$13,'APPLICATION',$14)
       RETURNING *`,
      [
        paymentReference,
        idempotencyKey ? String(idempotencyKey).trim() : null,
        tenantId,
        invoice.id,
        actorUser.id,
        invoice.channel_type,
        normalizedProvider,
        normalizedMethod,
        normalizedMomo ? normalizedMomo.local : null,
        invoice.currency,
        payAmount,
        invoice.destination_account,
        invoice.destination_name,
        String(config.nodeEnv || 'development').toUpperCase()
      ]
    );

    return { invoice, transaction: txRes.rows[0] };
  });

  // Execute external provider adapter outside DB lock (so network I/O never stalls PostgreSQL locks)
  let adapterResult;
  try {
    adapterResult = await initiateWithProviderAdapter({
      paymentReference: created.transaction.payment_reference,
      providerCode: normalizedProvider,
      paymentMethod: normalizedMethod,
      amount: created.transaction.amount,
      currency: created.transaction.currency,
      payerEmail: actorUser.email,
      momoPhoneLocal: normalizedMomo ? normalizedMomo.local : null,
      callbackUrl,
      metadata: {
        tenantId,
        invoiceUid: created.invoice.invoice_uid,
        channelType: created.invoice.channel_type,
        description: created.invoice.description
      },
      appUnavailable: Boolean(appUnavailable)
    });
  } catch (adapterErr) {
    await query(
      `UPDATE payment_transactions_ledger
       SET transaction_status = 'FAILED',
           failure_reason = $2,
           updated_at = NOW()
       WHERE id = $1`,
      [created.transaction.id, adapterErr.message]
    ).catch(() => {});
    throw adapterErr;
  }

  // Persist adapter authorization instructions (never falsely settles)
  const updatedRes = await query(
    `UPDATE payment_transactions_ledger
     SET transaction_status = $2,
         authorization_mode = $3,
         authorization_instruction = $4,
         checkout_url = $5,
         provider_tx_ref = $6,
         gateway_response_json = $7::jsonb,
         updated_at = NOW()
     WHERE id = $1
     RETURNING *`,
    [
      created.transaction.id,
      adapterResult.transactionStatus || 'REQUIRES_CUSTOMER_ACTION',
      adapterResult.authorizationMode || null,
      adapterResult.authorizationInstruction || null,
      adapterResult.checkoutUrl || null,
      adapterResult.providerTxRef || null,
      JSON.stringify(sanitizeGatewayPayload(adapterResult.gatewayResponse || { fallback: adapterResult.fallback }))
    ]
  );

  const transaction = updatedRes.rows[0];
  await recordAuditLog({
    tenantId,
    actorUserId: actorUser.id,
    actorRole: actorUser.roleCode,
    action: 'PAYMENT_TRANSACTION_INITIATED',
    entityType: 'payment_transaction',
    entityId: transaction.id,
    details: {
      paymentReference: transaction.payment_reference,
      providerCode: normalizedProvider,
      paymentMethod: normalizedMethod,
      amount: Number(transaction.amount),
      currency: transaction.currency,
      gatewayConfigured: Boolean(adapterResult.gatewayConfigured),
      status: transaction.transaction_status
    }
  }).catch(() => {});

  await emitDomainEvent({
    eventType: 'PAYMENT_TRANSACTION_INITIATED',
    sourceModule: 'PAYMENT_ENGINE',
    tenantId,
    actorId: actorUser.id,
    actorRole: actorUser.roleCode,
    entityType: 'payment_transaction',
    entityId: transaction.id,
    requestId,
    responseCode: 'PAYMENT_INITIATED',
    payload: {
      paymentReference: transaction.payment_reference,
      invoiceUid: created.invoice.invoice_uid,
      status: transaction.transaction_status,
      amount: Number(transaction.amount),
      currency: transaction.currency
    }
  }).catch(() => {});

  return {
    code: 'PAYMENT_INITIATED',
    httpStatus: 201,
    idempotentReplay: false,
    gatewayConfigured: Boolean(adapterResult.gatewayConfigured),
    transaction,
    invoice: {
      id: created.invoice.id,
      invoiceUid: created.invoice.invoice_uid,
      totalAmount: Number(created.invoice.total_amount),
      paidAmount: Number(created.invoice.paid_amount),
      outstandingBalance: Number(created.invoice.outstanding_balance),
      invoiceStatus: created.invoice.invoice_status
    },
    fallback: adapterResult.fallback,
    companyAgentMomo: GBS_COMPANY_AGENT_MOMO
  };
}

/**
 * Atomically settles a verified transaction and updates invoice balances (supporting partial and full settlement).
 */
async function settleTransactionAtomically(client, {
  txRow,
  providerTxRef = null,
  gatewayPayload = {},
  settledByActorType = 'PROVIDER_WEBHOOK',
  settledByActorId = null
}) {
  if (txRow.transaction_status === 'SUCCESSFUL') {
    const invNow = await client.query('SELECT * FROM payment_invoices WHERE id = $1', [txRow.payment_invoice_id]);
    return {
      duplicateIgnored: true,
      code: 'PAYMENT_DUPLICATE_IGNORED',
      transaction: txRow,
      invoice: invNow.rows[0]
    };
  }

  const invRes = await client.query(
    'SELECT * FROM payment_invoices WHERE id = $1 FOR UPDATE',
    [txRow.payment_invoice_id]
  );
  if (invRes.rows.length === 0) {
    throw httpError(404, 'RECORD_NOT_FOUND', 'Linked payment invoice missing.');
  }
  const invoice = invRes.rows[0];
  const txAmount = roundMoney(txRow.amount);
  const newPaid = roundMoney(Number(invoice.paid_amount) + txAmount);
  const totalAmount = roundMoney(invoice.total_amount);

  if (newPaid > totalAmount + 0.001) {
    throw httpError(
      422,
      'PAYMENT_AMOUNT_MISMATCH',
      `Settling ${txAmount.toFixed(2)} would exceed invoice total ${totalAmount.toFixed(2)}.`
    );
  }

  const newOutstanding = roundMoney(Math.max(0, totalAmount - newPaid));
  const newInvoiceStatus = newOutstanding === 0 ? 'PAID' : 'PARTIALLY_PAID';
  const receiptNumber = txRow.receipt_number || generateReceiptNumber();

  const updatedTxRes = await client.query(
    `UPDATE payment_transactions_ledger
     SET transaction_status = 'SUCCESSFUL',
         provider_tx_ref = COALESCE($2, provider_tx_ref),
         receipt_number = $3,
         gateway_response_json = gateway_response_json || $4::jsonb,
         confirmed_at = NOW(),
         updated_at = NOW()
     WHERE id = $1
     RETURNING *`,
    [
      txRow.id,
      providerTxRef,
      receiptNumber,
      JSON.stringify({
        settledByActorType,
        settledByActorId,
        verifiedAt: new Date().toISOString(),
        ...sanitizeGatewayPayload(gatewayPayload)
      })
    ]
  );

  const paidAtValue = newInvoiceStatus === 'PAID' ? new Date().toISOString() : (invoice.paid_at || null);
  const updatedInvRes = await client.query(
    `UPDATE payment_invoices
     SET paid_amount = $2,
         outstanding_balance = $3,
         invoice_status = $4,
         paid_at = $5,
         updated_at = NOW()
     WHERE id = $1
     RETURNING *`,
    [invoice.id, newPaid, newOutstanding, newInvoiceStatus, paidAtValue]
  );

  // Sync linked legacy subscription invoice if fully paid
  if (invoice.subscription_invoice_id && newInvoiceStatus === 'PAID') {
    await client.query(
      `UPDATE invoices
       SET status = 'PAID', paid_at = NOW(), updated_at = NOW()
       WHERE id = $1 AND status <> 'PAID'`,
      [invoice.subscription_invoice_id]
    ).catch(() => {});
  }

  // Command 6 Section 3: Automatic Tenant Billing Access Recalculation upon verified GBS_SUBSCRIPTION full settlement.
  // Strictly restores only billing-expired/grace/trial states (including data-preserved expiry locks) —
  // NEVER overrides administrative SUSPENDED / CANCELLED / manual security LOCKED restrictions!
  let accessRecalculated = false;
  if (invoice.channel_type === 'GBS_SUBSCRIPTION' && newInvoiceStatus === 'PAID') {
    const tRes = await client.query(
      `SELECT t.id, t.status, t.is_locked, s.data_preserved_locked_at
       FROM tenants t
       LEFT JOIN subscriptions s ON s.tenant_id = t.id
       WHERE t.id = $1
       FOR UPDATE OF t`,
      [invoice.tenant_id]
    );
    const tRow = tRes.rows[0];
    const currentTenantStatus = tRow?.status || '';
    const isBillingEligible =
      ['ACTIVE_TRIAL', 'TRIAL_EXPIRING', 'TRIAL_EXPIRED', 'GRACE_PERIOD', 'ACTIVE_PAID'].includes(currentTenantStatus) ||
      (currentTenantStatus === 'LOCKED' && Boolean(tRow?.data_preserved_locked_at));

    if (isBillingEligible) {
      await client.query(
        `UPDATE tenants
         SET status = 'ACTIVE_PAID',
             is_locked = FALSE,
             lock_reason = NULL,
             updated_at = NOW()
         WHERE id = $1`,
        [invoice.tenant_id]
      );
      await client.query(
        `UPDATE subscriptions
         SET status = 'ACTIVE_PAID',
             data_preserved_locked_at = NULL,
             subscription_start_at = COALESCE(subscription_start_at, NOW()),
             subscription_end_at = GREATEST(COALESCE(subscription_end_at, NOW()), NOW()) +
               CASE WHEN billing_cycle IN ('ANNUAL', '12_MONTHS') THEN INTERVAL '365 days'
                    WHEN billing_cycle = '8_MONTHS' THEN INTERVAL '240 days'
                    WHEN billing_cycle = '4_MONTHS' THEN INTERVAL '120 days'
                    ELSE INTERVAL '30 days' END,
             updated_at = NOW()
         WHERE tenant_id = $1`,
        [invoice.tenant_id]
      );
      accessRecalculated = true;
    }
  }

  return {
    duplicateIgnored: false,
    code: newInvoiceStatus === 'PAID' ? 'PAYMENT_SUCCESSFUL' : 'PAYMENT_PARTIAL_RECORDED',
    accessRecalculated,
    transaction: updatedTxRes.rows[0],
    invoice: updatedInvRes.rows[0]
  };
}

async function submitBankOrAgentReference({
  tenantId,
  actorUser,
  rawBody,
  transactionId,
  channelKind,
  institutionOrNetwork,
  payerReference,
  submittedAmount,
  proofNotes = null,
  proofAttachmentName = null,
  requestId = null
}) {
  assertNoForbiddenSecretFields(rawBody);

  const kind = String(channelKind || '').toUpperCase();
  if (!['BANK_TRANSFER', 'BANK_DEPOSIT', 'MOMO_AGENT_TRANSFER'].includes(kind)) {
    throw httpError(422, 'BUSINESS_RULE_VIOLATION', 'channelKind must be BANK_TRANSFER, BANK_DEPOSIT, or MOMO_AGENT_TRANSFER.');
  }

  const result = await withDbTransaction(async (client) => {
    const txRes = await client.query(
      `SELECT * FROM payment_transactions_ledger
       WHERE tenant_id = $1 AND (id::text = $2 OR payment_reference = $2 OR transaction_uid = $2)
       FOR UPDATE`,
      [tenantId, String(transactionId)]
    );
    if (txRes.rows.length === 0) {
      throw httpError(404, 'RECORD_NOT_FOUND', 'Payment transaction not found.');
    }
    const tx = txRes.rows[0];
    if (actorUser.roleCode === 'VEHICLE_OWNER' && tx.payer_user_id !== actorUser.id) {
      throw httpError(403, 'FORBIDDEN_ROLE', 'You may only submit references for your own transactions.');
    }
    if (['SUCCESSFUL', 'REFUNDED', 'REVERSED', 'CANCELLED'].includes(tx.transaction_status)) {
      throw httpError(409, 'DUPLICATE_SUBMISSION', `Transaction ${tx.payment_reference} is already ${tx.transaction_status}.`);
    }

    const expectedAmt = roundMoney(tx.amount);
    const claimedAmt = roundMoney(submittedAmount);
    if (Math.abs(expectedAmt - claimedAmt) > 0.009) {
      throw httpError(
        422,
        'PAYMENT_AMOUNT_MISMATCH',
        `Submitted amount (${claimedAmt.toFixed(2)}) must match transaction amount (${expectedAmt.toFixed(2)}).`
      );
    }

    const subRes = await client.query(
      `INSERT INTO bank_payment_submissions (
         tenant_id, payment_invoice_id, transaction_id, submitted_by_user_id,
         channel_kind, institution_or_network, payer_reference,
         submitted_amount, currency, proof_notes, proof_attachment_name,
         verification_status
       )
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,'UNDER_REVIEW')
       RETURNING *`,
      [
        tenantId,
        tx.payment_invoice_id,
        tx.id,
        actorUser.id,
        kind,
        String(institutionOrNetwork || '').trim(),
        String(payerReference || '').trim(),
        claimedAmt,
        tx.currency,
        proofNotes ? String(proofNotes).trim() : null,
        proofAttachmentName ? String(proofAttachmentName).trim() : null
      ]
    );

    const updatedTxRes = await client.query(
      `UPDATE payment_transactions_ledger
       SET transaction_status = 'UNDER_REVIEW',
           provider_tx_ref = $2,
           updated_at = NOW()
       WHERE id = $1
       RETURNING *`,
      [tx.id, String(payerReference || '').trim()]
    );

    return { submission: subRes.rows[0], transaction: updatedTxRes.rows[0] };
  });

  await recordAuditLog({
    tenantId,
    actorUserId: actorUser.id,
    actorRole: actorUser.roleCode,
    action: 'BANK_PAYMENT_REFERENCE_SUBMITTED',
    entityType: 'bank_payment_submission',
    entityId: result.submission.id,
    details: {
      submissionUid: result.submission.submission_uid,
      paymentReference: result.transaction.payment_reference,
      channelKind: kind,
      payerReference: result.submission.payer_reference,
      amount: Number(result.submission.submitted_amount)
    }
  }).catch(() => {});

  await emitDomainEvent({
    eventType: 'BANK_REFERENCE_SUBMITTED',
    sourceModule: 'PAYMENT_ENGINE',
    tenantId,
    actorId: actorUser.id,
    actorRole: actorUser.roleCode,
    entityType: 'bank_payment_submission',
    entityId: result.submission.id,
    requestId,
    responseCode: 'BANK_REFERENCE_SUBMITTED',
    payload: {
      submissionUid: result.submission.submission_uid,
      paymentReference: result.transaction.payment_reference
    }
  }).catch(() => {});

  emitDeveloperPaymentRealtime({
    eventType: 'BANK_REFERENCE_SUBMITTED',
    tenantId,
    submissionUid: result.submission.submission_uid,
    paymentReference: result.transaction.payment_reference
  });

  return {
    code: 'BANK_REFERENCE_SUBMITTED',
    httpStatus: 202,
    submission: result.submission,
    transaction: result.transaction
  };
}

async function reviewBankOrAgentSubmission({
  submissionId,
  actorType, // 'TENANT_ADMIN' | 'DEVELOPER'
  actorId,
  actorTenantId = null,
  decision, // 'VERIFIED' | 'REJECTED'
  reviewNotes = '',
  requestId = null
}) {
  const normalizedDecision = String(decision || '').toUpperCase();
  if (!['VERIFIED', 'REJECTED'].includes(normalizedDecision)) {
    throw httpError(422, 'BUSINESS_RULE_VIOLATION', 'Decision must be VERIFIED or REJECTED.');
  }
  if (normalizedDecision === 'REJECTED' && String(reviewNotes || '').trim().length < 3) {
    throw httpError(422, 'BUSINESS_RULE_VIOLATION', 'A clear rejection reason (min 3 chars) is required.');
  }

  const outcome = await withDbTransaction(async (client) => {
    const subRes = await client.query(
      `SELECT bs.*, tx.channel_type AS tx_channel_type
       FROM bank_payment_submissions bs
       JOIN payment_transactions_ledger tx ON tx.id = bs.transaction_id
       WHERE bs.id::text = $1 OR bs.submission_uid = $1
       FOR UPDATE OF bs`,
      [String(submissionId)]
    );
    if (subRes.rows.length === 0) {
      throw httpError(404, 'RECORD_NOT_FOUND', 'Bank/agent payment submission not found.');
    }
    const sub = subRes.rows[0];

    // Strict authority separation: Tenant Admins can NEVER self-approve GBS_SUBSCRIPTION payments!
    if (actorType !== 'DEVELOPER') {
      if (sub.tenant_id !== actorTenantId) {
        throw httpError(403, 'FORBIDDEN_ROLE', 'Cross-tenant payment review is forbidden.');
      }
      if (sub.tx_channel_type === 'GBS_SUBSCRIPTION') {
        throw httpError(
          403,
          'FORBIDDEN_ROLE',
          'GBS Subscription payments to Company Agent MoMo 0554594193 can only be verified by the GBS Developer/Platform Finance authority.'
        );
      }
    }

    if (sub.verification_status !== 'UNDER_REVIEW') {
      throw httpError(409, 'DUPLICATE_SUBMISSION', `Submission ${sub.submission_uid} is already ${sub.verification_status}.`);
    }

    const txRes = await client.query(
      'SELECT * FROM payment_transactions_ledger WHERE id = $1 FOR UPDATE',
      [sub.transaction_id]
    );
    const tx = txRes.rows[0];

    const updatedSubRes = await client.query(
      `UPDATE bank_payment_submissions
       SET verification_status = $2,
           verified_by_actor_type = $3,
           verified_by_id = $4,
           review_notes = $5,
           verified_at = NOW(),
           updated_at = NOW()
       WHERE id = $1
       RETURNING *`,
      [sub.id, normalizedDecision, actorType, actorId, String(reviewNotes || '').trim() || null]
    );

    if (normalizedDecision === 'REJECTED') {
      const failedTxRes = await client.query(
        `UPDATE payment_transactions_ledger
         SET transaction_status = 'FAILED',
             failure_reason = $2,
             updated_at = NOW()
         WHERE id = $1
         RETURNING *`,
        [tx.id, String(reviewNotes || '').trim()]
      );
      return {
        code: 'PAYMENT_FAILED',
        submission: updatedSubRes.rows[0],
        transaction: failedTxRes.rows[0],
        invoice: null,
        tenantId: sub.tenant_id
      };
    }

    const settled = await settleTransactionAtomically(client, {
      txRow: tx,
      providerTxRef: sub.payer_reference,
      gatewayPayload: {
        verificationMethod: sub.channel_kind,
        institutionOrNetwork: sub.institution_or_network,
        payerReference: sub.payer_reference,
        reviewNotes: String(reviewNotes || '').trim() || 'Verified cleanly'
      },
      settledByActorType: actorType,
      settledByActorId: actorId
    });

    return {
      code: settled.code,
      submission: updatedSubRes.rows[0],
      transaction: settled.transaction,
      invoice: settled.invoice,
      tenantId: sub.tenant_id
    };
  });

  await recordAuditLog({
    tenantId: outcome.tenantId,
    actorUserId: actorType === 'DEVELOPER' ? null : actorId,
    actorDeveloperId: actorType === 'DEVELOPER' ? actorId : null,
    actorRole: actorType,
    action: normalizedDecision === 'VERIFIED' ? 'BANK_PAYMENT_VERIFIED' : 'BANK_PAYMENT_REJECTED',
    entityType: 'bank_payment_submission',
    entityId: outcome.submission.id,
    details: {
      submissionUid: outcome.submission.submission_uid,
      decision: normalizedDecision,
      paymentReference: outcome.transaction.payment_reference,
      receiptNumber: outcome.transaction.receipt_number || null
    }
  }).catch(() => {});

  await emitDomainEvent({
    eventType: normalizedDecision === 'VERIFIED' ? 'PAYMENT_SETTLED' : 'PAYMENT_FAILED',
    sourceModule: 'PAYMENT_ENGINE',
    tenantId: outcome.tenantId,
    actorId,
    actorRole: actorType,
    entityType: 'payment_transaction',
    entityId: outcome.transaction.id,
    requestId,
    responseCode: outcome.code,
    payload: {
      paymentReference: outcome.transaction.payment_reference,
      status: outcome.transaction.transaction_status,
      receiptNumber: outcome.transaction.receipt_number || null
    },
    notify: normalizedDecision === 'VERIFIED'
      ? {
          recipientUserId: outcome.transaction.payer_user_id || null,
          category: 'BILLING_PAYMENT',
          severity: 'INFO',
          title: 'Payment Verified & Receipt Issued',
          message: `Payment ${outcome.transaction.payment_reference} (${outcome.transaction.currency} ${Number(outcome.transaction.amount).toFixed(2)}) has been verified. Receipt: ${outcome.transaction.receipt_number}.`,
          actionUrl: '/dashboard/subscription'
        }
      : null
  }).catch(() => {});

  emitDeveloperPaymentRealtime({
    eventType: normalizedDecision === 'VERIFIED' ? 'PAYMENT_SETTLED' : 'PAYMENT_FAILED',
    tenantId: outcome.tenantId,
    paymentReference: outcome.transaction.payment_reference,
    status: outcome.transaction.transaction_status
  });

  return outcome;
}

function verifyProviderWebhookSignature({ providerCode, headers, rawBody }) {
  const provider = String(providerCode || '').toUpperCase();
  const payload = String(rawBody || '');

  if (provider === 'PAYSTACK') {
    const secret = config.integrations.payments.paystackSecretKey || config.integrations.payments.webhookSecret || config.integrations.payments.stripeWebhookSecret;
    const provided = String(headers['x-paystack-signature'] || '').trim().toLowerCase();
    if (!secret || !provided) return false;
    const expected = crypto.createHmac('sha512', secret).update(payload).digest('hex').toLowerCase();
    if (provided.length !== expected.length) return false;
    return crypto.timingSafeEqual(Buffer.from(provided), Buffer.from(expected));
  }

  const secret = provider === 'HUBTEL'
    ? (config.integrations.payments.hubtelClientSecret || config.integrations.payments.webhookSecret || config.integrations.payments.stripeWebhookSecret)
    : (config.integrations.payments.webhookSecret || config.integrations.payments.stripeWebhookSecret);
  const headerName = provider === 'HUBTEL' ? 'x-hubtel-signature' : 'x-gbs-payment-signature';
  const provided = String(headers[headerName] || headers['x-gbs-payment-signature'] || '').trim().toLowerCase();
  if (!secret || !provided) return false;
  const expected = crypto.createHmac('sha256', secret).update(payload).digest('hex').toLowerCase();
  if (provided.length !== expected.length) return false;
  return crypto.timingSafeEqual(Buffer.from(provided), Buffer.from(expected));
}

function extractWebhookDetails(providerCode, body) {
  const provider = String(providerCode || '').toUpperCase();
  const eventName = String(body?.event || body?.status || '').toLowerCase();
  const data = body?.data || body || {};
  const paymentReference = String(
    data.reference || data.clientReference || data.paymentReference || body?.paymentReference || ''
  ).trim();
  const externalEventId = String(
    body?.id || data.id || data.transactionId || `${provider}-${paymentReference}-${eventName}`
  ).slice(0, 150);
  const currency = String(data.currency || body?.currency || 'GHS').toUpperCase();
  const providerTxRef = String(data.id || data.checkoutId || data.providerTxRef || paymentReference).slice(0, 150);

  // Paystack sends minor units (pesewas/kobo) when event starts with charge./refund.; allow explicit amountMinor or amount
  let paidAmount = null;
  if (provider === 'PAYSTACK' && data.amount !== undefined && data.amount !== null) {
    paidAmount = roundMoney(Number(data.amount) / 100);
  } else if (data.amount !== undefined && data.amount !== null) {
    paidAmount = roundMoney(Number(data.amount));
  }

  let mappedStatus = 'PROCESSING';
  if (['charge.success', 'payment.success', 'successful', 'paid', 'completed'].includes(eventName) || data.status === 'success') {
    mappedStatus = 'SUCCESSFUL';
  } else if (['charge.failed', 'payment.failed', 'failed'].includes(eventName) || data.status === 'failed') {
    mappedStatus = 'FAILED';
  } else if (['charge.abandoned', 'expired', 'payment.expired'].includes(eventName) || data.status === 'abandoned') {
    mappedStatus = 'EXPIRED';
  } else if (['charge.cancelled', 'cancelled', 'canceled'].includes(eventName)) {
    mappedStatus = 'CANCELLED';
  } else if (['charge.reversed', 'reversed'].includes(eventName)) {
    mappedStatus = 'REVERSED';
  } else if (['refund.processed', 'refunded'].includes(eventName)) {
    mappedStatus = 'REFUNDED';
  }

  return {
    provider,
    eventName,
    paymentReference,
    externalEventId,
    paidAmount,
    currency,
    providerTxRef,
    mappedStatus,
    failureReason: data.gateway_response || data.reason || body?.reason || null
  };
}

async function processSignedProviderWebhook({ providerCode, headers, rawBody, body, ipAddress = null, requestId = null }) {
  const provider = String(providerCode || '').toUpperCase();
  const details = extractWebhookDetails(provider, body);
  const signatureValid = verifyProviderWebhookSignature({ providerCode: provider, headers, rawBody });

  if (!signatureValid) {
    await query(
      `INSERT INTO payment_webhook_deliveries (
         provider_code, external_event_id, payment_reference, signature_valid,
         delivery_status, error_message, payload_json
       )
       VALUES ($1,$2,$3,FALSE,'REJECTED_SIGNATURE','Invalid cryptographic webhook signature',$4::jsonb)`,
      [provider, details.externalEventId, details.paymentReference || null, JSON.stringify(sanitizeGatewayPayload(body))]
    ).catch(() => {});

    await recordSecurityEvent({
      eventType: 'PAYMENT_WEBHOOK_SIGNATURE_INVALID',
      severity: 'HIGH',
      ipAddress,
      details: { providerCode: provider, paymentReference: details.paymentReference }
    }).catch(() => {});

    throw httpError(401, 'INVALID_WEBHOOK_SIGNATURE', 'Payment webhook signature verification failed.');
  }

  if (!details.paymentReference) {
    throw httpError(400, 'VALIDATION_ERROR', 'Webhook payload is missing payment reference.');
  }

  const outcome = await withDbTransaction(async (client) => {
    const txRes = await client.query(
      'SELECT * FROM payment_transactions_ledger WHERE payment_reference = $1 FOR UPDATE',
      [details.paymentReference]
    );
    if (txRes.rows.length === 0) {
      throw httpError(404, 'RECORD_NOT_FOUND', `No payment transaction found for reference ${details.paymentReference}.`);
    }
    const tx = txRes.rows[0];

    // Strict currency & amount verification against authoritative DB record
    if (details.currency && details.currency !== tx.currency) {
      await client.query(
        `INSERT INTO payment_webhook_deliveries (
           provider_code, external_event_id, payment_reference, signature_valid,
           delivery_status, error_message, payload_json
         )
         VALUES ($1,$2,$3,TRUE,'FAILED_RETRY_SCHEDULED',$4,$5::jsonb)`,
        [
          provider,
          details.externalEventId,
          tx.payment_reference,
          `Currency mismatch: expected ${tx.currency}, received ${details.currency}`,
          JSON.stringify(sanitizeGatewayPayload(body))
        ]
      );
      throw httpError(422, 'PAYMENT_AMOUNT_MISMATCH', `Currency mismatch: expected ${tx.currency}, received ${details.currency}.`);
    }

    if (details.mappedStatus === 'SUCCESSFUL') {
      if (details.paidAmount === null || Math.abs(roundMoney(tx.amount) - details.paidAmount) > 0.009) {
        await client.query(
          `INSERT INTO payment_webhook_deliveries (
             provider_code, external_event_id, payment_reference, signature_valid,
             delivery_status, error_message, payload_json
           )
           VALUES ($1,$2,$3,TRUE,'FAILED_RETRY_SCHEDULED',$4,$5::jsonb)`,
          [
            provider,
            details.externalEventId,
            tx.payment_reference,
            `Amount mismatch: expected ${Number(tx.amount).toFixed(2)}, received ${details.paidAmount}`,
            JSON.stringify(sanitizeGatewayPayload(body))
          ]
        );
        throw httpError(
          422,
          'PAYMENT_AMOUNT_MISMATCH',
          `Verified provider amount (${details.paidAmount}) does not match expected amount (${Number(tx.amount).toFixed(2)}).`
        );
      }

      const settled = await settleTransactionAtomically(client, {
        txRow: tx,
        providerTxRef: details.providerTxRef,
        gatewayPayload: body,
        settledByActorType: `WEBHOOK_${provider}`
      });

      await client.query(
        `INSERT INTO payment_webhook_deliveries (
           provider_code, external_event_id, payment_reference, signature_valid,
           delivery_status, payload_json
         )
         VALUES ($1,$2,$3,TRUE,$4,$5::jsonb)`,
        [
          provider,
          details.externalEventId,
          tx.payment_reference,
          settled.duplicateIgnored ? 'DUPLICATE_IGNORED' : 'VERIFIED',
          JSON.stringify(sanitizeGatewayPayload(body))
        ]
      );

      return {
        code: settled.code,
        duplicateIgnored: settled.duplicateIgnored,
        transaction: settled.transaction,
        invoice: settled.invoice,
        tenantId: tx.tenant_id
      };
    }

    // Handle non-success webhook transitions (FAILED, EXPIRED, CANCELLED, REVERSED, PROCESSING)
    const nextStatus = PAYMENT_STATES_11.includes(details.mappedStatus) ? details.mappedStatus : 'PROCESSING';
    const effectiveStatus = (tx.transaction_status === 'SUCCESSFUL' && !['REVERSED', 'REFUNDED'].includes(nextStatus))
      ? tx.transaction_status
      : nextStatus;
    const updatedTxRes = await client.query(
      `UPDATE payment_transactions_ledger
       SET transaction_status = $2,
           provider_tx_ref = COALESCE($3, provider_tx_ref),
           failure_reason = COALESCE($4, failure_reason),
           updated_at = NOW()
       WHERE id = $1
       RETURNING *`,
      [tx.id, effectiveStatus, details.providerTxRef, details.failureReason]
    );

    await client.query(
      `INSERT INTO payment_webhook_deliveries (
         provider_code, external_event_id, payment_reference, signature_valid,
         delivery_status, payload_json
       )
       VALUES ($1,$2,$3,TRUE,'VERIFIED',$4::jsonb)`,
      [provider, details.externalEventId, tx.payment_reference, JSON.stringify(sanitizeGatewayPayload(body))]
    );

    const codeByStatus = {
      FAILED: 'PAYMENT_FAILED',
      EXPIRED: 'PAYMENT_EXPIRED',
      CANCELLED: 'PAYMENT_CANCELLED',
      REVERSED: 'PAYMENT_REVERSED',
      REFUNDED: 'PAYMENT_REFUNDED',
      PROCESSING: 'PAYMENT_PROCESSING'
    };

    return {
      code: codeByStatus[nextStatus] || 'PAYMENT_PROCESSING',
      duplicateIgnored: false,
      transaction: updatedTxRes.rows[0],
      invoice: null,
      tenantId: tx.tenant_id
    };
  });

  await emitDomainEvent({
    eventType: `PAYMENT_WEBHOOK_${outcome.transaction.transaction_status}`,
    sourceModule: 'PAYMENT_ENGINE',
    tenantId: outcome.tenantId,
    entityType: 'payment_transaction',
    entityId: outcome.transaction.id,
    requestId,
    responseCode: outcome.code,
    payload: {
      providerCode: provider,
      paymentReference: outcome.transaction.payment_reference,
      status: outcome.transaction.transaction_status,
      receiptNumber: outcome.transaction.receipt_number || null,
      duplicateIgnored: outcome.duplicateIgnored
    }
  }).catch(() => {});

  emitDeveloperPaymentRealtime({
    eventType: `PAYMENT_WEBHOOK_${outcome.transaction.transaction_status}`,
    tenantId: outcome.tenantId,
    paymentReference: outcome.transaction.payment_reference,
    status: outcome.transaction.transaction_status
  });

  return outcome;
}

async function cancelPaymentTransaction({ tenantId, actorUser, transactionId, reason = 'Cancelled by user' }) {
  return withDbTransaction(async (client) => {
    const txRes = await client.query(
      `SELECT * FROM payment_transactions_ledger
       WHERE tenant_id = $1 AND (id::text = $2 OR payment_reference = $2 OR transaction_uid = $2)
       FOR UPDATE`,
      [tenantId, String(transactionId)]
    );
    if (txRes.rows.length === 0) {
      throw httpError(404, 'RECORD_NOT_FOUND', 'Payment transaction not found.');
    }
    const tx = txRes.rows[0];
    if (actorUser.roleCode === 'VEHICLE_OWNER' && tx.payer_user_id !== actorUser.id) {
      throw httpError(403, 'FORBIDDEN_ROLE', 'You may only cancel your own pending transactions.');
    }
    if (!CANCELLABLE_STATES.has(tx.transaction_status)) {
      throw httpError(
        409,
        'BUSINESS_RULE_VIOLATION',
        `Cannot cancel transaction in status ${tx.transaction_status}. Only CREATED, PENDING, or REQUIRES_CUSTOMER_ACTION transactions can be cancelled.`
      );
    }

    const updatedRes = await client.query(
      `UPDATE payment_transactions_ledger
       SET transaction_status = 'CANCELLED',
           failure_reason = $2,
           updated_at = NOW()
       WHERE id = $1
       RETURNING *`,
      [tx.id, String(reason || 'Cancelled by user').slice(0, 300)]
    );

    await recordAuditLog({
      tenantId,
      actorUserId: actorUser.id,
      actorRole: actorUser.roleCode,
      action: 'PAYMENT_TRANSACTION_CANCELLED',
      entityType: 'payment_transaction',
      entityId: tx.id,
      details: { paymentReference: tx.payment_reference, reason }
    }).catch(() => {});

    return {
      code: 'PAYMENT_CANCELLED',
      transaction: updatedRes.rows[0]
    };
  });
}

async function refundPaymentTransaction({
  transactionId,
  actorType, // 'TENANT_ADMIN' | 'DEVELOPER'
  actorId,
  actorTenantId = null,
  reason
}) {
  if (!reason || String(reason).trim().length < 5) {
    throw httpError(422, 'BUSINESS_RULE_VIOLATION', 'A refund justification (min 5 chars) is required.');
  }

  return withDbTransaction(async (client) => {
    const txRes = await client.query(
      `SELECT * FROM payment_transactions_ledger
       WHERE id::text = $1 OR payment_reference = $1 OR transaction_uid = $1
       FOR UPDATE`,
      [String(transactionId)]
    );
    if (txRes.rows.length === 0) {
      throw httpError(404, 'RECORD_NOT_FOUND', 'Payment transaction not found.');
    }
    const tx = txRes.rows[0];

    if (actorType !== 'DEVELOPER') {
      if (tx.tenant_id !== actorTenantId) {
        throw httpError(403, 'FORBIDDEN_ROLE', 'Cross-tenant refund is forbidden.');
      }
      if (tx.channel_type === 'GBS_SUBSCRIPTION') {
        throw httpError(403, 'FORBIDDEN_ROLE', 'Only GBS Developer authority can refund GBS Subscription transactions.');
      }
    }

    if (tx.transaction_status !== 'SUCCESSFUL') {
      throw httpError(
        409,
        'BUSINESS_RULE_VIOLATION',
        `Only SUCCESSFUL transactions can be refunded (current status: ${tx.transaction_status}).`
      );
    }

    const invRes = await client.query(
      'SELECT * FROM payment_invoices WHERE id = $1 FOR UPDATE',
      [tx.payment_invoice_id]
    );
    const invoice = invRes.rows[0];
    const txAmount = roundMoney(tx.amount);
    const newPaid = roundMoney(Math.max(0, Number(invoice.paid_amount) - txAmount));
    const newOutstanding = roundMoney(Number(invoice.total_amount) - newPaid);
    const newInvoiceStatus = newPaid === 0 ? 'REFUNDED' : 'PARTIALLY_PAID';

    const updatedTxRes = await client.query(
      `UPDATE payment_transactions_ledger
       SET transaction_status = 'REFUNDED',
           refunded_at = NOW(),
           refund_reason = $2,
           updated_at = NOW()
       WHERE id = $1
       RETURNING *`,
      [tx.id, String(reason).trim()]
    );

    const updatedInvRes = await client.query(
      `UPDATE payment_invoices
       SET paid_amount = $2,
           outstanding_balance = $3,
           invoice_status = $4,
           updated_at = NOW()
       WHERE id = $1
       RETURNING *`,
      [invoice.id, newPaid, newOutstanding, newInvoiceStatus]
    );

    await recordAuditLog({
      tenantId: tx.tenant_id,
      actorUserId: actorType === 'DEVELOPER' ? null : actorId,
      actorDeveloperId: actorType === 'DEVELOPER' ? actorId : null,
      actorRole: actorType,
      action: 'PAYMENT_TRANSACTION_REFUNDED',
      entityType: 'payment_transaction',
      entityId: tx.id,
      details: {
        paymentReference: tx.payment_reference,
        amount: txAmount,
        reason: String(reason).trim(),
        newInvoiceStatus
      }
    }).catch(() => {});

    return {
      code: 'PAYMENT_REFUNDED',
      transaction: updatedTxRes.rows[0],
      invoice: updatedInvRes.rows[0]
    };
  });
}

async function retryPaymentTransaction({
  tenantId,
  actorUser,
  rawBody,
  transactionId,
  providerCode = null,
  paymentMethod = null,
  customerMomoNumber = null,
  appUnavailable = false,
  requestId = null
}) {
  assertNoForbiddenSecretFields(rawBody);

  const txRes = await query(
    `SELECT * FROM payment_transactions_ledger
     WHERE tenant_id = $1 AND (id::text = $2 OR payment_reference = $2 OR transaction_uid = $2)
     LIMIT 1`,
    [tenantId, String(transactionId)]
  );
  if (txRes.rows.length === 0) {
    throw httpError(404, 'RECORD_NOT_FOUND', 'Original payment transaction not found.');
  }
  const orig = txRes.rows[0];
  if (!RETRYABLE_STATES.has(orig.transaction_status)) {
    throw httpError(
      409,
      'BUSINESS_RULE_VIOLATION',
      `Transaction ${orig.payment_reference} is ${orig.transaction_status}; only FAILED, CANCELLED, or EXPIRED transactions can be retried.`
    );
  }

  return initiateMultiChannelPayment({
    tenantId,
    actorUser,
    rawBody,
    invoiceId: orig.payment_invoice_id,
    providerCode: providerCode || orig.provider_code,
    paymentMethod: paymentMethod || orig.payment_method,
    amount: Number(orig.amount),
    customerMomoNumber: customerMomoNumber || orig.customer_momo_number,
    appUnavailable,
    requestId
  });
}

async function listPaymentTransactions({
  tenantId,
  roleCode,
  userId,
  status = null,
  channelType = null,
  paymentMethod = null,
  limit = 50,
  offset = 0
}) {
  const params = [tenantId];
  const where = ['t.tenant_id = $1'];

  if (roleCode === 'VEHICLE_OWNER') {
    params.push(userId);
    where.push(`t.payer_user_id = $${params.length}`);
  }
  if (status) {
    params.push(String(status).toUpperCase());
    where.push(`t.transaction_status = $${params.length}`);
  }
  if (channelType) {
    params.push(String(channelType).toUpperCase());
    where.push(`t.channel_type = $${params.length}`);
  }
  if (paymentMethod) {
    params.push(String(paymentMethod).toUpperCase());
    where.push(`t.payment_method = $${params.length}`);
  }

  const safeLimit = Math.min(Math.max(Number(limit) || 50, 1), 200);
  const safeOffset = Math.max(Number(offset) || 0, 0);
  params.push(safeLimit, safeOffset);

  const res = await query(
    `SELECT t.*, pi.invoice_uid, pi.description AS invoice_description, pi.invoice_status,
            pi.total_amount AS invoice_total, pi.paid_amount AS invoice_paid, pi.outstanding_balance AS invoice_outstanding,
            u.full_name AS payer_name, u.email AS payer_email
     FROM payment_transactions_ledger t
     JOIN payment_invoices pi ON pi.id = t.payment_invoice_id
     LEFT JOIN users u ON u.id = t.payer_user_id
     WHERE ${where.join(' AND ')}
     ORDER BY t.created_at DESC
     LIMIT $${params.length - 1} OFFSET $${params.length}`,
    params
  );

  return res.rows;
}

async function getTransactionByIdOrReference({ tenantId = null, roleCode = null, userId = null, idOrRef, isDeveloper = false }) {
  const params = [String(idOrRef)];
  let scopeSql = '';
  if (!isDeveloper) {
    params.push(tenantId);
    scopeSql = ` AND t.tenant_id = $2`;
  }

  const res = await query(
    `SELECT t.*, pi.invoice_uid, pi.description AS invoice_description, pi.service_category,
            pi.total_amount AS invoice_total, pi.paid_amount AS invoice_paid,
            pi.outstanding_balance AS invoice_outstanding, pi.invoice_status,
            COALESCE(tn.custom_brand_name, tn.name) AS organization_name,
            tn.custom_logo_url AS organization_logo_url,
            u.full_name AS payer_name, u.email AS payer_email
     FROM payment_transactions_ledger t
     JOIN payment_invoices pi ON pi.id = t.payment_invoice_id
     JOIN tenants tn ON tn.id = t.tenant_id
     LEFT JOIN users u ON u.id = t.payer_user_id
     WHERE (t.id::text = $1 OR t.payment_reference = $1 OR t.transaction_uid = $1)${scopeSql}
     LIMIT 1`,
    params
  );
  if (res.rows.length === 0) {
    throw httpError(404, 'RECORD_NOT_FOUND', 'Payment transaction not found.');
  }
  const tx = res.rows[0];
  if (!isDeveloper && roleCode === 'VEHICLE_OWNER' && tx.payer_user_id !== userId) {
    throw httpError(403, 'FORBIDDEN_ROLE', 'You may only access your own payment transactions.');
  }
  return tx;
}

async function verifyTransactionStatus({ tenantId, roleCode, userId, reference }) {
  const tx = await getTransactionByIdOrReference({
    tenantId,
    roleCode,
    userId,
    idOrRef: reference,
    isDeveloper: false
  });

  if (tx.transaction_status === 'SUCCESSFUL') {
    return {
      code: 'PAYMENT_SUCCESSFUL',
      verified: true,
      transaction: tx,
      message: PAYMENT_STATE_MESSAGES.SUCCESSFUL
    };
  }

  // Server-to-server verification against Paystack ONLY when real Paystack secret is configured
  if (tx.provider_code === 'PAYSTACK' && config.integrations.payments.paystackConfigured) {
    const resp = await fetch(`https://api.paystack.co/transaction/verify/${encodeURIComponent(tx.payment_reference)}`, {
      headers: { Authorization: `Bearer ${config.integrations.payments.paystackSecretKey}` }
    });
    const json = await resp.json().catch(() => ({}));
    if (resp.ok && json.status && json.data?.status === 'success') {
      const paidMajor = roundMoney(Number(json.data.amount) / 100);
      if (Math.abs(paidMajor - roundMoney(tx.amount)) > 0.009) {
        throw httpError(422, 'PAYMENT_AMOUNT_MISMATCH', 'Paystack verified amount does not match database balance.');
      }
      const settled = await withDbTransaction(async (client) => {
        const lockRes = await client.query('SELECT * FROM payment_transactions_ledger WHERE id = $1 FOR UPDATE', [tx.id]);
        return settleTransactionAtomically(client, {
          txRow: lockRes.rows[0],
          providerTxRef: String(json.data.id || tx.payment_reference),
          gatewayPayload: json.data,
          settledByActorType: 'SERVER_VERIFY_PAYSTACK'
        });
      });
      return {
        code: settled.code,
        verified: true,
        transaction: settled.transaction,
        invoice: settled.invoice,
        message: PAYMENT_STATE_MESSAGES.SUCCESSFUL
      };
    }
  }

  return {
    code: tx.transaction_status === 'UNDER_REVIEW' ? 'PAYMENT_UNDER_REVIEW' : 'PAYMENT_PENDING',
    verified: false,
    transaction: tx,
    message: PAYMENT_STATE_MESSAGES[tx.transaction_status] || 'Payment has not yet been confirmed by the provider.'
  };
}

async function getFinancialReportSummary({ tenantId = null, isDeveloper = false, fromDate = null, toDate = null }) {
  const params = [];
  const invWhere = [];
  const txWhere = [];
  const subWhere = [];

  if (!isDeveloper) {
    params.push(tenantId);
    invWhere.push(`tenant_id = $${params.length}`);
    txWhere.push(`tenant_id = $${params.length}`);
    subWhere.push(`tenant_id = $${params.length}`);
  }
  if (fromDate) {
    params.push(fromDate);
    invWhere.push(`created_at >= $${params.length}::timestamptz`);
    txWhere.push(`created_at >= $${params.length}::timestamptz`);
    subWhere.push(`created_at >= $${params.length}::timestamptz`);
  }
  if (toDate) {
    params.push(toDate);
    invWhere.push(`created_at <= $${params.length}::timestamptz`);
    txWhere.push(`created_at <= $${params.length}::timestamptz`);
    subWhere.push(`created_at <= $${params.length}::timestamptz`);
  }

  const invClause = invWhere.length ? `WHERE ${invWhere.join(' AND ')}` : '';
  const txClause = txWhere.length ? `WHERE ${txWhere.join(' AND ')}` : '';
  const subClause = subWhere.length ? `WHERE ${subWhere.join(' AND ')}` : '';

  const [invAgg, txByStatus, txByMethod, txByChannel, pendingSubs, webhookStats, periodAgg] = await Promise.all([
    query(
      `SELECT COUNT(*)::int AS total_invoices,
              COALESCE(SUM(total_amount), 0)::numeric(14,2) AS total_invoiced,
              COALESCE(SUM(paid_amount), 0)::numeric(14,2) AS total_collected,
              COALESCE(SUM(outstanding_balance), 0)::numeric(14,2) AS total_outstanding,
              COUNT(*) FILTER (WHERE invoice_status = 'PAID')::int AS paid_invoices,
              COUNT(*) FILTER (WHERE invoice_status = 'PARTIALLY_PAID')::int AS partial_invoices,
              COUNT(*) FILTER (WHERE invoice_status = 'UNPAID')::int AS unpaid_invoices
       FROM payment_invoices ${invClause}`,
      params
    ),
    query(
      `SELECT transaction_status, COUNT(*)::int AS count, COALESCE(SUM(amount), 0)::numeric(14,2) AS total_amount
       FROM payment_transactions_ledger ${txClause}
       GROUP BY transaction_status`,
      params
    ),
    query(
      `SELECT payment_method, provider_code, COUNT(*)::int AS count,
              COALESCE(SUM(amount) FILTER (WHERE transaction_status = 'SUCCESSFUL'), 0)::numeric(14,2) AS collected_amount,
              COALESCE(SUM(amount) FILTER (WHERE transaction_status = 'REFUNDED'), 0)::numeric(14,2) AS refunded_amount
       FROM payment_transactions_ledger ${txClause}
       GROUP BY payment_method, provider_code
       ORDER BY collected_amount DESC`,
      params
    ),
    query(
      `SELECT channel_type, COUNT(*)::int AS count,
              COALESCE(SUM(amount) FILTER (WHERE transaction_status = 'SUCCESSFUL'), 0)::numeric(14,2) AS collected_amount,
              COALESCE(SUM(amount) FILTER (WHERE transaction_status = 'UNDER_REVIEW'), 0)::numeric(14,2) AS under_review_amount
       FROM payment_transactions_ledger ${txClause}
       GROUP BY channel_type`,
      params
    ),
    query(
      `SELECT COUNT(*) FILTER (WHERE verification_status = 'UNDER_REVIEW')::int AS pending_bank_reviews,
              COUNT(*) FILTER (WHERE verification_status = 'VERIFIED')::int AS verified_bank_reviews,
              COUNT(*) FILTER (WHERE verification_status = 'REJECTED')::int AS rejected_bank_reviews
       FROM bank_payment_submissions ${subClause}`,
      params
    ),
    isDeveloper
      ? query(
          `SELECT delivery_status, COUNT(*)::int AS count
           FROM payment_webhook_deliveries
           GROUP BY delivery_status`
        )
      : Promise.resolve({ rows: [] }),
    query(
      `SELECT
         COALESCE(SUM(amount) FILTER (WHERE transaction_status = 'SUCCESSFUL' AND confirmed_at >= date_trunc('day', NOW())), 0)::numeric(14,2) AS daily_collected,
         COUNT(*) FILTER (WHERE transaction_status = 'SUCCESSFUL' AND confirmed_at >= date_trunc('day', NOW()))::int AS daily_count,
         COALESCE(SUM(amount) FILTER (WHERE transaction_status = 'SUCCESSFUL' AND confirmed_at >= date_trunc('week', NOW())), 0)::numeric(14,2) AS weekly_collected,
         COUNT(*) FILTER (WHERE transaction_status = 'SUCCESSFUL' AND confirmed_at >= date_trunc('week', NOW()))::int AS weekly_count,
         COALESCE(SUM(amount) FILTER (WHERE transaction_status = 'SUCCESSFUL' AND confirmed_at >= date_trunc('month', NOW())), 0)::numeric(14,2) AS monthly_collected,
         COUNT(*) FILTER (WHERE transaction_status = 'SUCCESSFUL' AND confirmed_at >= date_trunc('month', NOW()))::int AS monthly_count
       FROM payment_transactions_ledger ${txClause}`,
      params
    )
  ]);

  const pRow = periodAgg.rows[0] || {};
  return {
    scope: isDeveloper ? 'PLATFORM_DEVELOPER_GLOBAL' : 'TENANT_FINANCE',
    companyAgentMomo: GBS_COMPANY_AGENT_MOMO,
    invoices: invAgg.rows[0],
    periodBreakdown: {
      daily: { amount: Number(pRow.daily_collected || 0), count: Number(pRow.daily_count || 0) },
      weekly: { amount: Number(pRow.weekly_collected || 0), count: Number(pRow.weekly_count || 0) },
      monthly: { amount: Number(pRow.monthly_collected || 0), count: Number(pRow.monthly_count || 0) }
    },
    byStatus: txByStatus.rows,
    byMethod: txByMethod.rows,
    byChannel: txByChannel.rows,
    bankReviews: pendingSubs.rows[0],
    webhooks: webhookStats.rows,
    generatedAt: new Date().toISOString()
  };
}

function escapeCsv(val) {
  const s = val === null || val === undefined ? '' : String(val);
  if (s.includes(',') || s.includes('"') || s.includes('\n')) {
    return `"${s.replace(/"/g, '""')}"`;
  }
  return s;
}

async function exportTransactionsCsv({ tenantId = null, isDeveloper = false }) {
  const params = isDeveloper ? [] : [tenantId];
  const where = isDeveloper ? '' : 'WHERE t.tenant_id = $1';
  const res = await query(
    `SELECT t.transaction_uid, t.payment_reference, t.receipt_number, pi.invoice_uid,
            COALESCE(tn.custom_brand_name, tn.name) AS organization_name,
            t.channel_type, t.provider_code, t.payment_method, t.currency, t.amount,
            t.transaction_status, t.destination_account, t.confirmed_at, t.created_at
     FROM payment_transactions_ledger t
     JOIN payment_invoices pi ON pi.id = t.payment_invoice_id
     JOIN tenants tn ON tn.id = t.tenant_id
     ${where}
     ORDER BY t.created_at DESC
     LIMIT 1000`,
    params
  );

  const headers = [
    'Transaction UID', 'Payment Reference', 'Receipt Number', 'Invoice UID',
    'Organization', 'Channel', 'Provider', 'Method', 'Currency', 'Amount',
    'Status', 'Destination Account', 'Confirmed At', 'Created At'
  ];
  const lines = [headers.join(',')];
  for (const r of res.rows) {
    lines.push([
      r.transaction_uid, r.payment_reference, r.receipt_number || '', r.invoice_uid,
      r.organization_name, r.channel_type, r.provider_code, r.payment_method, r.currency,
      Number(r.amount).toFixed(2), r.transaction_status, r.destination_account || '',
      r.confirmed_at ? new Date(r.confirmed_at).toISOString() : '',
      new Date(r.created_at).toISOString()
    ].map(escapeCsv).join(','));
  }
  return lines.join('\n');
}

async function getDeveloperPaymentOverview() {
  const [summary, channels, pendingSubmissions, recentTransactions, recentWebhooks] = await Promise.all([
    getFinancialReportSummary({ isDeveloper: true }),
    getPaymentChannelsAndConfig(),
    query(
      `SELECT bs.*, pi.invoice_uid, pi.channel_type, tx.payment_reference,
              COALESCE(tn.custom_brand_name, tn.name) AS organization_name
       FROM bank_payment_submissions bs
       JOIN payment_invoices pi ON pi.id = bs.payment_invoice_id
       JOIN payment_transactions_ledger tx ON tx.id = bs.transaction_id
       JOIN tenants tn ON tn.id = bs.tenant_id
       WHERE bs.verification_status = 'UNDER_REVIEW'
       ORDER BY bs.created_at ASC
       LIMIT 100`
    ),
    query(
      `SELECT t.*, pi.invoice_uid, COALESCE(tn.custom_brand_name, tn.name) AS organization_name
       FROM payment_transactions_ledger t
       JOIN payment_invoices pi ON pi.id = t.payment_invoice_id
       JOIN tenants tn ON tn.id = t.tenant_id
       ORDER BY t.created_at DESC
       LIMIT 100`
    ),
    query(
      `SELECT id, provider_code, external_event_id, payment_reference, signature_valid,
              delivery_status, retry_count, error_message, created_at
       FROM payment_webhook_deliveries
       ORDER BY created_at DESC
       LIMIT 100`
    )
  ]);

  return {
    summary,
    channels,
    pendingSubmissions: pendingSubmissions.rows,
    recentTransactions: recentTransactions.rows,
    recentWebhooks: recentWebhooks.rows
  };
}

async function updateDeveloperGatewayConfig({ providerCode, isEnabled, companyAgentMomoNumber, companyAgentMomoName, developerId }) {
  const code = String(providerCode || '').toUpperCase();
  const res = await query(
    `UPDATE payment_gateway_configs
     SET is_enabled = COALESCE($2, is_enabled),
         company_agent_momo_number = COALESCE($3, company_agent_momo_number),
         company_agent_momo_name = COALESCE($4, company_agent_momo_name),
         updated_at = NOW()
     WHERE provider_code = $1
     RETURNING *`,
    [
      code,
      typeof isEnabled === 'boolean' ? isEnabled : null,
      companyAgentMomoNumber || null,
      companyAgentMomoName || null
    ]
  );
  if (res.rows.length === 0) {
    throw httpError(404, 'RECORD_NOT_FOUND', `Gateway provider "${code}" not found.`);
  }
  await recordAuditLog({
    actorDeveloperId: developerId,
    actorRole: 'DEVELOPER',
    action: 'PAYMENT_GATEWAY_CONFIG_UPDATED',
    entityType: 'payment_gateway_config',
    entityId: res.rows[0].id,
    details: { providerCode: code, isEnabled: res.rows[0].is_enabled }
  }).catch(() => {});
  return res.rows[0];
}

async function reconcileDeveloperTransaction({ idOrRef, developerId }) {
  const tx = await getTransactionByIdOrReference({ idOrRef, isDeveloper: true });
  const verification = await verifyTransactionStatus({
    tenantId: tx.tenant_id,
    roleCode: 'TENANT_ADMIN',
    userId: tx.payer_user_id,
    reference: tx.payment_reference
  });

  await recordAuditLog({
    tenantId: tx.tenant_id,
    actorDeveloperId: developerId,
    actorRole: 'DEVELOPER',
    action: 'DEVELOPER_TRANSACTION_RECONCILED',
    entityType: 'payment_transaction',
    entityId: tx.id,
    details: {
      paymentReference: tx.payment_reference,
      verified: verification.verified,
      statusAfter: verification.transaction?.transaction_status || tx.transaction_status
    }
  }).catch(() => {});

  return verification;
}

async function retryFailedWebhookDelivery({ deliveryId, developerId }) {
  const whRes = await query(
    `SELECT * FROM payment_webhook_deliveries WHERE id = $1 LIMIT 1`,
    [deliveryId]
  );
  if (whRes.rows.length === 0) {
    throw httpError(404, 'RECORD_NOT_FOUND', 'Webhook delivery record not found.');
  }
  const wh = whRes.rows[0];
  if (!wh.signature_valid) {
    throw httpError(403, 'INVALID_WEBHOOK_SIGNATURE', 'Unsigned or invalid-signature webhook deliveries cannot be replayed.');
  }
  if (!wh.payment_reference) {
    throw httpError(422, 'BUSINESS_RULE_VIOLATION', 'Webhook delivery has no payment reference to reconcile.');
  }

  const txRes = await query(
    'SELECT * FROM payment_transactions_ledger WHERE payment_reference = $1 LIMIT 1',
    [wh.payment_reference]
  );
  if (txRes.rows.length === 0) {
    throw httpError(404, 'RECORD_NOT_FOUND', `Transaction ${wh.payment_reference} not found.`);
  }

  const outcome = await withDbTransaction(async (client) => {
    const lockRes = await client.query('SELECT * FROM payment_transactions_ledger WHERE id = $1 FOR UPDATE', [txRes.rows[0].id]);
    const tx = lockRes.rows[0];
    const settled = await settleTransactionAtomically(client, {
      txRow: tx,
      providerTxRef: wh.external_event_id || tx.payment_reference,
      gatewayPayload: wh.payload_json || {},
      settledByActorType: 'DEVELOPER_WEBHOOK_RETRY',
      settledByActorId: developerId
    });
    const updWh = await client.query(
      `UPDATE payment_webhook_deliveries
       SET delivery_status = 'RECONCILED',
           retry_count = retry_count + 1,
           error_message = NULL
       WHERE id = $1
       RETURNING *`,
      [wh.id]
    );
    return { settled, webhook: updWh.rows[0] };
  });

  await recordAuditLog({
    tenantId: txRes.rows[0].tenant_id,
    actorDeveloperId: developerId,
    actorRole: 'DEVELOPER',
    action: 'PAYMENT_WEBHOOK_RETRY_RECONCILED',
    entityType: 'payment_webhook_delivery',
    entityId: wh.id,
    details: { paymentReference: wh.payment_reference, retryCount: outcome.webhook.retry_count }
  }).catch(() => {});

  emitDeveloperPaymentRealtime({
    eventType: 'WEBHOOK_RECONCILED',
    tenantId: txRes.rows[0].tenant_id,
    paymentReference: wh.payment_reference
  });

  return {
    code: outcome.settled.code,
    webhook: outcome.webhook,
    transaction: outcome.settled.transaction,
    invoice: outcome.settled.invoice
  };
}

module.exports = {
  getPaymentChannelsAndConfig,
  createPaymentInvoice,
  listPaymentInvoices,
  getPaymentInvoiceDetail,
  initiateMultiChannelPayment,
  submitBankOrAgentReference,
  reviewBankOrAgentSubmission,
  processSignedProviderWebhook,
  cancelPaymentTransaction,
  refundPaymentTransaction,
  retryPaymentTransaction,
  listPaymentTransactions,
  getTransactionByIdOrReference,
  verifyTransactionStatus,
  getFinancialReportSummary,
  exportTransactionsCsv,
  getDeveloperPaymentOverview,
  updateDeveloperGatewayConfig,
  reconcileDeveloperTransaction,
  retryFailedWebhookDelivery
};
