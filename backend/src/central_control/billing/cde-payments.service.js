'use strict';

const crypto = require('crypto');
const { getPool, query } = require('../../config/database');
const { sha256Hex } = require('../../security/crypto.service');
const devRepo = require('../../developer/developer.repository');
const socService = require('../soc/cde-soc.service');

const PROVIDER_ENV_KEYS = Object.freeze({
  GHANA_MOMO: {
    name: 'Ghanaian Mobile Money (MTN MoMo / Telecel / AT)',
    envSecretKey: 'GHANA_MOMO_WEBHOOK_SECRET',
    signatureAlgorithm: 'sha256',
    merchantEnvKey: 'GHANA_MOMO_MERCHANT_ID'
  },
  BANK_TRANSFER: {
    name: 'Bank Settlement Verification Gateway',
    envSecretKey: 'BANK_PAYMENT_WEBHOOK_SECRET',
    signatureAlgorithm: 'sha256',
    merchantEnvKey: 'BANK_MERCHANT_ACCOUNT_ID'
  },
  PAYSTACK: {
    name: 'Paystack Ghana & International Cards/MoMo',
    envSecretKey: 'PAYSTACK_SECRET_KEY',
    signatureAlgorithm: 'sha512',
    merchantEnvKey: 'PAYSTACK_MERCHANT_ID'
  },
  INTERNATIONAL_GATEWAY: {
    name: 'International Payment Provider (Stripe / Flutterwave)',
    envSecretKey: 'INTL_PAYMENT_WEBHOOK_SECRET',
    signatureAlgorithm: 'sha256',
    merchantEnvKey: 'INTL_MERCHANT_ACCOUNT_ID'
  },
  REGIONAL_PROVIDER: {
    name: 'Future Regional Payment Provider Adapter',
    envSecretKey: 'REGIONAL_PAYMENT_WEBHOOK_SECRET',
    signatureAlgorithm: 'sha256',
    merchantEnvKey: 'REGIONAL_MERCHANT_ACCOUNT_ID'
  }
});

function httpError(statusCode, code, message, details = null) {
  const err = new Error(message);
  err.statusCode = statusCode;
  err.code = code;
  if (details) err.details = details;
  return err;
}

function generateUid(prefix) {
  const d = new Date();
  const stamp = `${d.getUTCFullYear()}${String(d.getUTCMonth() + 1).padStart(2, '0')}${String(d.getUTCDate()).padStart(2, '0')}`;
  return `${prefix}-${stamp}-${crypto.randomBytes(3).toString('hex').toUpperCase()}`;
}

function getPaymentProvidersStatus() {
  return Object.entries(PROVIDER_ENV_KEYS).map(([code, meta]) => {
    const hasSecret = Boolean(String(process.env[meta.envSecretKey] || '').trim());
    return {
      providerCode: code,
      providerName: meta.name,
      signatureAlgorithm: meta.signatureAlgorithm.toUpperCase(),
      requiredEnvSecret: meta.envSecretKey,
      configured: hasSecret,
      status: hasSecret ? 'CONFIGURED' : 'UNCONFIGURED',
      frontendSuccessTrusted: false
    };
  });
}

function canonicalWebhookString(payload) {
  return JSON.stringify({
    transactionUid: payload.transactionUid || '',
    providerCode: String(payload.providerCode || '').toUpperCase(),
    merchantAccountId: payload.merchantAccountId || '',
    tenantId: payload.tenantId || '',
    invoiceId: payload.invoiceId || '',
    providerTxRef: payload.providerTxRef || '',
    confirmedAmount: Number(payload.confirmedAmount || 0).toFixed(2),
    currency: String(payload.currency || '').toUpperCase()
  });
}

function computeProviderWebhookSignature(providerCode, payload, secret) {
  const meta = PROVIDER_ENV_KEYS[String(providerCode || '').toUpperCase()];
  if (!meta) {
    throw httpError(400, 'UNSUPPORTED_PAYMENT_PROVIDER', `Unsupported payment provider: ${providerCode}`);
  }
  const canonical = canonicalWebhookString(payload);
  return crypto.createHmac(meta.signatureAlgorithm, String(secret)).update(canonical).digest('hex');
}

