'use strict';

const { query } = require('../../config/database');
const devRepo = require('../../developer/developer.repository');

const PROTECTED_DOMAINS = new Set(['LEGAL', 'FINANCIAL', 'CONTRACT', 'TAX', 'INVOICE', 'LICENSE']);

function httpError(statusCode, code, message, details = null) {
  const err = new Error(message);
  err.statusCode = statusCode;
  err.code = code;
  if (details) err.details = details;
  return err;
}

async function listLanguagePacks({ approvedOnly = false } = {}) {
  const where = approvedOnly ? "WHERE status = 'APPROVED'" : '';
  const res = await query(`SELECT * FROM cde_language_packs ${where} ORDER BY language_code ASC`);
  return res.rows;
}

async function upsertLanguagePack(
  actor,
  { languageCode, displayName, nativeName, direction = 'ltr', fallbackLanguageCode = 'en-GH', dateFormatHint = 'DD/MM/YYYY', numberLocale = 'en-GH', status = 'APPROVED' },
  { ipAddress = null } = {}
) {
  const code = String(languageCode || '').trim();
  const ins = await query(
    `INSERT INTO cde_language_packs
      (language_code, display_name, native_name, direction, fallback_language_code, date_format_hint, number_locale, status)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8)
     ON CONFLICT (language_code) DO UPDATE SET
       display_name = EXCLUDED.display_name,
       native_name = EXCLUDED.native_name,
       direction = EXCLUDED.direction,
       fallback_language_code = EXCLUDED.fallback_language_code,
       date_format_hint = EXCLUDED.date_format_hint,
       number_locale = EXCLUDED.number_locale,
       status = EXCLUDED.status,
       updated_at = NOW()
     RETURNING *`,
    [code, displayName, nativeName, direction, fallbackLanguageCode, dateFormatHint, numberLocale, status]
  );

  await devRepo.recordDeveloperLog({
    channel: 'AUDIT',
    action: 'CDE_LANGUAGE_PACK_UPSERTED',
    ipAddress,
    severity: 'INFO',
    metadata: { actorId: actor.id, languageCode: code, status }
  });

  return { languagePack: ins.rows[0] };
}

/**
 * Upserts a translation string.
 * STRICT RULE: Financial & legal wording is protected from unverified automatic translations —
 * auto-translated entries in protected domains CANNOT be auto-approved and enter PENDING_HUMAN_LEGAL_REVIEW.
 */
async function upsertTranslation(
  actor,
  {
    languageCode,
    translationKey,
    translatedText,
    domainCategory = 'UI',
    isLegalOrFinancial = false,
    translatedByAuto = false,
    autoApprove = false
  },
  { ipAddress = null } = {}
) {
  const domain = String(domainCategory || 'UI').toUpperCase();
  const protectedWording = Boolean(isLegalOrFinancial) || PROTECTED_DOMAINS.has(domain);

  if (protectedWording && translatedByAuto && autoApprove) {
    throw httpError(
      409,
      'LEGAL_FINANCIAL_AUTO_TRANSLATION_FORBIDDEN',
      'Legal and financial wording cannot be auto-approved from automatic translation. Human legal/developer verification is mandatory.'
    );
  }

  const reviewStatus = protectedWording && translatedByAuto ? 'PENDING_HUMAN_LEGAL_REVIEW' : 'APPROVED';
  const approvedBy = reviewStatus === 'APPROVED' ? actor.id : null;
  const approvedAt = reviewStatus === 'APPROVED' ? new Date() : null;

  const ins = await query(
    `INSERT INTO cde_translations
      (language_code, translation_key, translated_text, domain_category, is_legal_or_financial,
       translated_by_auto, review_status, approved_by, approved_at)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)
     ON CONFLICT (language_code, translation_key) DO UPDATE SET
       translated_text = EXCLUDED.translated_text,
       domain_category = EXCLUDED.domain_category,
       is_legal_or_financial = EXCLUDED.is_legal_or_financial,
       translated_by_auto = EXCLUDED.translated_by_auto,
       review_status = EXCLUDED.review_status,
       approved_by = EXCLUDED.approved_by,
       approved_at = EXCLUDED.approved_at,
       updated_at = NOW()
     RETURNING *`,
    [languageCode, translationKey.trim(), translatedText, domain, protectedWording, Boolean(translatedByAuto), reviewStatus, approvedBy, approvedAt]
  );

  return {
    translation: ins.rows[0],
    requiresHumanLegalReview: reviewStatus === 'PENDING_HUMAN_LEGAL_REVIEW'
  };
}

