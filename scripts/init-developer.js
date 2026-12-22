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
    // Keep permanent developer password synchronized with runtime DEVELOPER_INITIAL_PASSWORD outside tests
    if (!options.email && !config.isTest && initialPassword && initialPassword.length >= 10) {
      const syncedHash = await hashPassword(initialPassword);
      await query(
        'UPDATE developer_accounts SET password_hash = $2, updated_at = NOW() WHERE id = $1',
        [existing.rows[0].id, syncedHash]
      );
    }
    return {
      created: false,
      developer: existing.rows[0]
    };
  }

  // Safely migrate legacy default permanent developer email (developer@gbs-uimdes.internal -> configured official email)
  if (!options.email && email !== 'developer@gbs-uimdes.internal') {
    const legacyRes = await query(
      "SELECT id, email FROM developer_accounts WHERE LOWER(email) = 'developer@gbs-uimdes.internal' AND is_permanent = TRUE LIMIT 1"
    );
    if (legacyRes.rows.length > 0) {
      const migrated = await query(
        `UPDATE developer_accounts
         SET email = $2, updated_at = NOW()
         WHERE id = $1
         RETURNING id, email, full_name, mfa_enabled, account_status, created_at`,
        [legacyRes.rows[0].id, email]
      );
      await query(
        `INSERT INTO developer_audit_logs (developer_id, log_channel, action, severity, metadata)
         VALUES ($1, 'SECURITY', 'PERMANENT_DEVELOPER_EMAIL_MIGRATED', 'INFO', $2)`,
        [migrated.rows[0].id, JSON.stringify({ fromEmail: legacyRes.rows[0].email, toEmail: email })]
      );
      return {
        created: false,
        migrated: true,
        developer: migrated.rows[0]
      };
    }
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
