-- Migration 019: GBS Central Developer Ecosystem — Phase 10 Global Configurable Pricing Engine & Backend Payment Verification
-- Strictly additive (cde_* tables only) with DEFERRABLE INITIALLY IMMEDIATE FKs for clean V2 restore.

CREATE TABLE IF NOT EXISTS cde_pricing_plans (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  plan_code VARCHAR(80) NOT NULL,
  version_number INTEGER NOT NULL DEFAULT 1 CHECK (version_number >= 1),
  registered_system_id UUID NOT NULL REFERENCES cde_registered_systems(id) ON DELETE RESTRICT DEFERRABLE INITIALLY IMMEDIATE,
  plan_name VARCHAR(180) NOT NULL,
  institution_tier VARCHAR(64) NOT NULL DEFAULT 'STANDARD',
  pricing_model VARCHAR(40) NOT NULL CHECK (pricing_model IN (
    'PER_STUDENT', 'PER_PATIENT', 'PER_FACILITY', 'PER_EMPLOYEE', 'PER_MEMBER',
    'PER_TRANSACTION', 'PER_INSTITUTION', 'FIXED_MONTHLY', 'FIXED_ANNUAL',
    'USAGE_BASED', 'HYBRID', 'ENTERPRISE_AGREEMENT', 'CUSTOM_DEVELOPER_APPROVED'
  )),
  currency VARCHAR(8) NOT NULL DEFAULT 'GHS',
  unit_price NUMERIC(14, 2) NOT NULL DEFAULT 0 CHECK (unit_price >= 0),
  base_fee NUMERIC(14, 2) NOT NULL DEFAULT 0 CHECK (base_fee >= 0),
  billing_cycle VARCHAR(24) NOT NULL DEFAULT 'MONTHLY' CHECK (billing_cycle IN ('MONTHLY', 'ANNUAL', 'PER_TERM', 'USAGE', 'CUSTOM')),
  tax_rate_percent NUMERIC(6, 3) NOT NULL DEFAULT 0 CHECK (tax_rate_percent >= 0 AND tax_rate_percent <= 100),
  discount_rules_json JSONB NOT NULL DEFAULT '[]'::jsonb,
  grace_period_days INTEGER NOT NULL DEFAULT 14 CHECK (grace_period_days >= 0 AND grace_period_days <= 180),
  effective_from TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  effective_to TIMESTAMPTZ,
  status VARCHAR(24) NOT NULL DEFAULT 'DRAFT' CHECK (status IN ('DRAFT', 'PENDING_APPROVAL', 'APPROVED', 'SUPERSEDED', 'ARCHIVED')),
  created_by UUID REFERENCES cde_developer_identities(id) ON DELETE SET NULL DEFERRABLE INITIALLY IMMEDIATE,
  approved_by UUID REFERENCES cde_developer_identities(id) ON DELETE SET NULL DEFERRABLE INITIALLY IMMEDIATE,
  approved_at TIMESTAMPTZ,
  notes TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (plan_code, version_number)
);

CREATE INDEX IF NOT EXISTS idx_cde_pricing_plans_sys ON cde_pricing_plans(registered_system_id, status, effective_from DESC);