async function approveLegalTranslation(actor, translationId, { ipAddress = null } = {}) {
  const upd = await query(
    `UPDATE cde_translations
     SET review_status = 'APPROVED', approved_by = $2, approved_at = NOW(), updated_at = NOW()
     WHERE id = $1
     RETURNING *`,
    [translationId, actor.id]
  );
  if (upd.rowCount === 0) {
    throw httpError(404, 'TRANSLATION_NOT_FOUND', 'Translation entry not found.');
  }
  await devRepo.recordDeveloperLog({
    channel: 'AUDIT',
    action: 'CDE_LEGAL_TRANSLATION_HUMAN_APPROVED',
    ipAddress,
    severity: 'INFO',
    metadata: { actorId: actor.id, translationId, key: upd.rows[0].translation_key, languageCode: upd.rows[0].language_code }
  });
  return { translation: upd.rows[0] };
}

/**
 * Resolves approved translations for a language with automatic fallback to `fallback_language_code` (en-GH).
 * Unverified automatic translations of legal/financial wording NEVER leak into production responses —
 * they fall back cleanly to the verified baseline wording.
 */
async function resolveTranslations(languageCode, keys = null) {
  const packRes = await query('SELECT * FROM cde_language_packs WHERE language_code = $1 LIMIT 1', [languageCode]);
  const pack = packRes.rows[0] || { language_code: 'en-GH', fallback_language_code: 'en-GH', direction: 'ltr', number_locale: 'en-GH' };
  const fallbackLang = pack.fallback_language_code || 'en-GH';

  const keyFilter = Array.isArray(keys) && keys.length > 0 ? 'AND translation_key = ANY($2::text[])' : '';
  const targetParams = keyFilter ? [pack.language_code, keys] : [pack.language_code];
  const fallbackParams = keyFilter ? [fallbackLang, keys] : [fallbackLang];

  const [targetRes, fallbackRes] = await Promise.all([
    query(`SELECT * FROM cde_translations WHERE language_code = $1 ${keyFilter}`, targetParams),
    query(`SELECT * FROM cde_translations WHERE language_code = $1 AND review_status = 'APPROVED' ${keyFilter}`, fallbackParams)
  ]);

  const fallbackMap = new Map(fallbackRes.rows.map((r) => [r.translation_key, r]));
  const targetMap = new Map(targetRes.rows.map((r) => [r.translation_key, r]));
  const allKeys = new Set([...fallbackMap.keys(), ...targetMap.keys()]);

  const resolved = {};
  for (const k of allKeys) {
    const t = targetMap.get(k);
    const fb = fallbackMap.get(k);
    if (t && t.review_status === 'APPROVED') {
      resolved[k] = {
        text: t.translated_text,
        languageUsed: pack.language_code,
        fallbackApplied: false,
        protectedLegalOrFinancial: t.is_legal_or_financial
      };
    } else if (fb) {
      resolved[k] = {
        text: fb.translated_text,
        languageUsed: fallbackLang,
        fallbackApplied: true,
        fallbackReason: t && t.review_status === 'PENDING_HUMAN_LEGAL_REVIEW'
          ? 'PROTECTED_LEGAL_FINANCIAL_WORDING_AWAITING_HUMAN_REVIEW'
          : 'MISSING_TARGET_TRANSLATION',
        protectedLegalOrFinancial: fb.is_legal_or_financial
      };
    }
  }

  return {
    requestedLanguage: languageCode,
    fallbackLanguage: fallbackLang,
    direction: pack.direction,
    translations: resolved
  };
}