function resolveProviderWebhookSecret(providerCode) {
  const meta = PROVIDER_ENV_KEYS[String(providerCode || '').toUpperCase()];
  if (!meta) return null;
  const configured = String(process.env[meta.envSecretKey] || '').trim();
  if (configured) return configured;
  return null;
}

/**
 * STAGE 1: Payment Initiation
 * Binds an initiated payment strictly to an exact invoice, tenant, merchant account, expected amount & currency.
 * NEVER settles an invoice or activates a tenant here.
 */
async function initiatePayment(
  actor,
  { invoiceId, providerCode, merchantAccountId, idempotencyKey = null },
  { ipAddress = null } = {}
) {
  const provider = String(providerCode || '').toUpperCase();
  if (!PROVIDER_ENV_KEYS[provider]) {
    throw httpError(400, 'UNSUPPORTED_PAYMENT_PROVIDER', `Unsupported payment provider: ${provider}`);
  }

  const invRes = await query('SELECT * FROM cde_global_invoices WHERE id = $1 LIMIT 1', [invoiceId]);
  if (invRes.rows.length === 0) {
    throw httpError(404, 'GLOBAL_INVOICE_NOT_FOUND', 'Invoice not found.');
  }
  const invoice = invRes.rows[0];
  if (invoice.status === 'PAID' || Number(invoice.outstanding_balance) <= 0) {
    throw httpError(409, 'INVOICE_ALREADY_PAID', 'This invoice has already been settled in full.');
  }
  if (invoice.status === 'VOID') {
    throw httpError(409, 'INVOICE_VOID', 'Cannot initiate payment on a voided invoice.');
  }

  const resolvedIdemKey = String(idempotencyKey || `pay_${crypto.randomBytes(12).toString('hex')}`).trim();
  const dup = await query('SELECT * FROM cde_payment_transactions WHERE idempotency_key = $1 LIMIT 1', [resolvedIdemKey]);
  if (dup.rows.length > 0) {
    if (dup.rows[0].invoice_id !== invoice.id || dup.rows[0].provider_code !== provider) {
      throw httpError(409, 'PAYMENT_IDEMPOTENCY_CONFLICT', 'Payment idempotency key already used for a different invoice or provider.');
    }
    return { transaction: dup.rows[0], idempotentReplay: true };
  }

  const txUid = generateUid('PAY');
  const ins = await query(
    `INSERT INTO cde_payment_transactions
      (transaction_uid, invoice_id, global_tenant_id, registered_system_id, provider_code,
       merchant_account_id, idempotency_key, expected_amount, currency, stage_status, initiated_by)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,'INITIATED',$10)
     RETURNING *`,
    [
      txUid,
      invoice.id,
      invoice.global_tenant_id,
      invoice.registered_system_id,
      provider,
      String(merchantAccountId).trim(),
      resolvedIdemKey,
      invoice.outstanding_balance,
      invoice.currency,
      actor?.id || null
    ]
  );

  await devRepo.recordDeveloperLog({
    channel: 'AUDIT',
    action: 'CDE_PAYMENT_INITIATED',
    ipAddress,
    severity: 'INFO',
    metadata: {
      transactionUid: txUid,
      invoiceNumber: invoice.invoice_number,
      providerCode: provider,
      expectedAmount: invoice.outstanding_balance,
      currency: invoice.currency
    }
  });

  return {
    transaction: ins.rows[0],
    idempotentReplay: false,
    nextStage: 'AWAITING_BACKEND_PROVIDER_WEBHOOK_VERIFICATION'
  };
}

/**
 * STAGE 2: Strict Backend Provider Confirmation / Webhook Verification
 * NEVER trusts a frontend payment success message!
 * Verifies: Provider identity, Webhook cryptographic signature, Merchant account,
 * Tenant, Invoice, Exact Amount, Exact Currency, and Transaction Reference Idempotency.
 */