-- Immutable per-tenant contractual agreement snapshot: global catalog price edits NEVER silently alter existing agreements
CREATE TABLE IF NOT EXISTS cde_tenant_pricing_agreements (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  agreement_uid VARCHAR(64) NOT NULL UNIQUE,
  global_tenant_id UUID NOT NULL REFERENCES cde_global_tenants(id) ON DELETE RESTRICT DEFERRABLE INITIALLY IMMEDIATE,
  registered_system_id UUID NOT NULL REFERENCES cde_registered_systems(id) ON DELETE RESTRICT DEFERRABLE INITIALLY IMMEDIATE,
  pricing_plan_id UUID NOT NULL REFERENCES cde_pricing_plans(id) ON DELETE RESTRICT DEFERRABLE INITIALLY IMMEDIATE,
  plan_code_snapshot VARCHAR(80) NOT NULL,
  plan_version_snapshot INTEGER NOT NULL,
  pricing_model_snapshot VARCHAR(40) NOT NULL,
  currency_snapshot VARCHAR(8) NOT NULL DEFAULT 'GHS',
  unit_price_snapshot NUMERIC(14, 2) NOT NULL CHECK (unit_price_snapshot >= 0),
  base_fee_snapshot NUMERIC(14, 2) NOT NULL DEFAULT 0 CHECK (base_fee_snapshot >= 0),
  billing_cycle_snapshot VARCHAR(24) NOT NULL DEFAULT 'MONTHLY',
  tax_rate_percent_snapshot NUMERIC(6, 3) NOT NULL DEFAULT 0,
  agreed_discount_percent NUMERIC(6, 3) NOT NULL DEFAULT 0 CHECK (agreed_discount_percent >= 0 AND agreed_discount_percent <= 100),
  grace_period_days_snapshot INTEGER NOT NULL DEFAULT 14,
  contracted_quantity INTEGER NOT NULL DEFAULT 1 CHECK (contracted_quantity >= 1),
  status VARCHAR(24) NOT NULL DEFAULT 'ACTIVE' CHECK (status IN ('ACTIVE', 'PENDING_ACCEPTANCE', 'RENEWED', 'SUSPENDED', 'TERMINATED')),
  effective_from TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  renewal_date TIMESTAMPTZ NOT NULL,
  accepted_by_tenant_at TIMESTAMPTZ,
  approved_by UUID REFERENCES cde_developer_identities(id) ON DELETE SET NULL DEFERRABLE INITIALLY IMMEDIATE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_cde_agreements_tenant ON cde_tenant_pricing_agreements(global_tenant_id, status);

CREATE TABLE IF NOT EXISTS cde_global_invoices (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  invoice_number VARCHAR(64) NOT NULL UNIQUE,
  agreement_id UUID NOT NULL REFERENCES cde_tenant_pricing_agreements(id) ON DELETE RESTRICT DEFERRABLE INITIALLY IMMEDIATE,
  global_tenant_id UUID NOT NULL REFERENCES cde_global_tenants(id) ON DELETE RESTRICT DEFERRABLE INITIALLY IMMEDIATE,
  registered_system_id UUID NOT NULL REFERENCES cde_registered_systems(id) ON DELETE RESTRICT DEFERRABLE INITIALLY IMMEDIATE,
  billing_cycle VARCHAR(24) NOT NULL DEFAULT 'MONTHLY',
  quantity INTEGER NOT NULL DEFAULT 1 CHECK (quantity >= 1),
  unit_price NUMERIC(14, 2) NOT NULL,
  base_fee NUMERIC(14, 2) NOT NULL DEFAULT 0,
  subtotal NUMERIC(14, 2) NOT NULL,
  discount_amount NUMERIC(14, 2) NOT NULL DEFAULT 0,
  tax_amount NUMERIC(14, 2) NOT NULL DEFAULT 0,
  total_amount NUMERIC(14, 2) NOT NULL CHECK (total_amount >= 0),
  amount_paid NUMERIC(14, 2) NOT NULL DEFAULT 0 CHECK (amount_paid >= 0),
  outstanding_balance NUMERIC(14, 2) NOT NULL CHECK (outstanding_balance >= 0),
  currency VARCHAR(8) NOT NULL DEFAULT 'GHS',
  due_date TIMESTAMPTZ NOT NULL,
  grace_until TIMESTAMPTZ NOT NULL,
  status VARCHAR(24) NOT NULL DEFAULT 'ISSUED' CHECK (status IN (
    'ISSUED', 'PARTIALLY_PAID', 'PAID', 'GRACE_PERIOD', 'OVERDUE', 'SUSPENDED', 'VOID'
  )),
  paid_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_cde_invoices_tenant ON cde_global_invoices(global_tenant_id, status, due_date);

-- Strictly separates Initiation -> Provider Confirmation -> Invoice Settlement -> Subscription Activation
CREATE TABLE IF NOT EXISTS cde_payment_transactions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  transaction_uid VARCHAR(64) NOT NULL UNIQUE,
  invoice_id UUID NOT NULL REFERENCES cde_global_invoices(id) ON DELETE RESTRICT DEFERRABLE INITIALLY IMMEDIATE,
  global_tenant_id UUID NOT NULL REFERENCES cde_global_tenants(id) ON DELETE RESTRICT DEFERRABLE INITIALLY IMMEDIATE,
  registered_system_id UUID NOT NULL REFERENCES cde_registered_systems(id) ON DELETE RESTRICT DEFERRABLE INITIALLY IMMEDIATE,
  provider_code VARCHAR(40) NOT NULL CHECK (provider_code IN (
    'GHANA_MOMO', 'BANK_TRANSFER', 'PAYSTACK', 'INTERNATIONAL_GATEWAY', 'REGIONAL_PROVIDER'
  )),
  merchant_account_id VARCHAR(120) NOT NULL,
  provider_tx_ref VARCHAR(160) UNIQUE,
  idempotency_key VARCHAR(128) NOT NULL UNIQUE,
  expected_amount NUMERIC(14, 2) NOT NULL CHECK (expected_amount > 0),
  confirmed_amount NUMERIC(14, 2),
  currency VARCHAR(8) NOT NULL DEFAULT 'GHS',
  stage_status VARCHAR(32) NOT NULL DEFAULT 'INITIATED' CHECK (stage_status IN (
    'INITIATED', 'PROVIDER_CONFIRMED', 'SETTLED', 'ACTIVATED', 'REJECTED', 'FAILED'
  )),
  webhook_signature_verified BOOLEAN NOT NULL DEFAULT FALSE,
  verification_checks_json JSONB NOT NULL DEFAULT '{}'::jsonb,
  rejection_reason TEXT,
  provider_confirmed_at TIMESTAMPTZ,
  settled_at TIMESTAMPTZ,
  activated_at TIMESTAMPTZ,
  initiated_by UUID REFERENCES cde_developer_identities(id) ON DELETE SET NULL DEFERRABLE INITIALLY IMMEDIATE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_cde_payments_invoice ON cde_payment_transactions(invoice_id, stage_status);

CREATE TABLE IF NOT EXISTS cde_payment_receipts (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  receipt_number VARCHAR(64) NOT NULL UNIQUE,
  transaction_id UUID NOT NULL UNIQUE REFERENCES cde_payment_transactions(id) ON DELETE RESTRICT DEFERRABLE INITIALLY IMMEDIATE,
  invoice_id UUID NOT NULL REFERENCES cde_global_invoices(id) ON DELETE RESTRICT DEFERRABLE INITIALLY IMMEDIATE,
  global_tenant_id UUID NOT NULL REFERENCES cde_global_tenants(id) ON DELETE RESTRICT DEFERRABLE INITIALLY IMMEDIATE,
  amount_settled NUMERIC(14, 2) NOT NULL,
  currency VARCHAR(8) NOT NULL,
  provider_code VARCHAR(40) NOT NULL,
  provider_tx_ref VARCHAR(160) NOT NULL,
  receipt_sha256 VARCHAR(64) NOT NULL,
  issued_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- Seed official baseline editable pricing structures across GBS products (preserving JHS GH₵5, SHS GH₵10, University GH₵20)
INSERT INTO cde_pricing_plans
  (plan_code, version_number, registered_system_id, plan_name, institution_tier, pricing_model, currency, unit_price, base_fee, billing_cycle, tax_rate_percent, grace_period_days, status, approved_at, notes)
SELECT
  v.plan_code, 1, s.id, v.plan_name, v.tier, v.model, v.currency, v.unit_price, v.base_fee, v.cycle, v.tax_pct, v.grace_days, 'APPROVED', NOW(), v.notes
FROM (
  VALUES
    ('gbs-nsms', 'NSMS_JHS_PER_STUDENT', 'GBS NSMS — JHS Per-Student Plan (GH₵5/student)', 'JHS', 'PER_STUDENT', 'GHS', 5.00, 0.00, 'PER_TERM', 0.00, 14, 'Editable official GBS school JHS baseline pricing'),
    ('gbs-nsms', 'NSMS_SHS_PER_STUDENT', 'GBS NSMS — SHS Per-Student Plan (GH₵10/student)', 'SHS', 'PER_STUDENT', 'GHS', 10.00, 0.00, 'PER_TERM', 0.00, 14, 'Editable official GBS school SHS baseline pricing'),
    ('gbs-nsms', 'NSMS_UNIVERSITY_PER_STUDENT', 'GBS NSMS — University Per-Student Plan (GH₵20/student)', 'UNIVERSITY', 'PER_STUDENT', 'GHS', 20.00, 0.00, 'PER_TERM', 0.00, 21, 'Editable official GBS university baseline pricing'),
    ('gbs-hospital-system', 'HOSPITAL_PER_FACILITY_HYBRID', 'GBS Hospital — Facility + Per-Patient Hybrid Plan', 'HOSPITAL', 'HYBRID', 'GHS', 2.50, 1200.00, 'MONTHLY', 0.00, 14, 'Base facility fee + per-active-patient hybrid pricing'),
    ('gbs-exam-system', 'EXAM_PER_CANDIDATE', 'GBS Examination — Per-Candidate Assessment Plan', 'EXAM_BODY', 'PER_STUDENT', 'GHS', 8.00, 300.00, 'CUSTOM', 0.00, 14, 'Per registered examination candidate pricing'),
    ('gbs-loan-system', 'LOAN_PER_INSTITUTION_TX', 'GBS Loan Management — Institution + Transaction Hybrid', 'FINANCIAL_INSTITUTION', 'HYBRID', 'GHS', 1.50, 1500.00, 'MONTHLY', 0.00, 10, 'Monthly license + per-disbursed-loan transaction fee'),
    ('gbs-real-estate', 'REAL_ESTATE_FIXED_MONTHLY', 'GBS Real Estate — Agency Fixed Monthly Plan', 'AGENCY', 'FIXED_MONTHLY', 'GHS', 0.00, 950.00, 'MONTHLY', 0.00, 14, 'Fixed monthly agency subscription'),
    ('gbs-motor-vehicle-system', 'UIMDES_WORKSHOP_STANDARD', 'GBS UIMDES — Automotive Workshop Monthly Plan', 'WORKSHOP', 'FIXED_MONTHLY', 'GHS', 0.00, 650.00, 'MONTHLY', 0.00, 14, 'Standard diagnostic workshop subscription'),
    ('gbs-network-security', 'NETSEC_ENTERPRISE_ANNUAL', 'GBS Network Security — Enterprise Annual Agreement', 'ENTERPRISE', 'ENTERPRISE_AGREEMENT', 'USD', 0.00, 4800.00, 'ANNUAL', 0.00, 30, 'Enterprise annual security operations agreement')
) AS v(sys_code, plan_code, plan_name, tier, model, currency, unit_price, base_fee, cycle, tax_pct, grace_days, notes)
JOIN cde_registered_systems s ON s.system_id = v.sys_code
ON CONFLICT (plan_code, version_number) DO NOTHING;
