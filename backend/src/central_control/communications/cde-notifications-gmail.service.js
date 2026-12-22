'use strict';

const crypto = require('crypto');
const { query } = require('../../config/database');
const { encryptText } = require('../../security/crypto.service');
const devRepo = require('../../developer/developer.repository');
const registryService = require('../registry/cde-registry.service');

const ALLOWED_MIN_GMAIL_SCOPES = new Set([
  'https://www.googleapis.com/auth/gmail.send',
  'openid',
  'email'
]);

const FORBIDDEN_PASSWORD_KEYS = new Set([
  'password', 'gmailpassword', 'apppassword', 'mailpassword', 'googlepassword'
]);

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

function isGoogleOAuthRuntimeConfigured() {
  return Boolean(
    String(process.env.GOOGLE_OAUTH_CLIENT_ID || '').trim() &&
    String(process.env.GOOGLE_OAUTH_CLIENT_SECRET || '').trim() &&
    String(process.env.GOOGLE_OAUTH_REDIRECT_URI || '').trim()
  );
}

async function getGmailOAuthStatus(actor) {
  const runtimeConfigured = isGoogleOAuthRuntimeConfigured();
  const connRes = await query(
    `SELECT id, google_email, scopes, status, revoked_at, created_at, updated_at
     FROM cde_google_oauth_connections
     WHERE identity_id = $1 AND purpose = 'GMAIL_ALERTS'
     LIMIT 1`,
    [actor.id]
  );

  const conn = connRes.rows[0] || null;
  return {
    provider: 'GOOGLE_GMAIL_OAUTH_2_0',
    runtimeOAuthClientConfigured: runtimeConfigured,
    status: conn?.status === 'ACTIVE'
      ? (runtimeConfigured ? 'CONNECTED_ACTIVE' : 'TOKEN_STORED_AWAITING_OAUTH_CLIENT_KEYS')
      : (runtimeConfigured ? 'READY_TO_CONNECT' : 'UNCONFIGURED'),
    allowedMinimumScopes: Array.from(ALLOWED_MIN_GMAIL_SCOPES),
    gmailPasswordNeverStored: true,
    tokensEncryptedAtRest: true,
    tenantSharedGmailLoginForbidden: true,
    revocableByDeveloper: true,
    connection: conn
  };
}

/**
 * Connects the Developer's authorized Gmail account via OAuth 2.0 tokens ONLY.
 * Strictly forbids Gmail password storage, excessive scopes, and shared tenant login.
 */
async function connectAuthorizedGmailOAuth(actor, payload, { ipAddress = null } = {}) {
  for (const key of Object.keys(payload || {})) {
    if (FORBIDDEN_PASSWORD_KEYS.has(String(key).toLowerCase())) {
      throw httpError(
        400,
        'GMAIL_PASSWORD_STORAGE_FORBIDDEN',
        'Security policy violation: never submit or store Gmail passwords. Use authorized Gmail OAuth 2.0 tokens only.'
      );
    }
  }

  if (payload.allowTenantSharedLogin === true) {
    throw httpError(
      403,
      'SHARED_TENANT_GMAIL_LOGIN_FORBIDDEN',
      'Tenant users must retain independent accounts and may NEVER authenticate using the developer Gmail identity.'
    );
  }

  const scopes = Array.isArray(payload.scopes) && payload.scopes.length > 0
    ? payload.scopes.map((s) => String(s).trim())
    : ['https://www.googleapis.com/auth/gmail.send', 'openid', 'email'];

  const excessive = scopes.filter((s) => !ALLOWED_MIN_GMAIL_SCOPES.has(s));
  if (excessive.length > 0) {
    throw httpError(
      400,
      'EXCESSIVE_GMAIL_SCOPES_FORBIDDEN',
      `Minimum necessary Gmail OAuth scopes enforced. Rejected excessive scopes: ${excessive.join(', ')}`
    );
  }

  const encryptedRefreshToken = encryptText(String(payload.oauthRefreshToken).trim());
  const email = String(payload.googleEmail || actor.email).trim().toLowerCase();

  const ins = await query(
    `INSERT INTO cde_google_oauth_connections
      (identity_id, purpose, google_email, scopes, refresh_token_encrypted, status, revoked_at)
     VALUES ($1,'GMAIL_ALERTS',$2,$3,$4,'ACTIVE',NULL)
     ON CONFLICT (identity_id, purpose) DO UPDATE SET
       google_email = EXCLUDED.google_email,
       scopes = EXCLUDED.scopes,
       refresh_token_encrypted = EXCLUDED.refresh_token_encrypted,
       status = 'ACTIVE',
       revoked_at = NULL,
       updated_at = NOW()
     RETURNING id, identity_id, purpose, google_email, scopes, status, created_at, updated_at`,
    [actor.id, email, JSON.stringify(scopes), encryptedRefreshToken]
  );

  await devRepo.recordDeveloperLog({
    channel: 'SECURITY',
    action: 'CDE_GMAIL_OAUTH_CONNECTED',
    ipAddress,
    severity: 'HIGH',
    metadata: { actorId: actor.id, googleEmail: email, scopes, tokenEncryptedAtRest: true }
  });

  return {
    connection: ins.rows[0],
    tokensEncryptedAtRest: true,
    gmailPasswordNeverStored: true,
    tenantSharedGmailLoginForbidden: true
  };
}