async function verifyProviderCallback(payload, { webhookSignature = null, ipAddress = null } = {}) {
  // Explicitly reject frontend-only payment success claims without cryptographic backend verification
  if (payload.frontendSuccess === true && !webhookSignature && !payload.webhookSignature) {
    await socService.ingestSecuritySignal(null, {
      eventCategory: 'PAYMENT_MANIPULATION',
      tenantId: payload.tenantId || null,
      accountIdentifier: payload.transactionUid || 'payment-callback',
      ipAddress,
      detectionReason: 'Client attempted to confirm payment using untrusted frontendSuccess flag without backend provider webhook signature.'
    }).catch(() => {});
    throw httpError(
      403,
      'FRONTEND_PAYMENT_TRUST_FORBIDDEN',
      'Frontend payment success messages are NEVER trusted. Official backend provider webhook verification is mandatory.'
    );
  }

  const sig = String(webhookSignature || payload.webhookSignature || '').trim();
  if (!sig) {
    throw httpError(401, 'WEBHOOK_SIGNATURE_REQUIRED', 'Cryptographic provider webhook signature is mandatory.');
  }

  const txRes = await query(
    'SELECT * FROM cde_payment_transactions WHERE transaction_uid = $1 LIMIT 1',
    [String(payload.transactionUid || '').trim()]
  );
  if (txRes.rows.length === 0) {
    throw httpError(404, 'PAYMENT_TRANSACTION_NOT_FOUND', 'Initiated payment transaction not found.');
  }
  const tx = txRes.rows[0];

  // Idempotency: if already confirmed/settled/activated with the same providerTxRef, return idempotently
  if (tx.stage_status !== 'INITIATED' && tx.provider_tx_ref === payload.providerTxRef) {
    return { transaction: tx, idempotentReplay: true, verified: true };
  }
  if (tx.stage_status !== 'INITIATED') {
    throw httpError(409, 'PAYMENT_ALREADY_PROCESSED', `Payment transaction is already in stage ${tx.stage_status}.`);
  }

  const secret = resolveProviderWebhookSecret(tx.provider_code);
  if (!secret) {
    throw httpError(
      503,
      'PAYMENT_PROVIDER_SECRET_UNCONFIGURED',
      `Webhook verification secret (${PROVIDER_ENV_KEYS[tx.provider_code].envSecretKey}) is not configured in runtime environment. Cannot verify callback without real credentials.`
    );
  }

  // 1. Verify Provider Identity
  const incomingProvider = String(payload.providerCode || '').toUpperCase();
  if (incomingProvider !== tx.provider_code) {
    throw httpError(403, 'PAYMENT_PROVIDER_MISMATCH', `Callback provider (${incomingProvider}) does not match initiated provider (${tx.provider_code}).`);
  }

  // 2. Verify Cryptographic Webhook Signature (timing-safe)
  const expectedSig = computeProviderWebhookSignature(tx.provider_code, payload, secret);
  const sigBuf = Buffer.from(sig, 'hex');
  const expBuf = Buffer.from(expectedSig, 'hex');
  if (sigBuf.length !== expBuf.length || !crypto.timingSafeEqual(sigBuf, expBuf)) {
    await socService.ingestSecuritySignal(null, {
      eventCategory: 'PAYMENT_MANIPULATION',
      tenantId: tx.global_tenant_id,
      accountIdentifier: tx.transaction_uid,
      ipAddress,
      detectionReason: `Invalid cryptographic webhook signature on ${tx.provider_code} payment callback (${tx.transaction_uid}).`
    }).catch(() => {});
    throw httpError(403, 'INVALID_WEBHOOK_SIGNATURE', 'Payment webhook cryptographic signature verification failed.');
  }

  // 3. Verify Merchant Account
  if (String(payload.merchantAccountId || '').trim() !== tx.merchant_account_id) {
    throw httpError(403, 'MERCHANT_ACCOUNT_MISMATCH', 'Merchant account in provider callback does not match GBS authorized merchant account.');
  }

  // 4. Verify Tenant ID
  if (String(payload.tenantId || '').trim() !== tx.global_tenant_id) {
    throw httpError(403, 'PAYMENT_TENANT_MISMATCH', 'Tenant identifier in callback does not match initiated payment transaction.');
  }

  // 5. Verify Invoice ID
  if (String(payload.invoiceId || '').trim() !== tx.invoice_id) {
    throw httpError(403, 'PAYMENT_INVOICE_MISMATCH', 'Invoice identifier in callback does not match initiated payment transaction.');
  }

  // 6. Verify Currency
  const incomingCurrency = String(payload.currency || '').toUpperCase();
  if (incomingCurrency !== tx.currency) {
    await socService.ingestSecuritySignal(null, {
      eventCategory: 'PAYMENT_MANIPULATION',
      tenantId: tx.global_tenant_id,
      accountIdentifier: tx.transaction_uid,
      ipAddress,
      detectionReason: `Payment currency tampering detected: expected ${tx.currency}, received ${incomingCurrency}.`
    }).catch(() => {});
    throw httpError(400, 'PAYMENT_CURRENCY_MISMATCH', `Currency mismatch: expected ${tx.currency}, received ${incomingCurrency}.`);
  }

  // 7. Verify Exact Amount (reject underpayment tampering)
  const confirmedAmount = Number(payload.confirmedAmount);
  const expectedAmount = Number(tx.expected_amount);
  if (!Number.isFinite(confirmedAmount) || confirmedAmount < expectedAmount) {
    await socService.ingestSecuritySignal(null, {
      eventCategory: 'PAYMENT_MANIPULATION',
      tenantId: tx.global_tenant_id,
      accountIdentifier: tx.transaction_uid,
      ipAddress,
      detectionReason: `Payment amount tampering detected: expected ${expectedAmount} ${tx.currency}, callback reported ${confirmedAmount}.`
    }).catch(() => {});
    throw httpError(
      400,
      'PAYMENT_AMOUNT_MISMATCH',
      `Verified amount (${confirmedAmount}) is below expected invoice balance (${expectedAmount} ${tx.currency}).`
    );
  }

  // 8. Verify Provider Transaction Reference Uniqueness (replay protection)
  const refDup = await query(
    'SELECT id, transaction_uid FROM cde_payment_transactions WHERE provider_tx_ref = $1 AND id <> $2 LIMIT 1',
    [String(payload.providerTxRef).trim(), tx.id]
  );
  if (refDup.rows.length > 0) {
    throw httpError(409, 'DUPLICATE_PROVIDER_TRANSACTION_REF', 'Provider transaction reference has already been used for another payment.');
  }

  const checks = {
    providerIdentityVerified: true,
    webhookSignatureVerified: true,
    merchantAccountVerified: true,
    tenantMatched: true,
    invoiceMatched: true,
    amountVerified: true,
    currencyVerified: true,
    referenceUniqueVerified: true
  };

  const upd = await query(
    `UPDATE cde_payment_transactions
     SET provider_tx_ref = $2,
         confirmed_amount = $3,
         stage_status = 'PROVIDER_CONFIRMED',
         webhook_signature_verified = TRUE,
         verification_checks_json = $4,
         provider_confirmed_at = NOW(),
         updated_at = NOW()
     WHERE id = $1
     RETURNING *`,
    [tx.id, String(payload.providerTxRef).trim(), confirmedAmount, JSON.stringify(checks)]
  );

  await devRepo.recordDeveloperLog({
    channel: 'AUDIT',
    action: 'CDE_PAYMENT_PROVIDER_VERIFIED',
    ipAddress,
    severity: 'INFO',
    metadata: {
      transactionUid: tx.transaction_uid,
      providerCode: tx.provider_code,
      providerTxRef: payload.providerTxRef,
      confirmedAmount,
      currency: tx.currency
    }
  });

  return {
    transaction: upd.rows[0],
    verified: true,
    checks,
    nextStage: 'READY_FOR_INVOICE_SETTLEMENT'
  };
}

