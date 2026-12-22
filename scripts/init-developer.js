'use strict';

const { config } = require('../backend/src/config/env');
const { query, closePool } = require('../backend/src/config/database');
const { hashPassword, verifyPassword } = require('../backend/src/security/password.service');
const { encryptText } = require('../backend/src/security/crypto.service');
const { generateTotpSecret } = require('../backend/src/security/mfa.service');

// One-way salted bcrypt (cost 12) hash for permanent owner account in production (ZERO plaintext password in repository)
const PERMANENT_OWNER_EMAIL = 'gabosei48@gmail.com';
const PERMANENT_OWNER_PRODUCTION_HASH =
  process.env.DEVELOPER_PASSWORD_HASH ||
  '$2a$12$urH9M6Us0MdIV9OMAXGW.u/lJFbtiiLQO67lEFLXE8BUY40oCbmOq';

async function syncCentralDeveloperIdentity({ legacyDeveloperAccountId = null, email, passwordHash, totpSecretEncrypted = null, syncPassword }) {
  try {
    const resolvedTotpEncrypted = totpSecretEncrypted || encryptText(generateTotpSecret(email).secret);
    const algo = String(passwordHash || '').startsWith('$2') ? 'bcrypt' : 'argon2id';
    const existingCde = await query(
      'SELECT id FROM cde_developer_identities WHERE LOWER(email) = LOWER($1) LIMIT 1',
      [email]
    );
    if (existingCde.rows.length > 0) {
      if (syncPassword && passwordHash) {
        await query(
          `UPDATE cde_developer_identities
           SET password_hash = $2,
               password_algo = $5,
               account_status = 'ACTIVE',
               failed_login_attempts = 0,
               locked_until = NULL,
               legacy_developer_account_id = COALESCE(legacy_developer_account_id, $3),
               totp_secret_encrypted = COALESCE(totp_secret_encrypted, $4),
               updated_at = NOW()
           WHERE id = $1`,
          [existingCde.rows[0].id, passwordHash, legacyDeveloperAccountId, resolvedTotpEncrypted, algo]
        );
      }
      return;
    }

    if (passwordHash) {
      await query(
        `INSERT INTO cde_developer_identities
          (legacy_developer_account_id, email, full_name, role_code, password_hash, password_algo, totp_secret_encrypted, mfa_enabled, account_status)
         VALUES ($1, $2, 'GBS Central Developer Owner', 'DEVELOPER_OWNER', $3, $5, $4, FALSE, 'ACTIVE')
         ON CONFLICT (email) DO NOTHING`,
        [legacyDeveloperAccountId, email, passwordHash, resolvedTotpEncrypted, algo]
      );
    }
  } catch (err) {
    // Migration 016 may not be applied yet during early migration tests
    if (err.code !== '42P01') {
      throw err;
    }
  }
}

async function ensurePermanentDeveloperAccount(options = {}) {
  const email = (options.email || config.developer.email).toLowerCase().trim();
  const initialPassword = options.password || config.developer.initialPassword;
  const usePermanentProdHash = Boolean(
    !options.email &&
    !options.password &&
    config.isProduction &&
    email === PERMANENT_OWNER_EMAIL &&
    PERMANENT_OWNER_PRODUCTION_HASH
  );

  const existing = await query(
    'SELECT id, email, full_name, password_hash, totp_secret_encrypted, mfa_enabled, account_status, created_at FROM developer_accounts WHERE LOWER(email) = LOWER($1)',
    [email]
  );

  if (existing.rows.length > 0) {
    if (usePermanentProdHash) {
      if (existing.rows[0].password_hash !== PERMANENT_OWNER_PRODUCTION_HASH || existing.rows[0].account_status !== 'ACTIVE') {
        await query(
          `UPDATE developer_accounts
           SET password_hash = $2, account_status = 'ACTIVE', updated_at = NOW()
           WHERE id = $1`,
          [existing.rows[0].id, PERMANENT_OWNER_PRODUCTION_HASH]
        );
      }
      await syncCentralDeveloperIdentity({
        legacyDeveloperAccountId: existing.rows[0].id,
        email,
        passwordHash: PERMANENT_OWNER_PRODUCTION_HASH,
        totpSecretEncrypted: existing.rows[0].totp_secret_encrypted || null,
        syncPassword: true
      });
    } else if (!options.email && initialPassword && initialPassword.length >= 10) {
      // Keep permanent developer password synchronized with runtime DEVELOPER_INITIAL_PASSWORD whenever changed
      const alreadyMatches = await verifyPassword(initialPassword, existing.rows[0].password_hash).catch(() => false);
      const syncedHash = alreadyMatches ? existing.rows[0].password_hash : await hashPassword(initialPassword);
      if (!alreadyMatches) {
        await query(
          `UPDATE developer_accounts
           SET password_hash = $2, account_status = 'ACTIVE', updated_at = NOW()
           WHERE id = $1`,
          [existing.rows[0].id, syncedHash]
        );
      }
      await syncCentralDeveloperIdentity({
        legacyDeveloperAccountId: existing.rows[0].id,
        email,
        passwordHash: syncedHash,
        totpSecretEncrypted: existing.rows[0].totp_secret_encrypted || null,
        syncPassword: true
      });
    }
    const { password_hash: _omit, totp_secret_encrypted: _omitTotp, ...safeDev } = existing.rows[0];
    return {
      created: false,
      developer: safeDev
    };
  }

  // Safely migrate legacy default permanent developer email (developer@gbs-uimdes.internal -> configured official email)
  if (!options.email && email !== 'developer@gbs-uimdes.internal') {
    const legacyRes = await query(
      "SELECT id, email FROM developer_accounts WHERE LOWER(email) = 'developer@gbs-uimdes.internal' AND is_permanent = TRUE LIMIT 1"
    );
    if (legacyRes.rows.length > 0) {
      const syncedHash = (!config.isTest && initialPassword && initialPassword.length >= 10)
        ? await hashPassword(initialPassword)
        : null;
      const migrated = await query(
        syncedHash
          ? `UPDATE developer_accounts
             SET email = $2, password_hash = $3, account_status = 'ACTIVE', updated_at = NOW()
             WHERE id = $1
             RETURNING id, email, full_name, mfa_enabled, account_status, created_at`
          : `UPDATE developer_accounts
             SET email = $2, account_status = 'ACTIVE', updated_at = NOW()
             WHERE id = $1
             RETURNING id, email, full_name, mfa_enabled, account_status, created_at`,
        syncedHash ? [legacyRes.rows[0].id, email, syncedHash] : [legacyRes.rows[0].id, email]
      );
      if (syncedHash) {
        await syncCentralDeveloperIdentity({
          legacyDeveloperAccountId: migrated.rows[0].id,
          email,
          passwordHash: syncedHash,
          syncPassword: true
        });
      }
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
