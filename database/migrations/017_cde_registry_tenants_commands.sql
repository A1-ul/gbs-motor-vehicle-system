-- Migration 017: GBS Central Developer Ecosystem — System Registry, Global Tenants & Signed Commands
-- Strictly additive (cde_* tables only) with DEFERRABLE INITIALLY IMMEDIATE FKs for clean V2 restore.

CREATE TABLE IF NOT EXISTS cde_registered_systems (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  system_id VARCHAR(80) NOT NULL UNIQUE,
  system_name VARCHAR(160) NOT NULL,
  product_category VARCHAR(64) NOT NULL,
  repository_url TEXT,
  live_base_url TEXT,
  health_endpoint_path VARCHAR(160) NOT NULL DEFAULT '/api/v1/health',
  api_version VARCHAR(24) NOT NULL DEFAULT 'v1',
  supported_commands JSONB NOT NULL DEFAULT '["LOCK","UNLOCK","SUSPEND","REACTIVATE","RENEW","CHANGE_LICENSE","REVOKE_LICENSE","REQUEST_MAINTENANCE","REVOKE_SESSION"]'::jsonb,
  capabilities JSONB NOT NULL DEFAULT '{"tenantMapping":true,"securityReporting":true,"auditIntegration":true,"licenseIntegration":true,"pricingIntegration":true}'::jsonb,
  verification_status VARCHAR(32) NOT NULL DEFAULT 'PENDING_VERIFICATION'
    CHECK (verification_status IN ('PENDING_VERIFICATION', 'TECHNICAL_VERIFIED', 'SECURITY_VERIFIED', 'ACTIVE_PRODUCTION', 'SUSPENDED', 'DECOMMISSIONED')),
  technical_verified_at TIMESTAMPTZ,
  security_verified_at TIMESTAMPTZ,
  approved_by UUID REFERENCES cde_developer_identities(id) ON DELETE SET NULL DEFERRABLE INITIALLY IMMEDIATE,
  approved_at TIMESTAMPTZ,
  last_health_status VARCHAR(32) NOT NULL DEFAULT 'NOT_CHECKED',
  last_health_checked_at TIMESTAMPTZ,
  created_by UUID REFERENCES cde_developer_identities(id) ON DELETE SET NULL DEFERRABLE INITIALLY IMMEDIATE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_cde_reg_systems_status ON cde_registered_systems(verification_status, product_category);

CREATE TABLE IF NOT EXISTS cde_system_credentials (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  registered_system_id UUID NOT NULL REFERENCES cde_registered_systems(id) ON DELETE CASCADE DEFERRABLE INITIALLY IMMEDIATE,
  service_identity VARCHAR(120) NOT NULL UNIQUE,
  key_id VARCHAR(64) NOT NULL UNIQUE,
  signing_secret_encrypted TEXT NOT NULL,
  secret_hash VARCHAR(128) NOT NULL,
  status VARCHAR(24) NOT NULL DEFAULT 'ACTIVE' CHECK (status IN ('ACTIVE', 'ROTATED', 'REVOKED')),
  expires_at TIMESTAMPTZ,
  last_used_at TIMESTAMPTZ,
  rotated_at TIMESTAMPTZ,
  revoked_at TIMESTAMPTZ,
  created_by UUID REFERENCES cde_developer_identities(id) ON DELETE SET NULL DEFERRABLE INITIALLY IMMEDIATE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_cde_sys_creds_system ON cde_system_credentials(registered_system_id, status);

CREATE TABLE IF NOT EXISTS cde_global_tenants (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  registered_system_id UUID NOT NULL REFERENCES cde_registered_systems(id) ON DELETE RESTRICT DEFERRABLE INITIALLY IMMEDIATE,
  external_tenant_id VARCHAR(120),
  tenant_code VARCHAR(80) NOT NULL UNIQUE,
  organization_name VARCHAR(200) NOT NULL,
  organization_category VARCHAR(80) NOT NULL DEFAULT 'AUTOMOTIVE_WORKSHOP',
  country VARCHAR(80) NOT NULL DEFAULT 'Ghana',
  region VARCHAR(120),
  city VARCHAR(120),
  registered_address TEXT,
  latitude NUMERIC(10, 7),
  longitude NUMERIC(10, 7),
  location_consent_mode VARCHAR(32) NOT NULL DEFAULT 'MANUAL_ENTRY'
    CHECK (location_consent_mode IN ('EXPLICIT_GPS', 'MANUAL_ENTRY')),
  admin_full_name VARCHAR(160) NOT NULL,
  admin_email VARCHAR(180) NOT NULL,
  admin_phone VARCHAR(48),
  onboarding_status VARCHAR(32) NOT NULL DEFAULT 'PENDING_APPROVAL'
    CHECK (onboarding_status IN (
      'PENDING_APPROVAL', 'CORRECTIONS_REQUESTED', 'APPROVED_AWAITING_PAYMENT',
      'ACTIVE', 'LOCKED', 'SUSPENDED', 'EXPIRED', 'REJECTED', 'DELETION_PENDING', 'DELETED'
    )),
  license_status VARCHAR(32) NOT NULL DEFAULT 'NOT_ISSUED',
  subscription_status VARCHAR(32) NOT NULL DEFAULT 'PENDING',
  local_entitlement_valid_until TIMESTAMPTZ,
  documents_json JSONB NOT NULL DEFAULT '[]'::jsonb,
  approved_by UUID REFERENCES cde_developer_identities(id) ON DELETE SET NULL DEFERRABLE INITIALLY IMMEDIATE,
  approved_at TIMESTAMPTZ,
  rejection_reason TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_cde_global_tenants_sys_status ON cde_global_tenants(registered_system_id, onboarding_status);

CREATE TABLE IF NOT EXISTS cde_signed_commands (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  command_uid VARCHAR(80) NOT NULL UNIQUE,
  developer_id UUID NOT NULL REFERENCES cde_developer_identities(id) ON DELETE RESTRICT DEFERRABLE INITIALLY IMMEDIATE,
  registered_system_id UUID NOT NULL REFERENCES cde_registered_systems(id) ON DELETE RESTRICT DEFERRABLE INITIALLY IMMEDIATE,
  global_tenant_id UUID REFERENCES cde_global_tenants(id) ON DELETE SET NULL DEFERRABLE INITIALLY IMMEDIATE,
  operation VARCHAR(48) NOT NULL,
  permission_scope VARCHAR(80) NOT NULL,
  payload JSONB NOT NULL DEFAULT '{}'::jsonb,
  previous_state VARCHAR(40),
  new_state VARCHAR(40),
  issued_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  expires_at TIMESTAMPTZ NOT NULL,
  nonce VARCHAR(128) NOT NULL UNIQUE,
  idempotency_key VARCHAR(128) NOT NULL UNIQUE,
  approval_reference UUID REFERENCES cde_dual_approvals(id) ON DELETE SET NULL DEFERRABLE INITIALLY IMMEDIATE,
  digital_signature VARCHAR(128) NOT NULL,
  execution_status VARCHAR(24) NOT NULL DEFAULT 'ISSUED'
    CHECK (execution_status IN ('ISSUED', 'DELIVERED', 'EXECUTED', 'REJECTED', 'FAILED', 'EXPIRED')),
  execution_result JSONB NOT NULL DEFAULT '{}'::jsonb,
  error_details TEXT,
  executed_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_cde_commands_tenant ON cde_signed_commands(global_tenant_id, created_at DESC);

CREATE TABLE IF NOT EXISTS cde_command_nonces (
  nonce VARCHAR(128) PRIMARY KEY,
  registered_system_id UUID NOT NULL REFERENCES cde_registered_systems(id) ON DELETE CASCADE DEFERRABLE INITIALLY IMMEDIATE,
  command_uid VARCHAR(80) NOT NULL,
  consumed_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  expires_at TIMESTAMPTZ NOT NULL
);

-- Seed core GBS ecosystem product catalog entries (zero automatic production trust until verified)
INSERT INTO cde_registered_systems
  (system_id, system_name, product_category, repository_url, live_base_url, verification_status)
VALUES
  ('gbs-motor-vehicle-system', 'GBS Motor Vehicle System (UIMDES)', 'AUTOMOTIVE_ENGINEERING', 'https://github.com/A1-ul/gbs-motor-vehicle-system', 'https://gbs-motor-vehicle-system.onrender.com', 'TECHNICAL_VERIFIED'),
  ('gbs-nsms', 'GBS School Management System (NSMS)', 'EDUCATION', NULL, 'https://gbs-nsms.onrender.com', 'PENDING_VERIFICATION'),
  ('gbs-hospital-system', 'GBS Hospital Management System', 'HEALTHCARE', NULL, 'https://gbs-hospital-system.onrender.com', 'PENDING_VERIFICATION'),
  ('gbs-exam-system', 'GBS Examination System', 'EDUCATION_ASSESSMENT', NULL, NULL, 'PENDING_VERIFICATION'),
  ('gbs-loan-system', 'GBS Loan Management System', 'FINANCIAL_SERVICES', NULL, 'https://gbs-loan-system.onrender.com', 'PENDING_VERIFICATION'),
  ('gbs-network-security', 'GBS Network Security Monitoring System', 'CYBERSECURITY', NULL, NULL, 'PENDING_VERIFICATION'),
  ('gbs-real-estate', 'GBS Real Estate Management System', 'PROPERTY_MANAGEMENT', NULL, NULL, 'PENDING_VERIFICATION')
ON CONFLICT (system_id) DO NOTHING;