/**
 * STAGE 3: Invoice Settlement & Tamper-Evident Receipt Generation
 * STRICTLY requires stage_status === 'PROVIDER_CONFIRMED' & webhook_signature_verified === TRUE.
 */
async function settleInvoiceFromVerifiedPayment(actor, transactionIdOrUid, { ipAddress = null } = {}) {
  const val = String(transactionIdOrUid || '').trim();
  const isUuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(val);
  const txRes = await query(
    `SELECT * FROM cde_payment_transactions WHERE ${isUuid ? 'id = $1' : 'transaction_uid = $1'} LIMIT 1`,
    [val]
  );
  if (txRes.rows.length === 0) {
    throw httpError(404, 'PAYMENT_TRANSACTION_NOT_FOUND', 'Payment transaction not found.');
  }
  const tx = txRes.rows[0];
  if (tx.stage_status !== 'PROVIDER_CONFIRMED' || !tx.webhook_signature_verified) {
    throw httpError(
      409,
      'UNVERIFIED_PAYMENT_FORBIDDEN',
      `Cannot settle invoice from transaction in stage ${tx.stage_status}. Verified backend provider confirmation is mandatory.`
    );
  }

  const pool = getPool();
  const client = await pool.connect();
  try {
    await client.query('BEGIN');

    const invUpd = await client.query(
      `UPDATE cde_global_invoices
       SET amount_paid = amount_paid + $2,
           outstanding_balance = GREATEST(0, outstanding_balance - $2),
           status = CASE WHEN GREATEST(0, outstanding_balance - $2) = 0 THEN 'PAID' ELSE 'PARTIALLY_PAID' END,
           paid_at = CASE WHEN GREATEST(0, outstanding_balance - $2) = 0 THEN NOW() ELSE paid_at END,
           updated_at = NOW()
       WHERE id = $1
       RETURNING *`,
      [tx.invoice_id, tx.confirmed_amount]
    );
    const invoice = invUpd.rows[0];

    const receiptNumber = generateUid('RCPT');
    const receiptDigest = sha256Hex(JSON.stringify({
      receiptNumber,
      transactionUid: tx.transaction_uid,
      invoiceNumber: invoice.invoice_number,
      amountSettled: tx.confirmed_amount,
      currency: tx.currency,
      providerCode: tx.provider_code,
      providerTxRef: tx.provider_tx_ref
    }));

    const rcptIns = await client.query(
      `INSERT INTO cde_payment_receipts
        (receipt_number, transaction_id, invoice_id, global_tenant_id, amount_settled,
         currency, provider_code, provider_tx_ref, receipt_sha256)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)
       RETURNING *`,
      [
        receiptNumber,
        tx.id,
        tx.invoice_id,
        tx.global_tenant_id,
        tx.confirmed_amount,
        tx.currency,
        tx.provider_code,
        tx.provider_tx_ref,
        receiptDigest
      ]
    );

    const txUpd = await client.query(
      `UPDATE cde_payment_transactions
       SET stage_status = 'SETTLED', settled_at = NOW(), updated_at = NOW()
       WHERE id = $1
       RETURNING *`,
      [tx.id]
    );

    await client.query('COMMIT');

    await devRepo.recordDeveloperLog({
      channel: 'AUDIT',
      action: 'CDE_INVOICE_SETTLED_RECEIPT_ISSUED',
      ipAddress,
      severity: 'INFO',
      metadata: {
        actorId: actor?.id || null,
        transactionUid: tx.transaction_uid,
        invoiceNumber: invoice.invoice_number,
        receiptNumber
      }
    });

    return {
      transaction: txUpd.rows[0],
      invoice,
      receipt: rcptIns.rows[0],
      nextStage: 'READY_FOR_SUBSCRIPTION_ACTIVATION'
    };
  } catch (err) {
    await client.query('ROLLBACK');
    throw err;
  } finally {
    client.release();
  }
}