async function setTenantLocalePreferences(
  actor,
  tenantId,
  { languageCode, billingCurrency, displayCurrency, timezone = 'Africa/Accra', dateFormat = 'DD/MM/YYYY' },
  { ipAddress = null } = {}
) {
  const pack = await query("SELECT language_code FROM cde_language_packs WHERE language_code = $1 AND status = 'APPROVED' LIMIT 1", [languageCode]);
  if (pack.rows.length === 0) {
    throw httpError(400, 'UNAPPROVED_LANGUAGE_PACK', `Language pack ${languageCode} is not an approved GBS language.`);
  }

  const ins = await query(
    `INSERT INTO cde_tenant_locale_preferences
      (global_tenant_id, language_code, billing_currency, display_currency, timezone, date_format, updated_by)
     VALUES ($1,$2,$3,$4,$5,$6,$7)
     ON CONFLICT (global_tenant_id) DO UPDATE SET
       language_code = EXCLUDED.language_code,
       billing_currency = EXCLUDED.billing_currency,
       display_currency = EXCLUDED.display_currency,
       timezone = EXCLUDED.timezone,
       date_format = EXCLUDED.date_format,
       updated_by = EXCLUDED.updated_by,
       updated_at = NOW()
     RETURNING *`,
    [
      tenantId,
      languageCode,
      String(billingCurrency || 'GHS').toUpperCase(),
      String(displayCurrency || billingCurrency || 'GHS').toUpperCase(),
      timezone,
      dateFormat,
      actor.id
    ]
  );

  await devRepo.recordDeveloperLog({
    channel: 'AUDIT',
    action: 'CDE_TENANT_LOCALE_UPDATED',
    ipAddress,
    severity: 'INFO',
    metadata: { actorId: actor.id, tenantId, languageCode, billingCurrency, displayCurrency }
  });

  return { preferences: ins.rows[0] };
}

async function getTenantLocalePreferences(tenantId) {
  const res = await query('SELECT * FROM cde_tenant_locale_preferences WHERE global_tenant_id = $1 LIMIT 1', [tenantId]);
  return {
    preferences: res.rows[0] || {
      global_tenant_id: tenantId,
      language_code: 'en-GH',
      billing_currency: 'GHS',
      display_currency: 'GHS',
      timezone: 'Africa/Accra',
      date_format: 'DD/MM/YYYY',
      isDefault: true
    }
  };
}

function formatRegionalDisplay({ locale = 'en-GH', currency = 'GHS', amount = 0, isoDate = new Date().toISOString(), timezone = 'Africa/Accra' }) {
  const safeLocale = String(locale || 'en-GH');
  const safeCurrency = String(currency || 'GHS').toUpperCase();
  const num = Number(amount || 0);
  const dt = new Date(isoDate);

  const formattedNumber = new Intl.NumberFormat(safeLocale, { maximumFractionDigits: 2 }).format(num);
  const formattedCurrency = new Intl.NumberFormat(safeLocale, { style: 'currency', currency: safeCurrency }).format(num);
  const formattedDate = new Intl.DateTimeFormat(safeLocale, {
    year: 'numeric',
    month: 'short',
    day: '2-digit',
    timeZone: timezone
  }).format(dt);

  return {
    locale: safeLocale,
    currency: safeCurrency,
    timezone,
    formattedNumber,
    formattedCurrency,
    formattedDate
  };
}

module.exports = {
  listLanguagePacks,
  upsertLanguagePack,
  upsertTranslation,
  approveLegalTranslation,
  resolveTranslations,
  setTenantLocalePreferences,
  getTenantLocalePreferences,
  formatRegionalDisplay
};
