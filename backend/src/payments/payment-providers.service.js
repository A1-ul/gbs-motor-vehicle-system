'use strict';

const crypto = require('crypto');
const { config } = require('../config/env');

const GBS_COMPANY_AGENT_MOMO = Object.freeze({
  network: 'MTN_MOMO',
  number: config.integrations.payments.agentMomoNumber || '0554594193',
  accountName: config.integrations.payments.agentMomoName || 'Gabriel Kubi Osei-Appiah',
  country: 'Ghana',
  currency: 'GHS',
  notice:
    'Verify the official recipient name Gabriel Kubi Osei-Appiah (0554594193) before authorizing Mobile Money payments to GBS. GBS will NEVER request your MoMo PIN, OTP, or CVV.'
});

const PAYMENT_STATES_11 = Object.freeze([
  'CREATED',
  'PENDING',
  'REQUIRES_CUSTOMER_ACTION',
  'PROCESSING',
  'SUCCESSFUL',
  'FAILED',
  'CANCELLED',
  'EXPIRED',
  'REVERSED',
  'REFUNDED',
  'UNDER_REVIEW'
]);

const PAYMENT_STATE_MESSAGES = Object.freeze({
  CREATED: 'Payment request created and waiting for initiation.',
  PENDING: 'Payment initiated and awaiting network processing.',
  REQUIRES_CUSTOMER_ACTION: 'Please authorize the payment on your mobile money handset prompt or provider checkout page.',
  PROCESSING: 'Payment authorization received and currently confirming with provider.',
  SUCCESSFUL: 'Payment confirmed by official provider verification and settled cleanly.',
  FAILED: 'Payment could not be completed. Review failure details and safely retry with your reference.',
  CANCELLED: 'Payment was cancelled before completion. No charge was credited.',
  EXPIRED: 'Payment authorization prompt expired before confirmation. You may retry safely.',
  REVERSED: 'Payment transaction was reversed by the provider.',
  REFUNDED: 'Confirmed payment was refunded to the payer account.',
  UNDER_REVIEW: 'Payment reference and supporting details are awaiting finance/developer verification.'
});

const GHANA_NETWORK_PREFIXES = Object.freeze({
  MTN_MOMO: ['024', '025', '053', '054', '055', '059'],
  TELECEL_CASH: ['020', '050'],
  AT_MONEY: ['026', '027', '056', '057']
});

const FORBIDDEN_SECRET_KEYS = new Set([
  'momopin', 'pin', 'cardnumber', 'pan', 'cvv', 'cvc', 'cvv2', 'cardpin', 'atmpin', 'otp', 'otpcode', 'bankingpassword'
]);

function httpError(statusCode, code, message, details = null) {
  const err = new Error(message);
  err.statusCode = statusCode;
  err.code = code;
  if (details) err.details = details;
  return err;
}

/**
 * Blocks any caller attempting to submit MoMo PINs, raw card PANs, CVVs, or OTP secrets through GBS.
 */
function assertNoForbiddenSecretFields(payload, depth = 0) {
  if (!payload || typeof payload !== 'object' || depth > 8) return;
  if (Array.isArray(payload)) {
    payload.forEach((item) => assertNoForbiddenSecretFields(item, depth + 1));
    return;
  }
  for (const [key, val] of Object.entries(payload)) {
    const normalizedKey = String(key || '').toLowerCase().replace(/[^a-z0-9]/g, '');
    if (FORBIDDEN_SECRET_KEYS.has(normalizedKey)) {
      throw httpError(
        400,
        'PAYMENT_SENSITIVE_FIELD_FORBIDDEN',
        `Sensitive credential field "${key}" must never be collected, transmitted, or stored in GBS.`
      );
    }
    if (val && typeof val === 'object') {
      assertNoForbiddenSecretFields(val, depth + 1);
    }
  }
}

/**
 * Validates and normalizes Ghanaian Mobile Money numbers for MTN, Telecel Cash, and AT Money.
 */