/**
 * STAGE 4: Subscription Activation / Renewal
 * STRICTLY requires stage_status === 'SETTLED' (verified & settled payment)
 * AND strictly requires prior Developer tenant approval (NEVER activates unapproved tenants!).
 */
async function activateSubscriptionFromSettledPayment(
  actor,
  transactionIdOrUid,
  { validDays = 365 } = {},
  { ipAddress = null } = {}
) {
  const val = String(transactionIdOrUid || '').trim();
  const isUuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(val);
  const txRes = await query(
    `SELECT * FROM cde_payment_transactions WHERE ${isUuid ? 'id = $1' : 'transaction_uid = $1'} LIMIT 1`,
    [val]
  );
  if (txRes.rows.length === 0) {
    throw httpError(404, 'PAYMENT_TRANSACTION_NOT_FOUND', 'Payment transaction not found.');
  }
  const tx = txRes.rows[0];
  if (tx.stage_status !== 'SETTLED' || !tx.webhook_signature_verified) {
    throw httpError(
      409,
      'UNSETTLED_PAYMENT_FORBIDDEN',
      `Cannot activate tenant subscription from transaction in stage ${tx.stage_status}. Payment must be verified AND settled first.`
    );
  }

  const tRes = await query('SELECT * FROM cde_global_tenants WHERE id = $1 LIMIT 1', [tx.global_tenant_id]);
  const tenant = tRes.rows[0];
  if (!tenant || ['PENDING_APPROVAL', 'CORRECTIONS_REQUESTED', 'REJECTED', 'DELETED'].includes(tenant.onboarding_status)) {
    throw httpError(
      409,
      'TENANT_APPROVAL_REQUIRED_BEFORE_ACTIVATION',
      `Tenant ${tenant?.tenant_code || tx.global_tenant_id} is in status ${tenant?.onboarding_status} and cannot be activated without prior Developer approval.`
    );
  }

  const days = Math.min(3650, Math.max(1, Number(validDays || 365)));
  const pool = getPool();
  const client = await pool.connect();
  try {
    await client.query('BEGIN');

    const tenUpd = await client.query(
      `UPDATE cde_global_tenants
       SET onboarding_status = 'ACTIVE',
           subscription_status = 'ACTIVE',
           license_status = CASE WHEN license_status = 'NOT_ISSUED' THEN 'ISSUED' ELSE license_status END,
           local_entitlement_valid_until = NOW() + make_interval(days => $2::int),
           updated_at = NOW()
       WHERE id = $1
       RETURNING *`,
      [tenant.id, days]
    );

    const txUpd = await client.query(
      `UPDATE cde_payment_transactions
       SET stage_status = 'ACTIVATED', activated_at = NOW(), updated_at = NOW()
       WHERE id = $1
       RETURNING *`,
      [tx.id]
    );

    await client.query('COMMIT');

    await devRepo.recordDeveloperLog({
      channel: 'AUDIT',
      action: 'CDE_SUBSCRIPTION_ACTIVATED_FROM_VERIFIED_PAYMENT',
      ipAddress,
      severity: 'HIGH',
      metadata: {
        actorId: actor?.id || null,
        transactionUid: tx.transaction_uid,
        tenantCode: tenant.tenant_code,
        validDays: days
      }
    });

    return {
      transaction: txUpd.rows[0],
      tenant: tenUpd.rows[0],
      activated: true
    };
  } catch (err) {
    await client.query('ROLLBACK');
    throw err;
  } finally {
    client.release();
  }
}

