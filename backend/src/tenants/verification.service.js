'use strict';

const crypto = require('crypto');
const { query } = require('../config/database');
const { config } = require('../config/env');
const { sendEmail } = require('../notifications/email.adapter');
const { sendSms } = require('../notifications/sms.adapter');
const { recordAuditLog } = require('../audit/audit.service');

function httpError(statusCode, code, message) {
  const err = new Error(message);
  err.statusCode = statusCode;
  err.code = code;
  return err;
}

function hashOtpCode(tenantId, channel, code) {
  return crypto
    .createHmac('sha256', config.security.encryptionKey || 'gbs-otp-fallback-key')
    .update(`${tenantId}:${channel}:${String(code).trim()}`)
    .digest('hex');
}

function maskContact(channel, value) {
  const str = String(value || '');
  if (channel === 'EMAIL') {
    const [local, domain] = str.split('@');
    if (!domain) return '***';
    return `${local.slice(0, 2)}***@${domain}`;
  }
  if (str.length <= 4) return '****';
  return `${str.slice(0, 4)}****${str.slice(-2)}`;
}

async function resolveTenantAndInstitution(tenantCode) {
  const res = await query(
    `SELECT t.id AS tenant_id, t.tenant_code, t.name AS tenant_name, t.status,
            t.email_verified, t.phone_verified,
            i.id AS institution_id, i.official_email, i.official_phone
     FROM tenants t
     JOIN institutions i ON i.tenant_id = t.id
     WHERE UPPER(t.tenant_code) = UPPER($1)
     LIMIT 1`,
    [String(tenantCode || '').trim()]
  );
  if (res.rows.length === 0) {
    throw httpError(404, 'TENANT_NOT_FOUND', 'Organization code not found.');
  }
  return res.rows[0];
}

async function requestOnboardingVerification({ tenantCode, channel }) {
  const normalizedChannel = String(channel || '').toUpperCase();
  if (!['EMAIL', 'PHONE'].includes(normalizedChannel)) {
    throw httpError(400, 'INVALID_CHANNEL', 'Verification channel must be EMAIL or PHONE.');
  }

  const org = await resolveTenantAndInstitution(tenantCode);
  const targetContact = normalizedChannel === 'EMAIL' ? org.official_email : org.official_phone;
  if (!targetContact) {
    throw httpError(400, 'CONTACT_MISSING', `No official ${normalizedChannel.toLowerCase()} is registered for this organization.`);
  }

  const otpCode = String(crypto.randomInt(100000, 999999));
  const codeHash = hashOtpCode(org.tenant_id, normalizedChannel, otpCode);
  const expiresAt = new Date(Date.now() + 15 * 60 * 1000);

  let dispatchResult;
  if (normalizedChannel === 'EMAIL') {
    dispatchResult = await sendEmail({
      to: targetContact,
      subject: `[GBS UIMDES] Organization Email Verification Code (${org.tenant_code})`,
      text: `Your GBS UIMDES organization verification code for ${org.tenant_name} (${org.tenant_code}) is: ${otpCode}. It expires in 15 minutes.`
    });
  } else {
    dispatchResult = await sendSms({
      to: targetContact,
      body: `GBS UIMDES verification code for ${org.tenant_code}: ${otpCode}. Valid for 15 minutes.`
    });
  }

  const ins = await query(
    `INSERT INTO contact_verification_tokens
      (tenant_id, channel, target_contact, code_hash, delivery_status, provider_response, expires_at)
     VALUES ($1,$2,$3,$4,$5,$6,$7)
     RETURNING id, channel, delivery_status, provider_response, expires_at, created_at`,
    [
      org.tenant_id,
      normalizedChannel,
      targetContact,
      codeHash,
      dispatchResult.status,
      dispatchResult.providerResponse,
      expiresAt.toISOString()
    ]
  );

  await recordAuditLog({
    tenantId: org.tenant_id,
    actorType: 'SYSTEM',
    action: 'ONBOARDING_CONTACT_VERIFICATION_REQUESTED',
    entityType: 'contact_verification_tokens',
    entityId: ins.rows[0].id,
    afterState: {
      channel: normalizedChannel,
      deliveryStatus: dispatchResult.status,
      provider: dispatchResult.provider
    }
  });

  const out = {
    tenantCode: org.tenant_code,
    channel: normalizedChannel,
    maskedContact: maskContact(normalizedChannel, targetContact),
    deliveryStatus: dispatchResult.status,
    provider: dispatchResult.provider || null,
    providerResponse: dispatchResult.providerResponse,
    expiresAt: ins.rows[0].expires_at,
    emailVerified: Boolean(org.email_verified),
    phoneVerified: Boolean(org.phone_verified)
  };

  // Expose OTP strictly in automated NODE_ENV=test runs — NEVER in development or production!
  if (config.isTest) {
    out.testOtpCode = otpCode;
  }

  return out;
}

