'use strict';

/**
 * GBS Integration SDK — Zero-Trust Cryptographic Envelope Signer & Verifier
 * Used by BOTH Layer A (GBS Central Control Plane) and Layer B (Independent Operational GBS Products)
 * to independently sign and verify cross-system commands, handshakes, and health events.
 */

const crypto = require('crypto');

function canonicalizeEnvelope(envelope) {
  const ordered = {
    commandId: envelope.commandId || '',
    developerId: envelope.developerId || '',
    systemId: envelope.systemId || '',
    tenantId: envelope.tenantId || null,
    operation: envelope.operation || '',
    permissionScope: envelope.permissionScope || '',
    issuedAt: envelope.issuedAt || '',
    expiresAt: envelope.expiresAt || '',
    nonce: envelope.nonce || '',
    idempotencyKey: envelope.idempotencyKey || '',
    approvalReference: envelope.approvalReference || null,
    payload: envelope.payload || {}
  };
  return JSON.stringify(ordered);
}

function signCommandEnvelope(envelope, signingSecret) {
  if (!signingSecret || String(signingSecret).length < 16) {
    throw new Error('Valid per-system signing secret is required to sign GBS command envelopes.');
  }
  const canonical = canonicalizeEnvelope(envelope);
  return crypto.createHmac('sha256', String(signingSecret)).update(canonical).digest('hex');
}

function verifyCommandEnvelope({ envelope, signature, signingSecret, expectedSystemId, nowMs = Date.now() }) {
  if (!envelope || !signature) {
    return { valid: false, code: 'UNSIGNED_COMMAND_REJECTED', reason: 'Command envelope or digital signature is missing.' };
  }
  if (!signingSecret) {
    return { valid: false, code: 'SYSTEM_CREDENTIAL_MISSING', reason: 'No active signing credential found for target system.' };
  }
  if (expectedSystemId && envelope.systemId !== expectedSystemId) {
    return { valid: false, code: 'SYSTEM_ID_MISMATCH', reason: `Envelope systemId (${envelope.systemId}) does not match receiving system (${expectedSystemId}).` };
  }
  if (!envelope.nonce || !envelope.idempotencyKey || !envelope.commandId) {
    return { valid: false, code: 'MALFORMED_ENVELOPE', reason: 'Command envelope missing required commandId, nonce, or idempotencyKey.' };
  }
  const expMs = Date.parse(envelope.expiresAt);
  if (!expMs || expMs <= nowMs) {
    return { valid: false, code: 'COMMAND_EXPIRED', reason: 'Signed command envelope has expired.' };
  }

  const expectedSig = signCommandEnvelope(envelope, signingSecret);
  const sigBuf = Buffer.from(String(signature), 'hex');
  const expBuf = Buffer.from(expectedSig, 'hex');
  if (sigBuf.length !== expBuf.length || !crypto.timingSafeEqual(sigBuf, expBuf)) {
    return { valid: false, code: 'INVALID_COMMAND_SIGNATURE', reason: 'Cryptographic signature verification failed — command may be forged or modified.' };
  }

  return { valid: true, code: 'VERIFIED', canonicalPayloadHash: crypto.createHash('sha256').update(canonicalizeEnvelope(envelope)).digest('hex') };
}

module.exports = {
  SDK_VERSION: '1.0.0',
  SIGNATURE_ALGORITHM: 'HMAC-SHA256',
  canonicalizeEnvelope,
  signCommandEnvelope,
  verifyCommandEnvelope
};