function validateAndNormalizeGhanaMomoNumber(rawPhone, paymentMethod = 'MTN_MOMO') {
  const digits = String(rawPhone || '').replace(/[\s()-]/g, '').replace(/^\+/, '');
  let local = digits;
  if (local.startsWith('233') && local.length === 12) {
    local = `0${local.slice(3)}`;
  }

  if (!/^0\d{9}$/.test(local)) {
    throw httpError(
      400,
      'INVALID_GHANA_MOMO_NUMBER',
      'Enter a valid 10-digit Ghanaian mobile money number (e.g. 055XXXXXXX or +23355XXXXXXX).'
    );
  }

  const prefix = local.slice(0, 3);
  const method = String(paymentMethod || '').toUpperCase();
  const allowedPrefixes = GHANA_NETWORK_PREFIXES[method];
  if (allowedPrefixes && !allowedPrefixes.includes(prefix)) {
    throw httpError(
      400,
      'INVALID_GHANA_MOMO_NUMBER',
      `Number prefix ${prefix} does not belong to ${method}. Expected prefixes: ${allowedPrefixes.join(', ')}.`
    );
  }

  return {
    local,
    e164: `+233${local.slice(1)}`,
    masked: `${local.slice(0, 3)}****${local.slice(-3)}`,
    network: method
  };
}

function getProviderReadinessMatrix() {
  const p = config.integrations.payments;
  return {
    companyAgentMomo: GBS_COMPANY_AGENT_MOMO,
    providers: [
      {
        providerCode: 'PAYSTACK',
        displayName: 'Paystack (MTN MoMo, Telecel, AT Money, Visa, Mastercard, Bank)',
        configured: Boolean(p.paystackConfigured),
        status: p.paystackConfigured ? 'CONFIGURED' : 'UNCONFIGURED',
        supportsHostedCheckout: true,
        supportsPhonePrompt: true,
        supportsUssdFallback: true,
        supportsManualReference: false
      },
      {
        providerCode: 'HUBTEL',
        displayName: 'Hubtel Ghana Checkout & MoMo',
        configured: Boolean(p.hubtelConfigured),
        status: p.hubtelConfigured ? 'CONFIGURED' : 'UNCONFIGURED',
        supportsHostedCheckout: true,
        supportsPhonePrompt: true,
        supportsUssdFallback: true,
        supportsManualReference: false
      },
      {
        providerCode: 'MTN_MOMO',
        displayName: 'MTN Mobile Money Direct / Agent 0554594193',
        configured: Boolean(p.mtnMomoConfigured || p.paystackConfigured || p.hubtelConfigured),
        status: (p.mtnMomoConfigured || p.paystackConfigured || p.hubtelConfigured) ? 'CONFIGURED' : 'AGENT_REFERENCE_ONLY',
        supportsHostedCheckout: Boolean(p.paystackConfigured || p.hubtelConfigured),
        supportsPhonePrompt: Boolean(p.mtnMomoConfigured || p.paystackConfigured || p.hubtelConfigured),
        supportsUssdFallback: Boolean(p.paystackConfigured || p.hubtelConfigured),
        supportsManualReference: true
      },
      {
        providerCode: 'TELECEL_CASH',
        displayName: 'Telecel Cash Mobile Money',
        configured: Boolean(p.paystackConfigured || p.hubtelConfigured),
        status: (p.paystackConfigured || p.hubtelConfigured) ? 'CONFIGURED' : 'AGENT_REFERENCE_ONLY',
        supportsHostedCheckout: Boolean(p.paystackConfigured || p.hubtelConfigured),
        supportsPhonePrompt: Boolean(p.paystackConfigured || p.hubtelConfigured),
        supportsUssdFallback: Boolean(p.paystackConfigured || p.hubtelConfigured),
        supportsManualReference: true
      },
      {
        providerCode: 'AT_MONEY',
        displayName: 'AT Money (AirtelTigo)',
        configured: Boolean(p.paystackConfigured || p.hubtelConfigured),
        status: (p.paystackConfigured || p.hubtelConfigured) ? 'CONFIGURED' : 'AGENT_REFERENCE_ONLY',
        supportsHostedCheckout: Boolean(p.paystackConfigured || p.hubtelConfigured),
        supportsPhonePrompt: Boolean(p.paystackConfigured || p.hubtelConfigured),
        supportsUssdFallback: Boolean(p.paystackConfigured || p.hubtelConfigured),
        supportsManualReference: true
      },
      {
        providerCode: 'VISA',
        displayName: 'Visa (Tokenized Gateway Checkout)',
        configured: Boolean(p.paystackConfigured || p.hubtelConfigured || p.stripeConfigured),
        status: (p.paystackConfigured || p.hubtelConfigured || p.stripeConfigured) ? 'CONFIGURED' : 'UNCONFIGURED',
        supportsHostedCheckout: true,
        supportsPhonePrompt: false,
        supportsUssdFallback: false,
        supportsManualReference: false
      },
      {
        providerCode: 'MASTERCARD',
        displayName: 'Mastercard (Tokenized Gateway Checkout)',
        configured: Boolean(p.paystackConfigured || p.hubtelConfigured || p.stripeConfigured),
        status: (p.paystackConfigured || p.hubtelConfigured || p.stripeConfigured) ? 'CONFIGURED' : 'UNCONFIGURED',
        supportsHostedCheckout: true,
        supportsPhonePrompt: false,
        supportsUssdFallback: false,
        supportsManualReference: false
      },
      {
        providerCode: 'BANK_TRANSFER',
        displayName: 'Bank Transfer (Reference & Verification)',
        configured: true,
        status: 'VERIFICATION_WORKFLOW_READY',
        supportsHostedCheckout: Boolean(p.paystackConfigured),
        supportsPhonePrompt: false,
        supportsUssdFallback: false,
        supportsManualReference: true
      },
      {
        providerCode: 'BANK_DEPOSIT',
        displayName: 'Bank Branch Deposit Slip Verification',
        configured: true,
        status: 'VERIFICATION_WORKFLOW_READY',
        supportsHostedCheckout: false,
        supportsPhonePrompt: false,
        supportsUssdFallback: false,
        supportsManualReference: true
      }
    ]
  };
}

