-- Migration 021: GBS Central Developer Ecosystem — Phase 12 Global Currency Management & Multilingual Services
-- Strictly additive (cde_* tables only) with DEFERRABLE INITIALLY IMMEDIATE FKs for clean V2 restore.

CREATE TABLE IF NOT EXISTS cde_currencies (
  currency_code VARCHAR(8) PRIMARY KEY,
  currency_name VARCHAR(80) NOT NULL,
  symbol VARCHAR(12) NOT NULL,
  minor_unit_decimals INTEGER NOT NULL DEFAULT 2 CHECK (minor_unit_decimals >= 0 AND minor_unit_decimals <= 4),
  default_locale VARCHAR(24) NOT NULL DEFAULT 'en-GH',
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

INSERT INTO cde_currencies (currency_code, currency_name, symbol, minor_unit_decimals, default_locale, is_active)
VALUES
  ('GHS', 'Ghanaian Cedi', 'GH₵', 2, 'en-GH', TRUE),
  ('NGN', 'Nigerian Naira', '₦', 2, 'en-NG', TRUE),
  ('USD', 'US Dollar', '$', 2, 'en-US', TRUE),
  ('GBP', 'British Pound Sterling', '£', 2, 'en-GB', TRUE),
  ('EUR', 'Euro', '€', 2, 'fr-FR', TRUE),
  ('CAD', 'Canadian Dollar', 'CA$', 2, 'en-CA', TRUE),
  ('ZAR', 'South African Rand', 'R', 2, 'en-ZA', TRUE),
  ('KES', 'Kenyan Shilling', 'KSh', 2, 'en-KE', TRUE),
  ('XOF', 'West African CFA Franc', 'CFA', 0, 'fr-SN', TRUE)
ON CONFLICT (currency_code) DO NOTHING;

-- Historical append-only exchange rates: new rates never overwrite prior historical entries or historical invoices
CREATE TABLE IF NOT EXISTS cde_exchange_rates (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  base_currency VARCHAR(8) NOT NULL REFERENCES cde_currencies(currency_code) ON DELETE RESTRICT DEFERRABLE INITIALLY IMMEDIATE,
  target_currency VARCHAR(8) NOT NULL REFERENCES cde_currencies(currency_code) ON DELETE RESTRICT DEFERRABLE INITIALLY IMMEDIATE,
  rate NUMERIC(18, 8) NOT NULL CHECK (rate > 0),
  rate_source VARCHAR(80) NOT NULL,
  retrieved_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  valid_until TIMESTAMPTZ NOT NULL,
  recorded_by UUID REFERENCES cde_developer_identities(id) ON DELETE SET NULL DEFERRABLE INITIALLY IMMEDIATE,
  notes TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_cde_fx_pair_time ON cde_exchange_rates(base_currency, target_currency, retrieved_at DESC);

CREATE TABLE IF NOT EXISTS cde_language_packs (
  language_code VARCHAR(16) PRIMARY KEY,
  display_name VARCHAR(80) NOT NULL,
  native_name VARCHAR(80) NOT NULL,
  direction VARCHAR(8) NOT NULL DEFAULT 'ltr' CHECK (direction IN ('ltr', 'rtl')),
  fallback_language_code VARCHAR(16) NOT NULL DEFAULT 'en-GH',
  date_format_hint VARCHAR(32) NOT NULL DEFAULT 'DD/MM/YYYY',
  number_locale VARCHAR(24) NOT NULL DEFAULT 'en-GH',
  status VARCHAR(24) NOT NULL DEFAULT 'APPROVED' CHECK (status IN ('DRAFT', 'APPROVED', 'DEPRECATED')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

INSERT INTO cde_language_packs (language_code, display_name, native_name, direction, fallback_language_code, date_format_hint, number_locale, status)
VALUES
  ('en-GH', 'English (Ghana)', 'English (Ghana)', 'ltr', 'en-GH', 'DD/MM/YYYY', 'en-GH', 'APPROVED'),
  ('en-US', 'English (International)', 'English (US)', 'ltr', 'en-GH', 'MM/DD/YYYY', 'en-US', 'APPROVED'),
  ('fr-FR', 'French', 'Français', 'ltr', 'en-GH', 'DD/MM/YYYY', 'fr-FR', 'APPROVED'),
  ('es-ES', 'Spanish', 'Español', 'ltr', 'en-GH', 'DD/MM/YYYY', 'es-ES', 'APPROVED'),
  ('ar-SA', 'Arabic', 'العربية', 'rtl', 'en-GH', 'DD/MM/YYYY', 'ar-SA', 'APPROVED'),
  ('tw-GH', 'Twi (Akan)', 'Twi', 'ltr', 'en-GH', 'DD/MM/YYYY', 'en-GH', 'APPROVED')
ON CONFLICT (language_code) DO NOTHING;

CREATE TABLE IF NOT EXISTS cde_translations (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  language_code VARCHAR(16) NOT NULL REFERENCES cde_language_packs(language_code) ON DELETE CASCADE DEFERRABLE INITIALLY IMMEDIATE,
  translation_key VARCHAR(120) NOT NULL,
  translated_text TEXT NOT NULL,
  domain_category VARCHAR(32) NOT NULL DEFAULT 'UI' CHECK (domain_category IN (
    'UI', 'NOTIFICATION', 'LEGAL', 'FINANCIAL', 'CONTRACT', 'TAX', 'INVOICE', 'LICENSE'
  )),
  is_legal_or_financial BOOLEAN NOT NULL DEFAULT FALSE,
  translated_by_auto BOOLEAN NOT NULL DEFAULT FALSE,
  review_status VARCHAR(32) NOT NULL DEFAULT 'APPROVED' CHECK (review_status IN (
    'PENDING_HUMAN_LEGAL_REVIEW', 'APPROVED', 'REJECTED'
  )),
  approved_by UUID REFERENCES cde_developer_identities(id) ON DELETE SET NULL DEFERRABLE INITIALLY IMMEDIATE,
  approved_at TIMESTAMPTZ,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (language_code, translation_key)
);

CREATE INDEX IF NOT EXISTS idx_cde_translations_lang ON cde_translations(language_code, review_status, domain_category);

-- Seed authoritative en-GH baseline phrases (including protected legal/financial wording)
INSERT INTO cde_translations (language_code, translation_key, translated_text, domain_category, is_legal_or_financial, translated_by_auto, review_status, approved_at)
VALUES
  ('en-GH', 'nav.dashboard', 'Dashboard', 'UI', FALSE, FALSE, 'APPROVED', NOW()),
  ('fr-FR', 'nav.dashboard', 'Tableau de bord', 'UI', FALSE, FALSE, 'APPROVED', NOW()),
  ('es-ES', 'nav.dashboard', 'Panel de control', 'UI', FALSE, FALSE, 'APPROVED', NOW()),
  ('en-GH', 'notify.renewal_due', 'Your GBS institutional subscription renewal is approaching.', 'NOTIFICATION', FALSE, FALSE, 'APPROVED', NOW()),
  ('fr-FR', 'notify.renewal_due', 'Le renouvellement de votre abonnement institutionnel GBS approche.', 'NOTIFICATION', FALSE, FALSE, 'APPROVED', NOW()),
  ('en-GH', 'legal.invoice_binding_clause', 'This invoice is legally binding in the original contractual currency and amount stated above. Exchange-rate conversions are indicative only and do not alter settlement obligations.', 'FINANCIAL', TRUE, FALSE, 'APPROVED', NOW()),
  ('en-GH', 'legal.license_attribution', 'Licensed and powered by GBS Company of Management Systems. Unauthorized redistribution or tampering is strictly prohibited.', 'LEGAL', TRUE, FALSE, 'APPROVED', NOW())
ON CONFLICT (language_code, translation_key) DO NOTHING;

CREATE TABLE IF NOT EXISTS cde_tenant_locale_preferences (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  global_tenant_id UUID NOT NULL UNIQUE REFERENCES cde_global_tenants(id) ON DELETE CASCADE DEFERRABLE INITIALLY IMMEDIATE,
  language_code VARCHAR(16) NOT NULL DEFAULT 'en-GH' REFERENCES cde_language_packs(language_code) ON DELETE RESTRICT DEFERRABLE INITIALLY IMMEDIATE,
  billing_currency VARCHAR(8) NOT NULL DEFAULT 'GHS' REFERENCES cde_currencies(currency_code) ON DELETE RESTRICT DEFERRABLE INITIALLY IMMEDIATE,
  display_currency VARCHAR(8) NOT NULL DEFAULT 'GHS' REFERENCES cde_currencies(currency_code) ON DELETE RESTRICT DEFERRABLE INITIALLY IMMEDIATE,
  timezone VARCHAR(64) NOT NULL DEFAULT 'Africa/Accra',
  date_format VARCHAR(32) NOT NULL DEFAULT 'DD/MM/YYYY',
  updated_by UUID REFERENCES cde_developer_identities(id) ON DELETE SET NULL DEFERRABLE INITIALLY IMMEDIATE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