async function revokeGmailOAuth(actor, { ipAddress = null } = {}) {
  const upd = await query(
    `UPDATE cde_google_oauth_connections
     SET status = 'REVOKED', refresh_token_encrypted = NULL, revoked_at = NOW(), updated_at = NOW()
     WHERE identity_id = $1 AND purpose = 'GMAIL_ALERTS'
     RETURNING id, google_email, status, revoked_at`,
    [actor.id]
  );
  if (upd.rowCount === 0) {
    throw httpError(404, 'GMAIL_OAUTH_NOT_CONNECTED', 'No Gmail OAuth connection found to revoke.');
  }

  await devRepo.recordDeveloperLog({
    channel: 'SECURITY',
    action: 'CDE_GMAIL_OAUTH_REVOKED',
    ipAddress,
    severity: 'HIGH',
    metadata: { actorId: actor.id, googleEmail: upd.rows[0].google_email }
  });

  return { revoked: true, connection: upd.rows[0] };
}

async function dispatchCentralNotification(actor, payload, { ipAddress = null } = {}) {
  const sys = payload.systemId ? await registryService.findSystemByCodeOrId(payload.systemId) : null;
  const channel = String(payload.deliveryChannel || 'IN_APP_PORTAL').toUpperCase();
  const gmailStatus = await getGmailOAuthStatus(actor);

  let deliveryStatus = 'DELIVERED_IN_APP';
  if (channel === 'GMAIL_OAUTH_RELAY' || channel === 'BOTH') {
    if (gmailStatus.connection?.status === 'ACTIVE' && gmailStatus.runtimeOAuthClientConfigured) {
      deliveryStatus = 'QUEUED_FOR_GMAIL_OAUTH_DISPATCH';
    } else if (gmailStatus.connection?.status === 'ACTIVE') {
      deliveryStatus = 'DELIVERED_IN_APP_GMAIL_CLIENT_UNCONFIGURED';
    } else {
      deliveryStatus = 'DELIVERED_IN_APP_GMAIL_NOT_CONNECTED';
    }
  }

  const notifUid = generateUid('NTF');
  const ins = await query(
    `INSERT INTO cde_central_notifications
      (notification_uid, category, severity, registered_system_id, global_tenant_id,
       recipient_email, subject, message_body, delivery_channel, delivery_status, sent_by, metadata_json)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12)
     RETURNING *`,
    [
      notifUid,
      String(payload.category).toUpperCase(),
      String(payload.severity || 'INFO').toUpperCase(),
      sys?.id || null,
      payload.tenantId || null,
      payload.recipientEmail.trim().toLowerCase(),
      payload.subject.trim(),
      payload.messageBody.trim(),
      channel,
      deliveryStatus,
      actor.id,
      JSON.stringify(payload.metadata || {})
    ]
  );

  await devRepo.recordDeveloperLog({
    channel: 'AUDIT',
    action: 'CDE_CENTRAL_NOTIFICATION_RECORDED',
    ipAddress,
    severity: 'INFO',
    metadata: { notificationUid: notifUid, category: ins.rows[0].category, deliveryChannel: channel, deliveryStatus }
  });

  return { notification: ins.rows[0], gmailOAuthStatus: gmailStatus.status };
}

async function listNotifications({ category = null, severity = null, tenantId = null } = {}) {
  const conds = [];
  const params = [];
  if (category) {
    params.push(String(category).toUpperCase());
    conds.push(`n.category = $${params.length}`);
  }
  if (severity) {
    params.push(String(severity).toUpperCase());
    conds.push(`n.severity = $${params.length}`);
  }
  if (tenantId) {
    params.push(tenantId);
    conds.push(`n.global_tenant_id = $${params.length}`);
  }
  const where = conds.length > 0 ? `WHERE ${conds.join(' AND ')}` : '';
  const res = await query(
    `SELECT n.*, s.system_id, t.tenant_code, t.organization_name
     FROM cde_central_notifications n
     LEFT JOIN cde_registered_systems s ON s.id = n.registered_system_id
     LEFT JOIN cde_global_tenants t ON t.id = n.global_tenant_id
     ${where}
     ORDER BY n.created_at DESC
     LIMIT 200`,
    params
  );
  return res.rows;
}

module.exports = {
  ALLOWED_MIN_GMAIL_SCOPES,
  getGmailOAuthStatus,
  connectAuthorizedGmailOAuth,
  revokeGmailOAuth,
  dispatchCentralNotification,
  listNotifications
};
