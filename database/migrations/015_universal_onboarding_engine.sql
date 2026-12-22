-- =============================================================================
-- Migration 015: GBS Universal Institutional Onboarding Engine (UIOE) +
-- 3-Month Usage Term, Data-Safe Auto-Lock & 4/8/12-Month / Lifetime Renewals
-- Additive, non-destructive migration (preserves all existing records intact).
-- =============================================================================

-- -----------------------------------------------------------------------------
-- 1. Upgrade Subscription Plans & Subscriptions for 3-Month Term + 4/8/12/Lifetime Renewals
-- -----------------------------------------------------------------------------
ALTER TABLE public.subscription_plans
  ADD COLUMN IF NOT EXISTS four_month_price_usd NUMERIC(12, 2) NOT NULL DEFAULT 0 CHECK (four_month_price_usd >= 0),
  ADD COLUMN IF NOT EXISTS eight_month_price_usd NUMERIC(12, 2) NOT NULL DEFAULT 0 CHECK (eight_month_price_usd >= 0),
  ADD COLUMN IF NOT EXISTS twelve_month_price_usd NUMERIC(12, 2) NOT NULL DEFAULT 0 CHECK (twelve_month_price_usd >= 0),
  ADD COLUMN IF NOT EXISTS lifetime_price_usd NUMERIC(12, 2) NOT NULL DEFAULT 0 CHECK (lifetime_price_usd >= 0);

-- Set official 3-month (90-day) default usage term and realistic renewal pricing derived from monthly plan rates
UPDATE public.subscription_plans
SET
  trial_days = CASE WHEN trial_days = 30 THEN 90 ELSE trial_days END,
  four_month_price_usd = CASE WHEN four_month_price_usd = 0 THEN ROUND(monthly_price_usd * 4 * 0.95, 2) ELSE four_month_price_usd END,
  eight_month_price_usd = CASE WHEN eight_month_price_usd = 0 THEN ROUND(monthly_price_usd * 8 * 0.90, 2) ELSE eight_month_price_usd END,
  twelve_month_price_usd = CASE WHEN twelve_month_price_usd = 0 THEN CASE WHEN annual_price_usd > 0 THEN annual_price_usd ELSE ROUND(monthly_price_usd * 12 * 0.85, 2) END ELSE twelve_month_price_usd END,
  lifetime_price_usd = CASE WHEN lifetime_price_usd = 0 THEN ROUND(GREATEST(annual_price_usd, monthly_price_usd * 12) * 3.5, 2) ELSE lifetime_price_usd END,
  updated_at = NOW();

ALTER TABLE public.subscriptions
  ADD COLUMN IF NOT EXISTS is_lifetime BOOLEAN NOT NULL DEFAULT FALSE,
  ADD COLUMN IF NOT EXISTS data_preserved_locked_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS last_renewal_plan VARCHAR(24);

DO $$
DECLARE
  con RECORD;
BEGIN
  FOR con IN
    SELECT c.conname
    FROM pg_constraint c
    JOIN pg_class cl ON cl.oid = c.conrelid
    JOIN pg_namespace n ON n.oid = cl.relnamespace
    WHERE n.nspname = 'public'
      AND cl.relname = 'subscriptions'
      AND c.contype = 'c'
      AND pg_get_constraintdef(c.oid) LIKE '%billing_cycle%'
  LOOP
    EXECUTE format('ALTER TABLE public.subscriptions DROP CONSTRAINT %I', con.conname);
  END LOOP;
END $$;

ALTER TABLE public.subscriptions
  ADD CONSTRAINT subscriptions_billing_cycle_check
  CHECK (billing_cycle IN ('MONTHLY', 'ANNUAL', '4_MONTHS', '8_MONTHS', '12_MONTHS', 'LIFETIME'));

-- -----------------------------------------------------------------------------
-- 2. System Settings Registry (Central Configurable Policies)
-- -----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.system_settings (
  setting_key VARCHAR(120) PRIMARY KEY,
  setting_value JSONB NOT NULL DEFAULT '{}'::jsonb,
  description TEXT,
  updated_by UUID,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

INSERT INTO public.system_settings (setting_key, setting_value, description)
VALUES (
  'subscription_policy',
  '{
    "initialUsageMonths": 3,
    "initialUsageDays": 90,
    "preserveDataOnExpiry": true,
    "autoLockOnExpiry": true,
    "renewalPlans": [
      {"code": "4_MONTHS", "label": "4 Months Renewal", "durationDays": 120, "isLifetime": false},
      {"code": "8_MONTHS", "label": "8 Months Renewal", "durationDays": 240, "isLifetime": false},
      {"code": "12_MONTHS", "label": "12 Months Renewal", "durationDays": 365, "isLifetime": false},
      {"code": "LIFETIME", "label": "Lifetime Subscription", "durationDays": null, "isLifetime": true}
    ]
  }'::jsonb,
  'GBS universal 3-month initial tenant usage window, data-preserving lockout, and 4/8/12-month or Lifetime renewal policy.'
)
ON CONFLICT (setting_key) DO NOTHING;