function mapPaystackChannelCode(paymentMethod) {
  switch (String(paymentMethod || '').toUpperCase()) {
    case 'MTN_MOMO':
    case 'TELECEL_CASH':
    case 'AT_MONEY':
      return ['mobile_money'];
    case 'VISA':
    case 'MASTERCARD':
      return ['card'];
    case 'BANK_TRANSFER':
      return ['bank', 'bank_transfer'];
    default:
      return ['card', 'mobile_money', 'bank'];
  }
}

/**
 * Resolves honest device/app fallback alternatives without claiming native app detection
 * or inventing unverified deep-link URIs.
 */
function resolveAuthorizationFallback({ providerCode, paymentMethod, gatewayConfigured, appUnavailable = false }) {
  const method = String(paymentMethod || '').toUpperCase();
  const isMomo = ['MTN_MOMO', 'TELECEL_CASH', 'AT_MONEY'].includes(method);
  const isBank = ['BANK_TRANSFER', 'BANK_DEPOSIT'].includes(method);

  if (isBank) {
    return {
      authorizationMode: 'REFERENCE_SUBMISSION',
      fallbackOptions: ['REFERENCE_SUBMISSION', 'SWITCH_PAYMENT_METHOD'],
      instruction: 'Complete the bank deposit/transfer using the generated reference and submit your bank receipt reference for verification.'
    };
  }

  if (isMomo && !gatewayConfigured) {
    return {
      authorizationMode: 'AGENT_MOMO_REFERENCE',
      fallbackOptions: ['AGENT_MOMO_REFERENCE', 'SWITCH_PAYMENT_METHOD'],
      instruction:
        `Live automated gateway keys for ${providerCode} are not configured yet. Do NOT treat this as paid automatically — if paying GBS directly, transfer to ${GBS_COMPANY_AGENT_MOMO.accountName} (${GBS_COMPANY_AGENT_MOMO.number}) and submit your transaction reference for verification.`
    };
  }

  if (isMomo && appUnavailable) {
    return {
      authorizationMode: 'PHONE_PROMPT_OR_HOSTED_CHECKOUT',
      fallbackOptions: ['PHONE_PROMPT', 'HOSTED_CHECKOUT', 'SWITCH_PAYMENT_METHOD'],
      instruction:
        'Wait for the official network authorization prompt on your phone, or open the hosted browser checkout page. You can cancel and switch methods safely while preserving this payment reference.'
    };
  }

  return {
    authorizationMode: gatewayConfigured ? 'HOSTED_CHECKOUT' : 'AWAITING_GATEWAY_CREDENTIALS',
    fallbackOptions: gatewayConfigured ? ['HOSTED_CHECKOUT', 'SWITCH_PAYMENT_METHOD'] : ['SWITCH_PAYMENT_METHOD'],
    instruction: gatewayConfigured
      ? 'Continue on the official hosted provider checkout window; GBS will confirm settlement only after server-to-server verification.'
      : `Gateway ${providerCode} awaits server API credentials before live collection can proceed.`
  };
}