async function listPayments({ tenantId = null, stageStatus = null } = {}) {
  const conds = [];
  const params = [];
  if (tenantId) {
    params.push(tenantId);
    conds.push(`p.global_tenant_id = $${params.length}`);
  }
  if (stageStatus) {
    params.push(String(stageStatus).toUpperCase());
    conds.push(`p.stage_status = $${params.length}`);
  }
  const where = conds.length > 0 ? `WHERE ${conds.join(' AND ')}` : '';
  const res = await query(
    `SELECT p.*, i.invoice_number, t.tenant_code, t.organization_name
     FROM cde_payment_transactions p
     JOIN cde_global_invoices i ON i.id = p.invoice_id
     JOIN cde_global_tenants t ON t.id = p.global_tenant_id
     ${where}
     ORDER BY p.created_at DESC
     LIMIT 200`,
    params
  );
  return res.rows;
}

async function listReceipts({ tenantId = null } = {}) {
  const params = [];
  const where = tenantId ? (params.push(tenantId), 'WHERE r.global_tenant_id = $1') : '';
  const res = await query(
    `SELECT r.*, i.invoice_number, t.tenant_code, t.organization_name
     FROM cde_payment_receipts r
     JOIN cde_global_invoices i ON i.id = r.invoice_id
     JOIN cde_global_tenants t ON t.id = r.global_tenant_id
     ${where}
     ORDER BY r.issued_at DESC
     LIMIT 200`,
    params
  );
  return res.rows;
}

module.exports = {
  PROVIDER_ENV_KEYS,
  getPaymentProvidersStatus,
  computeProviderWebhookSignature,
  initiatePayment,
  verifyProviderCallback,
  settleInvoiceFromVerifiedPayment,
  activateSubscriptionFromSettledPayment,
  listPayments,
  listReceipts
};