-- -----------------------------------------------------------------------------
-- 3. Institution Categories & Reusable Verified Institutional Profiles
-- -----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.institution_categories (
  code VARCHAR(64) PRIMARY KEY,
  display_name VARCHAR(140) NOT NULL,
  governance_group VARCHAR(48) NOT NULL CHECK (governance_group IN (
    'GOVERNMENT', 'PRIVATE', 'PUBLIC', 'NGO', 'EDUCATIONAL', 'HEALTHCARE',
    'SECURITY', 'CORRECTIONAL', 'COMMERCIAL', 'INDUSTRIAL', 'OTHER'
  )),
  description TEXT NOT NULL,
  requires_restricted_data_handling BOOLEAN NOT NULL DEFAULT FALSE,
  default_ownership_options JSONB NOT NULL DEFAULT '["Government", "Private", "Public", "NGO"]'::jsonb,
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  sort_order INTEGER NOT NULL DEFAULT 100,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS public.institution_profiles (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  profile_uid VARCHAR(40) NOT NULL UNIQUE,
  tenant_id UUID REFERENCES public.tenants(id) ON DELETE SET NULL,
  institution_name VARCHAR(220) NOT NULL,
  category_code VARCHAR(64) NOT NULL REFERENCES public.institution_categories(code) ON DELETE RESTRICT,
  institution_type VARCHAR(100) NOT NULL,
  ownership_classification VARCHAR(80) NOT NULL,
  authorization_status VARCHAR(80) NOT NULL DEFAULT 'REGISTERED',
  country VARCHAR(100) NOT NULL,
  region_or_state VARCHAR(120) NOT NULL,
  district_or_area VARCHAR(120),
  physical_address TEXT NOT NULL,
  official_email VARCHAR(180) NOT NULL,
  official_phone VARCHAR(48) NOT NULL,
  website VARCHAR(255),
  registration_number VARCHAR(120),
  tax_or_license_number VARCHAR(120),
  authorized_rep_name VARCHAR(160) NOT NULL,
  authorized_rep_role VARCHAR(120) NOT NULL,
  authorized_rep_email VARCHAR(180) NOT NULL,
  authorized_rep_phone VARCHAR(48) NOT NULL,
  is_verified BOOLEAN NOT NULL DEFAULT FALSE,
  verified_at TIMESTAMPTZ,
  verified_by_developer_id UUID,
  restricted_access_tier VARCHAR(32) NOT NULL DEFAULT 'STANDARD' CHECK (restricted_access_tier IN ('STANDARD', 'GOVERNMENT_RESTRICTED', 'SECURITY_RESTRICTED')),
  profile_metadata JSONB NOT NULL DEFAULT '{}'::jsonb,
  record_source VARCHAR(32) NOT NULL DEFAULT 'PUBLIC_REGISTRATION',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_inst_profiles_email ON public.institution_profiles(LOWER(official_email));
CREATE INDEX IF NOT EXISTS idx_inst_profiles_tenant ON public.institution_profiles(tenant_id);
CREATE INDEX IF NOT EXISTS idx_inst_profiles_category ON public.institution_profiles(category_code);

-- -----------------------------------------------------------------------------
-- 4. Centralized GBS Product Registry & Compatibility Matrix
-- -----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.gbs_products (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  product_code VARCHAR(64) NOT NULL UNIQUE,
  product_name VARCHAR(180) NOT NULL,
  description TEXT NOT NULL,
  product_category VARCHAR(80) NOT NULL,
  current_version VARCHAR(32) NOT NULL DEFAULT '1.0.0',
  availability_status VARCHAR(24) NOT NULL DEFAULT 'ACTIVE' CHECK (availability_status IN ('ACTIVE', 'INACTIVE', 'UPCOMING', 'RETIRED')),
  supported_institution_types JSONB NOT NULL DEFAULT '[]'::jsonb,
  required_registration_info JSONB NOT NULL DEFAULT '[]'::jsonb,
  required_documents JSONB NOT NULL DEFAULT '[]'::jsonb,
  validation_rules JSONB NOT NULL DEFAULT '{}'::jsonb,
  approval_requirements JSONB NOT NULL DEFAULT '{"developerApprovalRequired": true, "documentVerificationRequired": true}'::jsonb,
  provisioning_config JSONB NOT NULL DEFAULT '{"defaultTrialDays": 90, "autoProvisionDepartments": true, "requirePaymentBeforeProvisioning": false}'::jsonb,
  subscription_config JSONB NOT NULL DEFAULT '{"initialUsageMonths": 3, "renewalPlans": ["4_MONTHS", "8_MONTHS", "12_MONTHS", "LIFETIME"], "baseMonthlyPriceUsd": 149}'::jsonb,
  integration_capabilities JSONB NOT NULL DEFAULT '{"ssoReady": true, "apiWebhookReady": true, "tenantIsolated": true}'::jsonb,
  onboarding_instructions TEXT NOT NULL DEFAULT '',
  service_base_url VARCHAR(255),
  is_configuration_complete BOOLEAN NOT NULL DEFAULT FALSE,
  activated_by_developer_id UUID,
  activated_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS public.product_versions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  gbs_product_id UUID NOT NULL REFERENCES public.gbs_products(id) ON DELETE CASCADE,
  version_tag VARCHAR(32) NOT NULL,
  release_notes TEXT,
  is_current BOOLEAN NOT NULL DEFAULT TRUE,
  released_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (gbs_product_id, version_tag)
);

CREATE TABLE IF NOT EXISTS public.product_institution_compatibility (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  gbs_product_id UUID NOT NULL REFERENCES public.gbs_products(id) ON DELETE CASCADE,
  category_code VARCHAR(64) NOT NULL REFERENCES public.institution_categories(code) ON DELETE CASCADE,
  is_primary BOOLEAN NOT NULL DEFAULT FALSE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (gbs_product_id, category_code)
);

-- -----------------------------------------------------------------------------
-- 5. Dynamic Versioned Onboarding Templates, Sections, Fields & Conditional Rules
-- -----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.onboarding_templates (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  template_code VARCHAR(80) NOT NULL UNIQUE,
  template_name VARCHAR(180) NOT NULL,
  gbs_product_id UUID NOT NULL REFERENCES public.gbs_products(id) ON DELETE CASCADE,
  category_code VARCHAR(64) REFERENCES public.institution_categories(code) ON DELETE SET NULL,
  country_code VARCHAR(16),
  description TEXT,
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  active_version_id UUID,
  created_by_developer_id UUID,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS public.onboarding_template_versions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  template_id UUID NOT NULL REFERENCES public.onboarding_templates(id) ON DELETE CASCADE,
  version_number INTEGER NOT NULL CHECK (version_number > 0),
  status VARCHAR(24) NOT NULL DEFAULT 'DRAFT' CHECK (status IN ('DRAFT', 'PUBLISHED', 'ARCHIVED')),
  submission_instructions TEXT NOT NULL DEFAULT '',
  required_documents JSONB NOT NULL DEFAULT '[]'::jsonb,
  schema_snapshot JSONB NOT NULL DEFAULT '{}'::jsonb,
  published_by_developer_id UUID,
  published_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (template_id, version_number)
);

CREATE TABLE IF NOT EXISTS public.onboarding_sections (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  template_version_id UUID NOT NULL REFERENCES public.onboarding_template_versions(id) ON DELETE CASCADE,
  section_key VARCHAR(80) NOT NULL,
  title VARCHAR(160) NOT NULL,
  description TEXT,
  step_order INTEGER NOT NULL DEFAULT 1,
  is_repeatable BOOLEAN NOT NULL DEFAULT FALSE,
  repeat_label VARCHAR(80),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (template_version_id, section_key)
);

CREATE TABLE IF NOT EXISTS public.onboarding_fields (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  section_id UUID NOT NULL REFERENCES public.onboarding_sections(id) ON DELETE CASCADE,
  template_version_id UUID NOT NULL REFERENCES public.onboarding_template_versions(id) ON DELETE CASCADE,
  field_key VARCHAR(80) NOT NULL,
  label VARCHAR(180) NOT NULL,
  field_type VARCHAR(32) NOT NULL CHECK (field_type IN (
    'text', 'long_text', 'email', 'phone', 'date', 'dropdown',
    'multi_select', 'radio', 'checkbox', 'number', 'country',
    'location', 'file_upload', 'url', 'repeatable_group'
  )),
  placeholder VARCHAR(200),
  help_text TEXT,
  is_required BOOLEAN NOT NULL DEFAULT FALSE,
  field_order INTEGER NOT NULL DEFAULT 1,
  options JSONB NOT NULL DEFAULT '[]'::jsonb,
  validation_rules JSONB NOT NULL DEFAULT '{}'::jsonb,
  sub_fields JSONB NOT NULL DEFAULT '[]'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (template_version_id, field_key)
);

CREATE TABLE IF NOT EXISTS public.onboarding_conditional_rules (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  template_version_id UUID NOT NULL REFERENCES public.onboarding_template_versions(id) ON DELETE CASCADE,
  rule_name VARCHAR(160) NOT NULL,
  source_field_key VARCHAR(80) NOT NULL,
  operator VARCHAR(32) NOT NULL CHECK (operator IN (
    'EQUALS', 'NOT_EQUALS', 'IN', 'CONTAINS', 'GT', 'GTE', 'IS_TRUE', 'IS_NOT_EMPTY'
  )),
  expected_value JSONB NOT NULL DEFAULT 'null'::jsonb,
  action_type VARCHAR(32) NOT NULL CHECK (action_type IN (
    'SHOW_SECTION', 'HIDE_SECTION', 'SHOW_FIELD', 'HIDE_FIELD', 'REQUIRE_FIELD', 'REQUIRE_DOCUMENT'
  )),
  target_key VARCHAR(80) NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- -----------------------------------------------------------------------------
-- 6. Onboarding Applications, Responses, Private Documents, Reviews & History
-- -----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.onboarding_applications (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  reference_number VARCHAR(48) NOT NULL UNIQUE,
  resume_token_hash VARCHAR(128) NOT NULL,
  institution_profile_id UUID NOT NULL REFERENCES public.institution_profiles(id) ON DELETE RESTRICT,
  gbs_product_id UUID NOT NULL REFERENCES public.gbs_products(id) ON DELETE RESTRICT,
  template_version_id UUID NOT NULL REFERENCES public.onboarding_template_versions(id) ON DELETE RESTRICT,
  status VARCHAR(32) NOT NULL DEFAULT 'DRAFT' CHECK (status IN (
    'DRAFT',
    'IN_PROGRESS',
    'SUBMITTED',
    'UNDER_REVIEW',
    'DOCUMENT_VERIFICATION',
    'CORRECTION_REQUIRED',
    'RESUBMITTED',
    'PENDING_APPROVAL',
    'APPROVED',
    'REJECTED',
    'PAYMENT_PENDING',
    'PAYMENT_VERIFICATION',
    'PAYMENT_CONFIRMED',
    'PROVISIONING',
    'ACTIVE',
    'SUSPENDED',
    'CANCELLED'
  )),
  is_additional_product_request BOOLEAN NOT NULL DEFAULT FALSE,
  applicant_email VARCHAR(180) NOT NULL,
  applicant_phone VARCHAR(48) NOT NULL,
  country_code VARCHAR(16) NOT NULL DEFAULT 'GH',
  ownership_classification VARCHAR(80),
  selected_plan_code VARCHAR(40) DEFAULT 'PRO_ENGINEERING',
  selected_billing_cycle VARCHAR(24) DEFAULT '4_MONTHS',
  terms_accepted BOOLEAN NOT NULL DEFAULT FALSE,
  privacy_accepted BOOLEAN NOT NULL DEFAULT FALSE,
  data_protection_consent BOOLEAN NOT NULL DEFAULT FALSE,
  completion_percent SMALLINT NOT NULL DEFAULT 0 CHECK (completion_percent BETWEEN 0 AND 100),
  correction_notes TEXT,
  rejection_reason TEXT,
  payment_required BOOLEAN NOT NULL DEFAULT FALSE,
  payment_verified BOOLEAN NOT NULL DEFAULT FALSE,
  payment_reference VARCHAR(120),
  provisioned_tenant_id UUID REFERENCES public.tenants(id) ON DELETE SET NULL,
  submitted_at TIMESTAMPTZ,
  approved_by_developer_id UUID,
  approved_at TIMESTAMPTZ,
  activated_at TIMESTAMPTZ,
  draft_metadata JSONB NOT NULL DEFAULT '{}'::jsonb,
  record_source VARCHAR(32) NOT NULL DEFAULT 'PUBLIC_REGISTRATION',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_onb_apps_status ON public.onboarding_applications(status, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_onb_apps_product ON public.onboarding_applications(gbs_product_id, status);
CREATE INDEX IF NOT EXISTS idx_onb_apps_profile ON public.onboarding_applications(institution_profile_id);
CREATE INDEX IF NOT EXISTS idx_onb_apps_tenant ON public.onboarding_applications(provisioned_tenant_id);

CREATE TABLE IF NOT EXISTS public.application_responses (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  application_id UUID NOT NULL REFERENCES public.onboarding_applications(id) ON DELETE CASCADE,
  section_key VARCHAR(80) NOT NULL,
  field_key VARCHAR(80) NOT NULL,
  response_value JSONB NOT NULL DEFAULT 'null'::jsonb,
  is_valid BOOLEAN NOT NULL DEFAULT TRUE,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (application_id, field_key)
);

CREATE TABLE IF NOT EXISTS public.application_documents (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  application_id UUID NOT NULL REFERENCES public.onboarding_applications(id) ON DELETE CASCADE,
  document_category VARCHAR(80) NOT NULL,
  document_name VARCHAR(180) NOT NULL,
  original_filename VARCHAR(255) NOT NULL,
  mime_type VARCHAR(120) NOT NULL,
  file_size_bytes BIGINT NOT NULL CHECK (file_size_bytes > 0),
  storage_key TEXT NOT NULL,
  sha256_checksum VARCHAR(64) NOT NULL,
  malware_scan_status VARCHAR(24) NOT NULL DEFAULT 'CLEAN' CHECK (malware_scan_status IN ('PENDING', 'CLEAN', 'QUARANTINED')),
  expiry_date DATE,
  verification_status VARCHAR(24) NOT NULL DEFAULT 'PENDING' CHECK (verification_status IN ('PENDING', 'VERIFIED', 'REJECTED', 'CORRECTION_REQUIRED')),
  reviewing_officer_id UUID,
  review_notes TEXT,
  version_number INTEGER NOT NULL DEFAULT 1,
  uploaded_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_app_docs_app ON public.application_documents(application_id, uploaded_at DESC);

CREATE TABLE IF NOT EXISTS public.application_reviews (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  application_id UUID NOT NULL REFERENCES public.onboarding_applications(id) ON DELETE CASCADE,
  reviewer_developer_id UUID NOT NULL,
  action VARCHAR(48) NOT NULL,
  internal_notes TEXT,
  applicant_feedback TEXT,
  metadata JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS public.application_status_history (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  application_id UUID NOT NULL REFERENCES public.onboarding_applications(id) ON DELETE CASCADE,
  previous_status VARCHAR(32),
  new_status VARCHAR(32) NOT NULL,
  changed_by_actor_type VARCHAR(24) NOT NULL CHECK (changed_by_actor_type IN ('APPLICANT', 'DEVELOPER', 'SYSTEM', 'PAYMENT_GATEWAY')),
  changed_by_actor_id UUID,
  reason TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_app_status_hist_app ON public.application_status_history(application_id, created_at DESC);

CREATE TABLE IF NOT EXISTS public.verification_records (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  application_id UUID REFERENCES public.onboarding_applications(id) ON DELETE CASCADE,
  institution_profile_id UUID REFERENCES public.institution_profiles(id) ON DELETE CASCADE,
  verification_type VARCHAR(48) NOT NULL CHECK (verification_type IN ('IDENTITY', 'EMAIL', 'PHONE', 'DOCUMENT', 'PAYMENT', 'AUTHORIZATION')),
  status VARCHAR(24) NOT NULL CHECK (status IN ('PENDING', 'VERIFIED', 'FAILED', 'REJECTED')),
  verified_by UUID,
  evidence_summary TEXT,
  verified_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS public.payment_records (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  application_id UUID REFERENCES public.onboarding_applications(id) ON DELETE SET NULL,
  tenant_id UUID REFERENCES public.tenants(id) ON DELETE SET NULL,
  invoice_id UUID REFERENCES public.invoices(id) ON DELETE SET NULL,
  provider VARCHAR(32) NOT NULL CHECK (provider IN ('paystack', 'stripe', 'bank_transfer', 'mobile_money', 'manual_verified')),
  payment_reference VARCHAR(140) NOT NULL UNIQUE,
  amount_usd NUMERIC(12, 2) NOT NULL CHECK (amount_usd >= 0),
  currency VARCHAR(8) NOT NULL DEFAULT 'USD',
  billing_cycle VARCHAR(24) NOT NULL DEFAULT '4_MONTHS',
  status VARCHAR(24) NOT NULL DEFAULT 'PENDING' CHECK (status IN ('PENDING', 'VERIFIED', 'FAILED', 'REFUNDED')),
  verified_by_developer_id UUID,
  verification_notes TEXT,
  gateway_payload JSONB NOT NULL DEFAULT '{}'::jsonb,
  verified_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- -----------------------------------------------------------------------------
-- 7. Tenant Product Connections, Idempotent Provisioning Jobs & Admin Invites
-- -----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.tenant_product_connections (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id UUID NOT NULL REFERENCES public.tenants(id) ON DELETE CASCADE,
  institution_profile_id UUID NOT NULL REFERENCES public.institution_profiles(id) ON DELETE RESTRICT,
  gbs_product_id UUID NOT NULL REFERENCES public.gbs_products(id) ON DELETE RESTRICT,
  application_id UUID REFERENCES public.onboarding_applications(id) ON DELETE SET NULL,
  connection_status VARCHAR(24) NOT NULL DEFAULT 'ACTIVE' CHECK (connection_status IN ('PROVISIONING', 'ACTIVE', 'SUSPENDED', 'LOCKED', 'DISCONNECTED')),
  subscription_plan_code VARCHAR(40) NOT NULL DEFAULT 'PRO_ENGINEERING',
  billing_cycle VARCHAR(24) NOT NULL DEFAULT '4_MONTHS',
  access_url VARCHAR(255),
  product_settings JSONB NOT NULL DEFAULT '{}'::jsonb,
  connected_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  last_health_check_at TIMESTAMPTZ,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (tenant_id, gbs_product_id)
);

CREATE TABLE IF NOT EXISTS public.provisioning_jobs (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  idempotency_key VARCHAR(120) NOT NULL UNIQUE,
  application_id UUID NOT NULL REFERENCES public.onboarding_applications(id) ON DELETE CASCADE,
  tenant_id UUID REFERENCES public.tenants(id) ON DELETE SET NULL,
  gbs_product_id UUID NOT NULL REFERENCES public.gbs_products(id) ON DELETE RESTRICT,
  status VARCHAR(24) NOT NULL DEFAULT 'QUEUED' CHECK (status IN ('QUEUED', 'RUNNING', 'PARTIAL_FAILED', 'COMPLETED', 'FAILED')),
  step_checkpoints JSONB NOT NULL DEFAULT '{}'::jsonb,
  attempts SMALLINT NOT NULL DEFAULT 0,
  last_error TEXT,
  initiated_by_developer_id UUID,
  started_at TIMESTAMPTZ,
  completed_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS public.administrator_invitations (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id UUID NOT NULL REFERENCES public.tenants(id) ON DELETE CASCADE,
  application_id UUID REFERENCES public.onboarding_applications(id) ON DELETE SET NULL,
  full_name VARCHAR(160) NOT NULL,
  email VARCHAR(180) NOT NULL,
  role_code VARCHAR(40) NOT NULL DEFAULT 'TENANT_ADMIN',
  invite_token_hash VARCHAR(128) NOT NULL UNIQUE,
  status VARCHAR(24) NOT NULL DEFAULT 'SENT' CHECK (status IN ('SENT', 'ACCEPTED', 'EXPIRED', 'REVOKED')),
  expires_at TIMESTAMPTZ NOT NULL,
  accepted_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS public.notification_records (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  application_id UUID REFERENCES public.onboarding_applications(id) ON DELETE SET NULL,
  tenant_id UUID REFERENCES public.tenants(id) ON DELETE SET NULL,
  channel VARCHAR(24) NOT NULL CHECK (channel IN ('EMAIL', 'SMS', 'IN_PORTAL', 'WEBHOOK')),
  event_code VARCHAR(64) NOT NULL,
  recipient VARCHAR(180) NOT NULL,
  subject VARCHAR(200),
  body TEXT NOT NULL,
  delivery_status VARCHAR(24) NOT NULL DEFAULT 'RECORDED' CHECK (delivery_status IN ('RECORDED', 'DELIVERED', 'UNCONFIGURED', 'FAILED')),
  provider_response TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_notif_records_app ON public.notification_records(application_id, created_at DESC);

-- -----------------------------------------------------------------------------
-- 8. Seed Official Reference Catalog ONLY (Categories, 10 GBS Products & Compatibility)
--    ZERO fake tenants, ZERO fake applications, ZERO fake payments.
-- -----------------------------------------------------------------------------
INSERT INTO public.institution_categories (code, display_name, governance_group, description, requires_restricted_data_handling, default_ownership_options, sort_order)
VALUES
  ('SCHOOL', 'Primary & Secondary School', 'EDUCATIONAL', 'Basic, junior, senior high, and international schools.', FALSE, '["Government", "Private", "Public", "Mission / Faith-Based", "NGO"]'::jsonb, 10),
  ('UNIVERSITY', 'University & Tertiary Institution', 'EDUCATIONAL', 'Accredited universities, colleges, and polytechnics.', FALSE, '["Public", "Private", "Government"]'::jsonb, 20),
  ('HOSPITAL', 'Hospital & Healthcare Facility', 'HEALTHCARE', 'Hospitals, clinics, teaching hospitals, and medical centers.', FALSE, '["Government", "Private", "Public", "Mission / NGO"]'::jsonb, 30),
  ('POLICE', 'Police & Law Enforcement Agency', 'SECURITY', 'Authorized national, regional, and municipal police commands.', TRUE, '["Government", "Public Statutory Authority"]'::jsonb, 40),
  ('PRISON', 'Correctional & Prison Facility', 'CORRECTIONAL', 'Authorized correctional services and custodial facilities.', TRUE, '["Government", "Public Statutory Authority"]'::jsonb, 50),
  ('AUTOMOTIVE_FLEET', 'Automotive Diagnostic & Heavy-Duty Fleet Center', 'INDUSTRIAL', 'Motor vehicle workshops, heavy-duty fleet centers, and diagnostic hubs.', FALSE, '["Private", "Government", "Corporate Fleet", "OEM Partner"]'::jsonb, 60),
  ('COMPANY', 'Commercial Enterprise & Company', 'COMMERCIAL', 'Registered private and public commercial companies.', FALSE, '["Private Limited", "Public Limited", "Sole Proprietorship", "Partnership"]'::jsonb, 70),
  ('GOVERNMENT_AGENCY', 'Government Ministry / Agency', 'GOVERNMENT', 'Public ministries, departments, and statutory agencies.', TRUE, '["Government", "Public Statutory Authority"]'::jsonb, 80),
  ('NGO', 'Non-Governmental Organization', 'NGO', 'Registered charities, foundations, and non-profit bodies.', FALSE, '["NGO", "Foundation", "International NGO"]'::jsonb, 90),
  ('FINANCIAL_INSTITUTION', 'Financial & Banking Institution', 'COMMERCIAL', 'Banks, credit unions, microfinance, and investment organizations.', FALSE, '["Private", "Public", "Cooperative"]'::jsonb, 100),
  ('OTHER', 'Other Legally Recognized Organization', 'OTHER', 'Other legally registered entities onboarding onto GBS platforms.', FALSE, '["Private", "Public", "Government", "NGO"]'::jsonb, 110)
ON CONFLICT (code) DO NOTHING;

INSERT INTO public.gbs_products (
  product_code, product_name, description, product_category, current_version, availability_status,
  supported_institution_types, required_registration_info, required_documents,
  provisioning_config, subscription_config, onboarding_instructions, service_base_url, is_configuration_complete
)
VALUES
  (
    'GBS_UIMDES',
    'GBS Motor Vehicle & Heavy-Duty Diagnostic System (UIMDES)',
    'Universal intelligent motor vehicle, ECU, electronics, and heavy-duty machinery diagnostic & repair management platform.',
    'AUTOMOTIVE_ENGINEERING', '2.0.0', 'ACTIVE',
    '["AUTOMOTIVE_FLEET", "COMPANY", "GOVERNMENT_AGENCY", "POLICE", "OTHER"]'::jsonb,
    '["workshop_type", "diagnostic_bays", "fleet_vehicle_count", "supported_vehicle_classes"]'::jsonb,
    '[{"key": "business_license", "label": "Business / Workshop Operating License", "required": true}, {"key": "rep_id", "label": "Authorized Representative Identification", "required": true}]'::jsonb,
    '{"defaultTrialDays": 90, "autoProvisionDepartments": true, "requirePaymentBeforeProvisioning": false}'::jsonb,
    '{"initialUsageMonths": 3, "renewalPlans": ["4_MONTHS", "8_MONTHS", "12_MONTHS", "LIFETIME"], "baseMonthlyPriceUsd": 149}'::jsonb,
    'Complete your diagnostic center, fleet size, and workshop branch details. Approved institutions receive a 3-month active period with full data preservation.',
    'https://gbs-motor-vehicle-system.onrender.com', TRUE
  ),
  (
    'GBS_SCHOOL',
    'GBS School Management System',
    'Comprehensive school administration, student records, attendance, grading, fees, and parent communication platform.',
    'EDUCATION', '1.0.0', 'ACTIVE',
    '["SCHOOL", "NGO", "GOVERNMENT_AGENCY"]'::jsonb,
    '["school_category", "academic_structure", "student_population", "staff_population"]'::jsonb,
    '[{"key": "school_registration_cert", "label": "School Registration Certificate", "required": true}, {"key": "accreditation_doc", "label": "Educational Accreditation Evidence", "required": false}, {"key": "admin_id", "label": "Authorized Administrative Identification", "required": true}]'::jsonb,
    '{"defaultTrialDays": 90, "autoProvisionDepartments": true, "requirePaymentBeforeProvisioning": false}'::jsonb,
    '{"initialUsageMonths": 3, "renewalPlans": ["4_MONTHS", "8_MONTHS", "12_MONTHS", "LIFETIME"], "baseMonthlyPriceUsd": 120}'::jsonb,
    'Provide your official school category, academic levels, student/staff counts, and registration certificate for GBS Developer verification.',
    'https://gbs-system.onrender.com', TRUE
  ),
  (
    'GBS_HOSPITAL',
    'GBS Hospital Management System',
    'Clinical administration, inpatient/outpatient workflow, pharmacy, laboratory, and hospital operations platform.',
    'HEALTHCARE', '1.0.0', 'ACTIVE',
    '["HOSPITAL", "GOVERNMENT_AGENCY", "NGO"]'::jsonb,
    '["facility_type", "bed_capacity", "clinical_departments", "has_multiple_branches"]'::jsonb,
    '[{"key": "facility_license", "label": "Healthcare Facility Registration & License", "required": true}, {"key": "medical_auth", "label": "Health Authority Operating Authorization", "required": true}, {"key": "admin_id", "label": "Authorized Hospital Administrator ID", "required": true}]'::jsonb,
    '{"defaultTrialDays": 90, "autoProvisionDepartments": true, "requirePaymentBeforeProvisioning": false}'::jsonb,
    '{"initialUsageMonths": 3, "renewalPlans": ["4_MONTHS", "8_MONTHS", "12_MONTHS", "LIFETIME"], "baseMonthlyPriceUsd": 199}'::jsonb,
    'Provide your healthcare facility classification, departments, capacity, and health regulatory license. Multi-branch hospitals can register branches below.',
    'https://gbs-hospital-system.onrender.com', TRUE
  ),
  (
    'GBS_POLICE',
    'GBS Police Management System',
    'Authorized law enforcement administrative management, command registry, personnel coordination, and compliance platform.',
    'SECURITY_PUBLIC', '1.0.0', 'ACTIVE',
    '["POLICE", "GOVERNMENT_AGENCY"]'::jsonb,
    '["jurisdiction_level", "command_classification", "administrative_divisions", "authorized_command_officer"]'::jsonb,
    '[{"key": "institutional_auth", "label": "Official Institutional Authorization Letter", "required": true}, {"key": "delegation_evidence", "label": "Official Appointment / Delegation Evidence", "required": true}, {"key": "contact_verification", "label": "Authorized Institutional Contact Verification", "required": true}]'::jsonb,
    '{"defaultTrialDays": 90, "autoProvisionDepartments": true, "requirePaymentBeforeProvisioning": false}'::jsonb,
    '{"initialUsageMonths": 3, "renewalPlans": ["4_MONTHS", "8_MONTHS", "12_MONTHS", "LIFETIME"], "baseMonthlyPriceUsd": 249}'::jsonb,
    'Submit approved organizational and administrative contact details only. Do NOT upload classified operational records during onboarding.',
    NULL, TRUE
  ),
  (
    'GBS_PRISON',
    'GBS Prison Management System',
    'Correctional institution administration, facility capacity management, staff coordination, and compliance governance.',
    'CORRECTIONAL_PUBLIC', '1.0.0', 'ACTIVE',
    '["PRISON", "GOVERNMENT_AGENCY"]'::jsonb,
    '["facility_classification", "custodial_capacity", "organizational_units", "supervising_authority"]'::jsonb,
    '[{"key": "correctional_auth", "label": "Correctional Service Institutional Authorization", "required": true}, {"key": "officer_delegation", "label": "Authorized Officer Delegation Evidence", "required": true}]'::jsonb,
    '{"defaultTrialDays": 90, "autoProvisionDepartments": true, "requirePaymentBeforeProvisioning": false}'::jsonb,
    '{"initialUsageMonths": 3, "renewalPlans": ["4_MONTHS", "8_MONTHS", "12_MONTHS", "LIFETIME"], "baseMonthlyPriceUsd": 249}'::jsonb,
    'Submit authorized correctional facility registration details and administrative contacts only. Classified operational files are excluded from onboarding.',
    NULL, TRUE
  ),
  (
    'GBS_UNIVERSITY',
    'GBS University Management System',
    'Higher education ERP covering faculties, campuses, accreditation, student registries, and academic operations.',
    'EDUCATION', '1.0.0', 'ACTIVE',
    '["UNIVERSITY", "GOVERNMENT_AGENCY"]'::jsonb,
    '["accreditation_body", "faculties_count", "campus_count", "student_population"]'::jsonb,
    '[{"key": "tertiary_accreditation", "label": "Tertiary Accreditation Certificate", "required": true}, {"key": "charter_doc", "label": "University Charter / Incorporation Document", "required": true}]'::jsonb,
    '{"defaultTrialDays": 90, "autoProvisionDepartments": true, "requirePaymentBeforeProvisioning": false}'::jsonb,
    '{"initialUsageMonths": 3, "renewalPlans": ["4_MONTHS", "8_MONTHS", "12_MONTHS", "LIFETIME"], "baseMonthlyPriceUsd": 299}'::jsonb,
    'Provide your university accreditation details, faculties, campuses, and student population.',
    NULL, TRUE
  ),
  (
    'GBS_EXAMINATION',
    'GBS Examination System',
    'Secure assessment authoring, proctoring, grading, and institutional result management platform.',
    'EDUCATION', '1.0.0', 'ACTIVE',
    '["SCHOOL", "UNIVERSITY", "GOVERNMENT_AGENCY", "COMPANY"]'::jsonb,
    '["exam_authority_type", "annual_candidates", "assessment_modes"]'::jsonb,
    '[{"key": "institution_cert", "label": "Institutional Registration Certificate", "required": true}]'::jsonb,
    '{"defaultTrialDays": 90, "autoProvisionDepartments": true, "requirePaymentBeforeProvisioning": false}'::jsonb,
    '{"initialUsageMonths": 3, "renewalPlans": ["4_MONTHS", "8_MONTHS", "12_MONTHS", "LIFETIME"], "baseMonthlyPriceUsd": 135}'::jsonb,
    'Configure your examination board or institutional assessment volume and delivery modes.',
    NULL, TRUE
  ),
  (
    'GBS_NSMS',
    'GBS Network Security Monitoring System',
    'Enterprise network telemetry, intrusion monitoring, SOC alerting, and infrastructure security governance.',
    'CYBERSECURITY', '1.0.0', 'ACTIVE',
    '["COMPANY", "GOVERNMENT_AGENCY", "FINANCIAL_INSTITUTION", "HOSPITAL", "UNIVERSITY", "POLICE"]'::jsonb,
    '["monitored_nodes_count", "network_architecture", "compliance_framework"]'::jsonb,
    '[{"key": "org_registration", "label": "Organization Registration Document", "required": true}, {"key": "security_lead_auth", "label": "Authorized Security Officer Delegation", "required": true}]'::jsonb,
    '{"defaultTrialDays": 90, "autoProvisionDepartments": true, "requirePaymentBeforeProvisioning": false}'::jsonb,
    '{"initialUsageMonths": 3, "renewalPlans": ["4_MONTHS", "8_MONTHS", "12_MONTHS", "LIFETIME"], "baseMonthlyPriceUsd": 220}'::jsonb,
    'Provide your network scope and authorized security representative details.',
    'https://gbs-nsms.onrender.com', TRUE
  ),
  (
    'GBS_COMPANY',
    'GBS Company Management System',
    'Unified enterprise HR, branch operations, inventory, client workflows, and executive analytics platform.',
    'ENTERPRISE', '1.0.0', 'ACTIVE',
    '["COMPANY", "AUTOMOTIVE_FLEET", "NGO", "OTHER"]'::jsonb,
    '["business_type", "employee_count", "department_list", "has_multiple_branches"]'::jsonb,
    '[{"key": "business_registration", "label": "Certificate of Incorporation / Business Registration", "required": true}, {"key": "operating_permit", "label": "Relevant Operating Authorization", "required": true}, {"key": "rep_id", "label": "Authorized Representative Documentation", "required": true}]'::jsonb,
    '{"defaultTrialDays": 90, "autoProvisionDepartments": true, "requirePaymentBeforeProvisioning": false}'::jsonb,
    '{"initialUsageMonths": 3, "renewalPlans": ["4_MONTHS", "8_MONTHS", "12_MONTHS", "LIFETIME"], "baseMonthlyPriceUsd": 149}'::jsonb,
    'Provide your registered company profile, business type, employee count, departments, and branches.',
    NULL, TRUE
  ),
  (
    'GBS_FINANCIAL',
    'GBS Financial Management System',
    'Institutional accounting, loan/credit operations, budgeting, audit compliance, and financial reporting.',
    'FINANCE', '1.0.0', 'ACTIVE',
    '["FINANCIAL_INSTITUTION", "COMPANY", "HOSPITAL", "UNIVERSITY", "SCHOOL", "NGO", "GOVERNMENT_AGENCY"]'::jsonb,
    '["financial_license_type", "annual_transaction_volume", "reporting_currency"]'::jsonb,
    '[{"key": "financial_registration", "label": "Business / Financial Operating Registration", "required": true}, {"key": "compliance_officer_id", "label": "Authorized Finance Officer Verification", "required": true}]'::jsonb,
    '{"defaultTrialDays": 90, "autoProvisionDepartments": true, "requirePaymentBeforeProvisioning": false}'::jsonb,
    '{"initialUsageMonths": 3, "renewalPlans": ["4_MONTHS", "8_MONTHS", "12_MONTHS", "LIFETIME"], "baseMonthlyPriceUsd": 199}'::jsonb,
    'Provide your financial governance profile, reporting currency, and authorized finance officer verification.',
    'https://gbs-loan-system.onrender.com', TRUE
  )
ON CONFLICT (product_code) DO NOTHING;

-- Seed initial product_versions
INSERT INTO public.product_versions (gbs_product_id, version_tag, release_notes, is_current)
SELECT id, current_version, 'Initial production release registered in GBS Product Registry', TRUE
FROM public.gbs_products
ON CONFLICT (gbs_product_id, version_tag) DO NOTHING;

-- Seed product_institution_compatibility from supported_institution_types
INSERT INTO public.product_institution_compatibility (gbs_product_id, category_code, is_primary)
SELECT p.id, elem.val, (elem.ord = 1)
FROM public.gbs_products p
CROSS JOIN LATERAL jsonb_array_elements_text(p.supported_institution_types) WITH ORDINALITY AS elem(val, ord)
JOIN public.institution_categories c ON c.code = elem.val
ON CONFLICT (gbs_product_id, category_code) DO NOTHING;

-- -----------------------------------------------------------------------------
-- 9. Make All Newly Created Foreign Keys DEFERRABLE INITIALLY IMMEDIATE
-- -----------------------------------------------------------------------------
DO $$
DECLARE
  r RECORD;
BEGIN
  FOR r IN
    SELECT c.conname, cl.relname AS table_name
    FROM pg_constraint c
    JOIN pg_class cl ON cl.oid = c.conrelid
    JOIN pg_namespace n ON n.oid = cl.relnamespace
    WHERE n.nspname = 'public'
      AND c.contype = 'f'
      AND NOT c.condeferrable
  LOOP
    EXECUTE format(
      'ALTER TABLE public.%I ALTER CONSTRAINT %I DEFERRABLE INITIALLY IMMEDIATE',
      r.table_name, r.conname
    );
  END LOOP;
END $$;