/**
 * Initiates a provider request against Paystack or Hubtel when real credentials exist,
 * OR returns a truthful unconfigured / bank-reference instruction without ever faking payment success.
 */
async function initiateWithProviderAdapter({
  paymentReference,
  providerCode,
  paymentMethod,
  amount,
  currency = 'GHS',
  payerEmail,
  momoPhoneLocal = null,
  callbackUrl = null,
  metadata = {},
  appUnavailable = false
}) {
  const provider = String(providerCode || '').toUpperCase();
  const method = String(paymentMethod || '').toUpperCase();
  const p = config.integrations.payments;

  // Bank deposit/transfer -> deterministic unique reference, status UNDER_REVIEW after user submits proof, initially REQUIRES_CUSTOMER_ACTION
  if (['BANK_TRANSFER', 'BANK_DEPOSIT'].includes(method) || ['BANK_TRANSFER', 'BANK_DEPOSIT'].includes(provider)) {
    return {
      code: 'PAYMENT_REQUIRES_CUSTOMER_ACTION',
      transactionStatus: 'REQUIRES_CUSTOMER_ACTION',
      gatewayConfigured: true,
      authorizationMode: 'REFERENCE_SUBMISSION',
      authorizationInstruction: `Deposit/transfer ${currency} ${Number(amount).toFixed(2)} using reference ${paymentReference}, then submit your bank transaction reference for official verification.`,
      checkoutUrl: null,
      providerTxRef: null,
      fallback: resolveAuthorizationFallback({ providerCode: provider, paymentMethod: method, gatewayConfigured: true, appUnavailable })
    };
  }

  // Paystack official server initialization when PAYSTACK_SECRET_KEY is configured
  const usePaystack = (provider === 'PAYSTACK' || ['MTN_MOMO', 'TELECEL_CASH', 'AT_MONEY', 'VISA', 'MASTERCARD'].includes(provider)) && p.paystackConfigured;
  if (usePaystack) {
    const minorUnitAmount = Math.round(Number(amount) * 100);
    const resp = await fetch('https://api.paystack.co/transaction/initialize', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${p.paystackSecretKey}`,
        'Content-Type': 'application/json'
      },
      body: JSON.stringify({
        email: payerEmail || 'billing@gbs-uimdes.local',
        amount: minorUnitAmount,
        currency: String(currency || 'GHS').toUpperCase(),
        reference: paymentReference,
        channels: mapPaystackChannelCode(method),
        callback_url: callbackUrl || p.paystackCallbackUrl || undefined,
        metadata: {
          ...metadata,
          paymentReference,
          paymentMethod: method,
          momoPhoneMasked: momoPhoneLocal ? `${momoPhoneLocal.slice(0, 3)}****${momoPhoneLocal.slice(-3)}` : null
        }
      })
    });
    const json = await resp.json().catch(() => ({}));
    if (!resp.ok || !json.status || !json.data?.authorization_url) {
      throw httpError(502, 'PAYSTACK_INITIALIZE_FAILED', json.message || `Paystack checkout failed (HTTP ${resp.status}).`);
    }
    return {
      code: 'PAYMENT_REQUIRES_CUSTOMER_ACTION',
      transactionStatus: 'REQUIRES_CUSTOMER_ACTION',
      gatewayConfigured: true,
      authorizationMode: 'HOSTED_CHECKOUT',
      authorizationInstruction: 'Complete payment securely via the official Paystack checkout page or mobile prompt.',
      checkoutUrl: json.data.authorization_url,
      providerTxRef: json.data.reference || paymentReference,
      gatewayResponse: json.data,
      fallback: resolveAuthorizationFallback({ providerCode: provider, paymentMethod: method, gatewayConfigured: true, appUnavailable })
    };
  }

  // Hubtel official server checkout initiation when HUBTEL credentials are configured
  if (provider === 'HUBTEL' && p.hubtelConfigured) {
    const basicAuth = Buffer.from(`${p.hubtelClientId}:${p.hubtelClientSecret}`).toString('base64');
    const resp = await fetch('https://payproxyapi.hubtel.com/items/initiate', {
      method: 'POST',
      headers: {
        Authorization: `Basic ${basicAuth}`,
        'Content-Type': 'application/json'
      },
      body: JSON.stringify({
        totalAmount: Number(Number(amount).toFixed(2)),
        description: metadata.description || 'GBS Service Payment',
        callbackUrl: callbackUrl || p.paystackCallbackUrl || 'https://gbs-motor-vehicle-system.onrender.com/api/v1/payments/webhooks/hubtel',
        returnUrl: callbackUrl || 'https://gbs-motor-vehicle-system.onrender.com/dashboard/subscription',
        cancellationUrl: callbackUrl || 'https://gbs-motor-vehicle-system.onrender.com/dashboard/subscription',
        merchantAccountNumber: p.hubtelMerchantAccount,
        clientReference: paymentReference
      })
    });
    const json = await resp.json().catch(() => ({}));
    if (!resp.ok || !json.data?.checkoutUrl) {
      throw httpError(502, 'BAD_GATEWAY', json.message || `Hubtel initiation failed (HTTP ${resp.status}).`);
    }
    return {
      code: 'PAYMENT_REQUIRES_CUSTOMER_ACTION',
      transactionStatus: 'REQUIRES_CUSTOMER_ACTION',
      gatewayConfigured: true,
      authorizationMode: 'HOSTED_CHECKOUT',
      authorizationInstruction: 'Complete Mobile Money or Card payment via Hubtel Checkout.',
      checkoutUrl: json.data.checkoutUrl,
      providerTxRef: json.data.checkoutId || paymentReference,
      gatewayResponse: json.data,
      fallback: resolveAuthorizationFallback({ providerCode: 'HUBTEL', paymentMethod: method, gatewayConfigured: true, appUnavailable })
    };
  }

  // No live gateway secret configured -> truthful fallback (never falsely marks payment PAID/SUCCESSFUL!)
  const fb = resolveAuthorizationFallback({
    providerCode: provider,
    paymentMethod: method,
    gatewayConfigured: false,
    appUnavailable
  });
  return {
    code: 'PAYMENT_REQUIRES_CUSTOMER_ACTION',
    transactionStatus: 'REQUIRES_CUSTOMER_ACTION',
    gatewayConfigured: false,
    authorizationMode: fb.authorizationMode,
    authorizationInstruction: fb.instruction,
    checkoutUrl: null,
    providerTxRef: null,
    fallback: fb
  };
}

function generatePaymentReference(prefix = 'GBS-PAY') {
  const stamp = new Date().toISOString().slice(0, 10).replace(/-/g, '');
  return `${prefix}-${stamp}-${crypto.randomBytes(4).toString('hex').toUpperCase()}`;
}

module.exports = {
  GBS_COMPANY_AGENT_MOMO,
  PAYMENT_STATES_11,
  PAYMENT_STATE_MESSAGES,
  GHANA_NETWORK_PREFIXES,
  assertNoForbiddenSecretFields,
  validateAndNormalizeGhanaMomoNumber,
  getProviderReadinessMatrix,
  resolveAuthorizationFallback,
  initiateWithProviderAdapter,
  generatePaymentReference
};
