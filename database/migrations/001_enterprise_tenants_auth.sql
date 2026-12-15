-- =============================================================================
-- Migration 001: Enterprise Multi-Tenant SaaS, Auth, RBAC, Subscriptions & Billing
-- =============================================================================
CREATE EXTENSION IF NOT EXISTS pgcrypto;

-- 1. Subscription Plans (Reference Catalog)
CREATE TABLE subscription_plans (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  plan_code VARCHAR(40) NOT NULL UNIQUE,
  plan_name VARCHAR(120) NOT NULL,
  description TEXT NOT NULL,
  monthly_price_usd NUMERIC(12, 2) NOT NULL CHECK (monthly_price_usd >= 0),
  annual_price_usd NUMERIC(12, 2) NOT NULL CHECK (annual_price_usd >= 0),
  trial_days INTEGER NOT NULL DEFAULT 30 CHECK (trial_days >= 0),
  max_users INTEGER NOT NULL CHECK (max_users > 0),
  max_machines INTEGER NOT NULL CHECK (max_machines > 0),
  heavy_duty_enabled BOOLEAN NOT NULL DEFAULT TRUE,
  live_video_enabled BOOLEAN NOT NULL DEFAULT TRUE,
  features JSONB NOT NULL DEFAULT '[]'::jsonb,
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 2. Tenants (Multi-Tenant Isolation Root)
CREATE TABLE tenants (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_uid VARCHAR(32) NOT NULL UNIQUE,         -- e.g. TEN-2026-000001
  tenant_code VARCHAR(32) NOT NULL UNIQUE,        -- e.g. GBS-ACC-0001
  institution_uid VARCHAR(32) NOT NULL UNIQUE,    -- e.g. INS-2026-000001
  subscription_uid VARCHAR(32) NOT NULL UNIQUE,   -- e.g. SUB-2026-000001
  name VARCHAR(180) NOT NULL,
  status VARCHAR(32) NOT NULL DEFAULT 'PENDING' CHECK (status IN (
    'PENDING',
    'VERIFICATION_REQUIRED',
    'APPROVED',
    'PROVISIONING',
    'ACTIVE_TRIAL',
    'TRIAL_EXPIRING',
    'TRIAL_EXPIRED',
    'ACTIVE_PAID',
    'GRACE_PERIOD',
    'SUSPENDED',
    'LOCKED',
    'CANCELLED',
    'ARCHIVED'
  )),
  is_demo_sandbox BOOLEAN NOT NULL DEFAULT FALSE,
  is_locked BOOLEAN NOT NULL DEFAULT FALSE,
  lock_reason TEXT,
  maintenance_mode BOOLEAN NOT NULL DEFAULT FALSE,
  email_verified BOOLEAN NOT NULL DEFAULT FALSE,
  phone_verified BOOLEAN NOT NULL DEFAULT FALSE,
  approved_by_developer_id UUID,
  approved_at TIMESTAMPTZ,
  provisioned_at TIMESTAMPTZ,
  settings JSONB NOT NULL DEFAULT '{}'::jsonb,
  storage_used_bytes BIGINT NOT NULL DEFAULT 0 CHECK (storage_used_bytes >= 0),
  last_activity_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX idx_tenants_status ON tenants(status);
CREATE INDEX idx_tenants_demo ON tenants(is_demo_sandbox);

-- 3. Institutions (Complete Onboarding Registration Form)
CREATE TABLE institutions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id UUID NOT NULL UNIQUE REFERENCES tenants(id) ON DELETE RESTRICT,
  institution_name VARCHAR(200) NOT NULL,
  institution_type VARCHAR(80) NOT NULL,
  country VARCHAR(100) NOT NULL,
  region VARCHAR(120) NOT NULL,
  city VARCHAR(120) NOT NULL,
  physical_address TEXT NOT NULL,
  gps_latitude NUMERIC(10, 7),
  gps_longitude NUMERIC(10, 7),
  official_email VARCHAR(180) NOT NULL,
  official_phone VARCHAR(40) NOT NULL,
  website VARCHAR(255),
  registration_number VARCHAR(100) NOT NULL,
  business_license_number VARCHAR(100) NOT NULL,
  tax_id_number VARCHAR(100) NOT NULL,
  institution_logo_url TEXT,
  rep_full_name VARCHAR(160) NOT NULL,
  rep_position VARCHAR(100) NOT NULL,
  rep_email VARCHAR(180) NOT NULL,
  rep_phone VARCHAR(40) NOT NULL,
  terms_accepted BOOLEAN NOT NULL CHECK (terms_accepted = TRUE),
  privacy_accepted BOOLEAN NOT NULL CHECK (privacy_accepted = TRUE),
  data_processing_consent BOOLEAN NOT NULL CHECK (data_processing_consent = TRUE),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX idx_institutions_country_region ON institutions(country, region);

-- 4. Departments (Provisioned per Tenant)
CREATE TABLE departments (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id UUID NOT NULL REFERENCES tenants(id) ON DELETE RESTRICT,
  name VARCHAR(120) NOT NULL,
  code VARCHAR(40) NOT NULL,
  description TEXT,
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (tenant_id, code)
);

-- 5. Roles & Permissions (Enterprise RBAC)
CREATE TABLE roles (
  code VARCHAR(40) PRIMARY KEY CHECK (code IN (
    'DEVELOPER',
    'TENANT_ADMIN',
    'MANUFACTURER_TECH',
    'ENGINEER',
    'MECHANIC',
    'OPERATOR',
    'VEHICLE_OWNER'
  )),
  display_name VARCHAR(120) NOT NULL,
  scope VARCHAR(32) NOT NULL CHECK (scope IN ('GLOBAL_CROSS_TENANT', 'SINGLE_TENANT')),
  competence_tier SMALLINT NOT NULL CHECK (competence_tier BETWEEN 0 AND 5),
  is_hidden BOOLEAN NOT NULL DEFAULT FALSE,
  description TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE permissions (
  code VARCHAR(80) PRIMARY KEY,
  module_name VARCHAR(80) NOT NULL,
  description TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE role_permissions (
  role_code VARCHAR(40) NOT NULL REFERENCES roles(code) ON DELETE RESTRICT,
  permission_code VARCHAR(80) NOT NULL REFERENCES permissions(code) ON DELETE RESTRICT,
  PRIMARY KEY (role_code, permission_code)
);

-- 6. Users (Tenant-Scoped Compulsory Role Sign-Up & Admin Approval)
CREATE TABLE users (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id UUID NOT NULL REFERENCES tenants(id) ON DELETE RESTRICT,
  department_id UUID REFERENCES departments(id) ON DELETE SET NULL,
  role_code VARCHAR(40) NOT NULL REFERENCES roles(code) ON DELETE RESTRICT CHECK (role_code <> 'DEVELOPER'),
  full_name VARCHAR(160) NOT NULL,
  email VARCHAR(180) NOT NULL,
  phone VARCHAR(40),
  password_hash TEXT NOT NULL,
  certification_ref VARCHAR(120),
  email_verified BOOLEAN NOT NULL DEFAULT FALSE,
  approval_status VARCHAR(24) NOT NULL DEFAULT 'PENDING_REVIEW' CHECK (approval_status IN ('PENDING_REVIEW', 'APPROVED', 'REJECTED')),
  account_status VARCHAR(24) NOT NULL DEFAULT 'INACTIVE' CHECK (account_status IN ('ACTIVE', 'INACTIVE', 'DISABLED', 'LOCKED')),
  approved_by UUID REFERENCES users(id) ON DELETE SET NULL,
  approved_at TIMESTAMPTZ,
  last_login_at TIMESTAMPTZ,
  failed_login_attempts INTEGER NOT NULL DEFAULT 0 CHECK (failed_login_attempts >= 0),
  locked_until TIMESTAMPTZ,
  profile_metadata JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (tenant_id, email)
);

CREATE INDEX idx_users_tenant_role ON users(tenant_id, role_code);
CREATE INDEX idx_users_tenant_status ON users(tenant_id, account_status, approval_status);

-- 7. User Sessions (Rotatable Refresh Token Store)
CREATE TABLE user_sessions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  tenant_id UUID NOT NULL REFERENCES tenants(id) ON DELETE RESTRICT,
  refresh_token_hash VARCHAR(128) NOT NULL UNIQUE,
  device_fingerprint VARCHAR(160),
  ip_address VARCHAR(64),
  user_agent TEXT,
  expires_at TIMESTAMPTZ NOT NULL,
  revoked_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX idx_user_sessions_user ON user_sessions(user_id, revoked_at);

-- 8. Subscriptions & 13-State Server-Authoritative Countdown Engine
CREATE TABLE subscriptions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id UUID NOT NULL UNIQUE REFERENCES tenants(id) ON DELETE RESTRICT,
  subscription_uid VARCHAR(32) NOT NULL UNIQUE,
  plan_id UUID NOT NULL REFERENCES subscription_plans(id) ON DELETE RESTRICT,
  status VARCHAR(32) NOT NULL DEFAULT 'PENDING' CHECK (status IN (
    'PENDING',
    'VERIFICATION_REQUIRED',
    'APPROVED',
    'PROVISIONING',
    'ACTIVE_TRIAL',
    'TRIAL_EXPIRING',
    'TRIAL_EXPIRED',
    'ACTIVE_PAID',
    'GRACE_PERIOD',
    'SUSPENDED',
    'LOCKED',
    'CANCELLED',
    'ARCHIVED'
  )),
  billing_cycle VARCHAR(16) NOT NULL DEFAULT 'MONTHLY' CHECK (billing_cycle IN ('MONTHLY', 'ANNUAL')),
  trial_start_at TIMESTAMPTZ,
  trial_end_at TIMESTAMPTZ,
  subscription_start_at TIMESTAMPTZ,
  subscription_end_at TIMESTAMPTZ,
  grace_period_end_at TIMESTAMPTZ,
  warning_day14_sent BOOLEAN NOT NULL DEFAULT FALSE,
  warning_day7_sent BOOLEAN NOT NULL DEFAULT FALSE,
  warning_day3_sent BOOLEAN NOT NULL DEFAULT FALSE,
  warning_day1_sent BOOLEAN NOT NULL DEFAULT FALSE,
  auto_renew BOOLEAN NOT NULL DEFAULT FALSE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX idx_subscriptions_status_end ON subscriptions(status, trial_end_at, subscription_end_at);

CREATE TABLE subscription_history (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  subscription_id UUID NOT NULL REFERENCES subscriptions(id) ON DELETE RESTRICT,
  tenant_id UUID NOT NULL REFERENCES tenants(id) ON DELETE RESTRICT,
  previous_status VARCHAR(32),
  new_status VARCHAR(32) NOT NULL,
  changed_by_actor_type VARCHAR(24) NOT NULL CHECK (changed_by_actor_type IN ('DEVELOPER', 'TENANT_ADMIN', 'SYSTEM_SCHEDULER', 'PAYMENT_WEBHOOK')),
  changed_by_actor_id UUID,
  reason TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX idx_sub_history_tenant ON subscription_history(tenant_id, created_at DESC);

-- 9. Invoices & Billing Transactions
CREATE TABLE invoices (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id UUID NOT NULL REFERENCES tenants(id) ON DELETE RESTRICT,
  subscription_id UUID NOT NULL REFERENCES subscriptions(id) ON DELETE RESTRICT,
  invoice_number VARCHAR(48) NOT NULL UNIQUE,
  amount_usd NUMERIC(12, 2) NOT NULL CHECK (amount_usd >= 0),
  currency VARCHAR(8) NOT NULL DEFAULT 'USD',
  status VARCHAR(24) NOT NULL DEFAULT 'UNPAID' CHECK (status IN ('UNPAID', 'PENDING', 'PAID', 'OVERDUE', 'VOID', 'REFUNDED')),
  due_at TIMESTAMPTZ NOT NULL,
  paid_at TIMESTAMPTZ,
  line_items JSONB NOT NULL DEFAULT '[]'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX idx_invoices_tenant_status ON invoices(tenant_id, status);

CREATE TABLE billing_transactions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id UUID NOT NULL REFERENCES tenants(id) ON DELETE RESTRICT,
  invoice_id UUID NOT NULL REFERENCES invoices(id) ON DELETE RESTRICT,
  provider VARCHAR(32) NOT NULL CHECK (provider IN ('stripe', 'paystack', 'manual_verified')),
  external_reference VARCHAR(160),
  amount_usd NUMERIC(12, 2) NOT NULL CHECK (amount_usd >= 0),
  currency VARCHAR(8) NOT NULL DEFAULT 'USD',
  status VARCHAR(24) NOT NULL CHECK (status IN ('INITIATED', 'SUCCEEDED', 'FAILED', 'REFUNDED')),
  gateway_payload JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX idx_billing_tx_tenant ON billing_transactions(tenant_id, created_at DESC);
