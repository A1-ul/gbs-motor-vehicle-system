'use strict';

const { config } = require('../backend/src/config/env');
const { query, closePool } = require('../backend/src/config/database');
const { hashPassword } = require('../backend/src/security/password.service');
const { encryptText } = require('../backend/src/security/crypto.service');
const { generateTotpSecret } = require('../backend/src/security/mfa.service');

async function ensurePermanentDeveloperAccount(options = {}) {
  const email = (options.email || config.developer.email).toLowerCase().trim();
  const initialPassword = options.password || config.developer.initialPassword;

  const existing = await query(
    'SELECT id, email, full_name, mfa_enabled, account_status, created_at FROM developer_accounts WHERE LOWER(email) = LOWER($1)',
    [email]
  );

  if (existing.rows.length > 0) {
    return {
      created: false,
      developer: existing.rows[0]
    };
  }

  if (!initialPassword || initialPassword.length < 10) {
    throw new Error('DEVELOPER_INITIAL_PASSWORD must be configured with at least 10 characters to bootstrap permanent developer account.');
  }

  const passwordHash = await hashPassword(initialPassword);
  const totp = generateTotpSecret(email);
  const totpEncrypted = encryptText(totp.secret);

  const inserted = await query(
    `INSERT INTO developer_accounts
      (email, full_name, password_hash, totp_secret_encrypted, mfa_enabled, is_permanent, account_status)
     VALUES ($1, $2, $3, $4, TRUE, TRUE, 'ACTIVE')
     RETURNING id, email, full_name, mfa_enabled, account_status, created_at`,
    [email, 'GBS Chief Platform Developer', passwordHash, totpEncrypted]
  );

  const dev = inserted.rows[0];

  await query(
    `INSERT INTO developer_audit_logs (developer_id, log_channel, action, severity, metadata)
     VALUES ($1, 'SECURITY', 'PERMANENT_DEVELOPER_ACCOUNT_INITIALIZED', 'INFO', $2)`,
    [dev.id, JSON.stringify({ email: dev.email, mfaEnabled: true })]
  );

  return {
    created: true,
    developer: dev,
    // Returned ONLY during local CLI bootstrap or isolated test initialization; NEVER exposed over any HTTP API
    bootstrapTotpSecret: options.returnSecretForBootstrap ? totp.secret : undefined
  };
}

if (require.main === module) {
  ensurePermanentDeveloperAccount()
    .then(async (res) => {
      console.log(
        res.created
          ? `[DEV INIT] Permanent Developer Account initialized cleanly for ${res.developer.email} (MFA encrypted at rest).`
          : `[DEV INIT] Permanent Developer Account already active for ${res.developer.email}.`
      );
      await closePool();
    })
    .catch(async (err) => {
      console.error('[DEV INIT] Failed:', err.message);
      await closePool();
      process.exit(1);
    });
}

module.exports = {
  ensurePermanentDeveloperAccount
};