async function confirmOnboardingVerification({ tenantCode, channel, code }) {
  const normalizedChannel = String(channel || '').toUpperCase();
  if (!['EMAIL', 'PHONE'].includes(normalizedChannel)) {
    throw httpError(400, 'INVALID_CHANNEL', 'Verification channel must be EMAIL or PHONE.');
  }

  const org = await resolveTenantAndInstitution(tenantCode);
  const tokRes = await query(
    `SELECT * FROM contact_verification_tokens
     WHERE tenant_id = $1 AND channel = $2 AND verified_at IS NULL
     ORDER BY created_at DESC
     LIMIT 1`,
    [org.tenant_id, normalizedChannel]
  );
  if (tokRes.rows.length === 0) {
    throw httpError(404, 'VERIFICATION_TOKEN_NOT_FOUND', 'No active verification code found. Request a new code first.');
  }

  const token = tokRes.rows[0];
  if (new Date(token.expires_at).getTime() < Date.now()) {
    throw httpError(400, 'VERIFICATION_CODE_EXPIRED', 'Verification code has expired. Request a fresh code.');
  }
  if (token.attempts >= token.max_attempts) {
    throw httpError(429, 'VERIFICATION_MAX_ATTEMPTS', 'Maximum verification attempts exceeded. Request a fresh code.');
  }

  const candidateHash = hashOtpCode(org.tenant_id, normalizedChannel, code);
  const matched =
    candidateHash.length === token.code_hash.length &&
    crypto.timingSafeEqual(Buffer.from(candidateHash, 'utf8'), Buffer.from(token.code_hash, 'utf8'));

  if (!matched) {
    await query('UPDATE contact_verification_tokens SET attempts = attempts + 1 WHERE id = $1', [token.id]);
    throw httpError(400, 'INVALID_VERIFICATION_CODE', 'Invalid verification code. Please check the 6-digit code and try again.');
  }

  await query('UPDATE contact_verification_tokens SET verified_at = NOW() WHERE id = $1', [token.id]);

  const col = normalizedChannel === 'EMAIL' ? 'email_verified' : 'phone_verified';
  const updTenant = await query(
    `UPDATE tenants SET ${col} = TRUE, updated_at = NOW() WHERE id = $1 RETURNING email_verified, phone_verified`,
    [org.tenant_id]
  );

  await recordAuditLog({
    tenantId: org.tenant_id,
    actorType: 'SYSTEM',
    action: 'ONBOARDING_CONTACT_VERIFIED',
    entityType: 'tenants',
    entityId: org.tenant_id,
    afterState: {
      channel: normalizedChannel,
      emailVerified: updTenant.rows[0].email_verified,
      phoneVerified: updTenant.rows[0].phone_verified
    }
  });

  return {
    verified: true,
    channel: normalizedChannel,
    tenantCode: org.tenant_code,
    emailVerified: Boolean(updTenant.rows[0].email_verified),
    phoneVerified: Boolean(updTenant.rows[0].phone_verified),
    message: `${normalizedChannel === 'EMAIL' ? 'Official organization email' : 'Official organization phone'} verified cleanly.`
  };
}

module.exports = {
  requestOnboardingVerification,
  confirmOnboardingVerification
};
