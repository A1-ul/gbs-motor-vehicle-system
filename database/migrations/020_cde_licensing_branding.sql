-- Migration 020: GBS Central Developer Ecosystem — Phase 11 Central License Issuance, Digital Signature Verification & Tenant Branding
-- Strictly additive (cde_* tables only) with DEFERRABLE INITIALLY IMMEDIATE FKs for clean V2 restore.

CREATE TABLE IF NOT EXISTS cde_digital_licenses (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  license_uid VARCHAR(64) NOT NULL UNIQUE,
  registered_system_id UUID NOT NULL REFERENCES cde_registered_systems(id) ON DELETE RESTRICT DEFERRABLE INITIALLY IMMEDIATE,
  global_tenant_id UUID NOT NULL REFERENCES cde_global_tenants(id) ON DELETE RESTRICT DEFERRABLE INITIALLY IMMEDIATE,
  official_organization_name VARCHAR(200) NOT NULL,
  approved_logo_url TEXT,
  country VARCHAR(80) NOT NULL DEFAULT 'Ghana',
  license_type VARCHAR(32) NOT NULL DEFAULT 'STANDARD' CHECK (license_type IN (
    'TRIAL', 'STANDARD', 'PROFESSIONAL', 'ENTERPRISE', 'LIFETIME', 'CUSTOM'
  )),
  permitted_features JSONB NOT NULL DEFAULT '[]'::jsonb,
  subscription_reference VARCHAR(120),
  license_status VARCHAR(24) NOT NULL DEFAULT 'ACTIVE' CHECK (license_status IN (
    'ACTIVE', 'SUSPENDED', 'EXPIRED', 'REVOKED', 'SUPERSEDED'
  )),
  issued_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  expires_at TIMESTAMPTZ NOT NULL,
  canonical_payload_json JSONB NOT NULL DEFAULT '{}'::jsonb,
  digital_signature VARCHAR(128) NOT NULL,
  signature_algorithm VARCHAR(32) NOT NULL DEFAULT 'HMAC-SHA256',
  verification_key_version VARCHAR(32) NOT NULL DEFAULT 'v1',
  gbs_attribution_text VARCHAR(200) NOT NULL DEFAULT 'Licensed & Powered by GBS Company of Management Systems',
  issued_by UUID REFERENCES cde_developer_identities(id) ON DELETE SET NULL DEFERRABLE INITIALLY IMMEDIATE,
  revoked_by UUID REFERENCES cde_developer_identities(id) ON DELETE SET NULL DEFERRABLE INITIALLY IMMEDIATE,
  revoked_at TIMESTAMPTZ,
  revocation_reason TEXT,
  approval_reference UUID REFERENCES cde_dual_approvals(id) ON DELETE SET NULL DEFERRABLE INITIALLY IMMEDIATE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_cde_licenses_tenant ON cde_digital_licenses(global_tenant_id, license_status, expires_at DESC);

CREATE TABLE IF NOT EXISTS cde_tenant_branding_profiles (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  global_tenant_id UUID NOT NULL UNIQUE REFERENCES cde_global_tenants(id) ON DELETE CASCADE DEFERRABLE INITIALLY IMMEDIATE,
  registered_system_id UUID NOT NULL REFERENCES cde_registered_systems(id) ON DELETE RESTRICT DEFERRABLE INITIALLY IMMEDIATE,
  institution_name VARCHAR(200) NOT NULL,
  normalized_name_key VARCHAR(200) NOT NULL,
  logo_url TEXT,
  logo_sha256 VARCHAR(64),
  brand_colors_json JSONB NOT NULL DEFAULT '{"primary":"#6B0D18","secondary":"#C89B3C","accent":"#F3CB6E"}'::jsonb,
  document_branding_json JSONB NOT NULL DEFAULT '{}'::jsonb,
  login_page_branding_json JSONB NOT NULL DEFAULT '{}'::jsonb,
  official_report_branding_json JSONB NOT NULL DEFAULT '{}'::jsonb,
  gbs_attribution_preserved BOOLEAN NOT NULL DEFAULT TRUE CHECK (gbs_attribution_preserved = TRUE),
  gbs_attribution_text VARCHAR(200) NOT NULL DEFAULT 'Powered by GBS Company of Management Systems',
  approved_by UUID REFERENCES cde_developer_identities(id) ON DELETE SET NULL DEFERRABLE INITIALLY IMMEDIATE,
  approved_at TIMESTAMPTZ,
  version_number INTEGER NOT NULL DEFAULT 1,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_cde_branding_norm_name ON cde_tenant_branding_profiles(normalized_name_key);

CREATE TABLE IF NOT EXISTS cde_tenant_branding_requests (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  request_uid VARCHAR(64) NOT NULL UNIQUE,
  global_tenant_id UUID NOT NULL REFERENCES cde_global_tenants(id) ON DELETE CASCADE DEFERRABLE INITIALLY IMMEDIATE,
  registered_system_id UUID NOT NULL REFERENCES cde_registered_systems(id) ON DELETE RESTRICT DEFERRABLE INITIALLY IMMEDIATE,
  requested_institution_name VARCHAR(200) NOT NULL,
  normalized_name_key VARCHAR(200) NOT NULL,
  requested_logo_url TEXT,
  requested_logo_sha256 VARCHAR(64),
  brand_colors_json JSONB NOT NULL DEFAULT '{}'::jsonb,
  document_branding_json JSONB NOT NULL DEFAULT '{}'::jsonb,
  login_page_branding_json JSONB NOT NULL DEFAULT '{}'::jsonb,
  official_report_branding_json JSONB NOT NULL DEFAULT '{}'::jsonb,
  gbs_attribution_preserved BOOLEAN NOT NULL DEFAULT TRUE CHECK (gbs_attribution_preserved = TRUE),
  status VARCHAR(32) NOT NULL DEFAULT 'PENDING_APPROVAL' CHECK (status IN (
    'PENDING_APPROVAL', 'APPROVED', 'CORRECTIONS_REQUESTED', 'REJECTED'
  )),
  submitted_by_email VARCHAR(180),
  reviewed_by UUID REFERENCES cde_developer_identities(id) ON DELETE SET NULL DEFERRABLE INITIALLY IMMEDIATE,
  review_note TEXT,
  reviewed_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_cde_branding_req_tenant ON cde_tenant_branding_requests(global_tenant_id, status, created_at DESC);
