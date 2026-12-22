-- Migration 016: GBS Central Developer Ecosystem (Layer A) — Identity, Auth, Roles, Sessions & Recovery
-- Strictly additive (cde_* tables only). Existing 001-015 operational tables are NEVER modified.

CREATE TABLE IF NOT EXISTS cde_developer_roles (
  role_code VARCHAR(40) PRIMARY KEY,
  display_name VARCHAR(100) NOT NULL,
  description TEXT NOT NULL,
  permissions JSONB NOT NULL DEFAULT '[]'::jsonb,
  can_approve_dual_control BOOLEAN NOT NULL DEFAULT FALSE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

INSERT INTO cde_developer_roles (role_code, display_name, description, permissions, can_approve_dual_control)
VALUES
  (
    'DEVELOPER_OWNER',
    'Developer Owner',
    'Ultimate platform owner with full governance, dual-approval authority, system registration, and emergency command rights.',
    '["*"]'::jsonb,
    TRUE
  ),
  (
    'SECURITY_ADMIN',
    'Security Administrator',
    'Governs intrusion detection, incident response, session revocation, MFA/passkey policy, and emergency lockdown.',
    '["soc:read","soc:investigate","soc:lockdown","sessions:revoke","audit:read","commands:security"]'::jsonb,
    TRUE
  ),
  (
    'SYSTEM_ADMIN',
    'System Administrator',
    'Manages system registry, tenant lifecycle commands, health monitoring, backups, and controlled deployments.',
    '["systems:manage","tenants:manage","commands:lifecycle","monitoring:read","backups:manage","deployments:read"]'::jsonb,
    FALSE
  ),
  (
    'BILLING_ADMIN',
    'Billing Administrator',
    'Manages global pricing catalogs, payment verification, subscriptions, licenses, and currency exchange rates.',
    '["pricing:manage","payments:verify","subscriptions:manage","licenses:manage","currency:manage"]'::jsonb,
    FALSE
  ),
  (
    'AUDITOR',
    'Compliance Auditor',
    'Read-only access to tamper-evident audit trails, compliance exports, security incidents, and deployment logs.',
    '["audit:read","audit:export","soc:read","monitoring:read","deployments:read"]'::jsonb,
    FALSE
  )
ON CONFLICT (role_code) DO NOTHING;

CREATE TABLE IF NOT EXISTS cde_developer_identities (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  legacy_developer_account_id UUID REFERENCES developer_accounts(id) ON DELETE SET NULL DEFERRABLE INITIALLY IMMEDIATE,
  email VARCHAR(180) NOT NULL UNIQUE,
  full_name VARCHAR(160) NOT NULL,
  role_code VARCHAR(40) NOT NULL REFERENCES cde_developer_roles(role_code) ON UPDATE CASCADE DEFERRABLE INITIALLY IMMEDIATE,
  password_hash TEXT NOT NULL,
  password_algo VARCHAR(32) NOT NULL DEFAULT 'argon2id',
  totp_secret_encrypted TEXT,
  mfa_enabled BOOLEAN NOT NULL DEFAULT TRUE,
  google_sub VARCHAR(160) UNIQUE,
  google_email_allowlisted BOOLEAN NOT NULL DEFAULT FALSE,
  account_status VARCHAR(24) NOT NULL DEFAULT 'ACTIVE'
    CHECK (account_status IN ('ACTIVE', 'LOCKED', 'SUSPENDED', 'REVOKED')),
  failed_login_attempts INTEGER NOT NULL DEFAULT 0,
  locked_until TIMESTAMPTZ,
  last_login_at TIMESTAMPTZ,
  created_by UUID REFERENCES cde_developer_identities(id) ON DELETE SET NULL DEFERRABLE INITIALLY IMMEDIATE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_cde_dev_identities_role ON cde_developer_identities(role_code, account_status);

CREATE TABLE IF NOT EXISTS cde_developer_sessions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  identity_id UUID NOT NULL REFERENCES cde_developer_identities(id) ON DELETE CASCADE DEFERRABLE INITIALLY IMMEDIATE,
  token_family_id UUID NOT NULL,
  refresh_token_hash VARCHAR(128) NOT NULL UNIQUE,
  device_fingerprint VARCHAR(180) NOT NULL,
  device_label VARCHAR(160),
  ip_address VARCHAR(64),
  user_agent TEXT,
  camera_verified BOOLEAN NOT NULL DEFAULT FALSE,
  passkey_verified BOOLEAN NOT NULL DEFAULT FALSE,
  mfa_verified BOOLEAN NOT NULL DEFAULT FALSE,
  risk_score INTEGER NOT NULL DEFAULT 0,
  last_reauth_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  expires_at TIMESTAMPTZ NOT NULL,
  revoked_at TIMESTAMPTZ,
  revoke_reason VARCHAR(160),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_cde_dev_sessions_identity ON cde_developer_sessions(identity_id, revoked_at, expires_at);
CREATE INDEX IF NOT EXISTS idx_cde_dev_sessions_family ON cde_developer_sessions(token_family_id);

-- Stores ONLY ephemeral quality receipts & consent metadata; NEVER stores raw face photos or biometric templates
CREATE TABLE IF NOT EXISTS cde_camera_verifications (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  identity_id UUID NOT NULL REFERENCES cde_developer_identities(id) ON DELETE CASCADE DEFERRABLE INITIALLY IMMEDIATE,
  verdict VARCHAR(40) NOT NULL CHECK (verdict IN ('IMAGE_QUALITY_ACCEPTED', 'IMAGE_UNCLEAR_PLEASE_RETAKE')),
  quality_score NUMERIC(5,2) NOT NULL DEFAULT 0,
  checks_json JSONB NOT NULL DEFAULT '{}'::jsonb,
  consent_recorded BOOLEAN NOT NULL DEFAULT FALSE,
  verification_token_hash VARCHAR(128),
  consumed_at TIMESTAMPTZ,
  expires_at TIMESTAMPTZ NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_cde_cam_verif_identity ON cde_camera_verifications(identity_id, created_at DESC);

CREATE TABLE IF NOT EXISTS cde_webauthn_credentials (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  identity_id UUID NOT NULL REFERENCES cde_developer_identities(id) ON DELETE CASCADE DEFERRABLE INITIALLY IMMEDIATE,
  credential_id TEXT NOT NULL UNIQUE,
  public_key_spki TEXT NOT NULL,
  device_name VARCHAR(160) NOT NULL,
  transports JSONB NOT NULL DEFAULT '[]'::jsonb,
  sign_count BIGINT NOT NULL DEFAULT 0,
  is_hardware_key BOOLEAN NOT NULL DEFAULT FALSE,
  revoked_at TIMESTAMPTZ,
  last_used_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS cde_google_oauth_connections (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  identity_id UUID NOT NULL REFERENCES cde_developer_identities(id) ON DELETE CASCADE DEFERRABLE INITIALLY IMMEDIATE,
  purpose VARCHAR(32) NOT NULL CHECK (purpose IN ('GOOGLE_SIGN_IN', 'GMAIL_ALERTS')),
  google_email VARCHAR(180) NOT NULL,
  scopes JSONB NOT NULL DEFAULT '[]'::jsonb,
  refresh_token_encrypted TEXT,
  status VARCHAR(24) NOT NULL DEFAULT 'ACTIVE' CHECK (status IN ('ACTIVE', 'REVOKED')),
  revoked_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (identity_id, purpose)
);

CREATE TABLE IF NOT EXISTS cde_recovery_codes (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  identity_id UUID NOT NULL REFERENCES cde_developer_identities(id) ON DELETE CASCADE DEFERRABLE INITIALLY IMMEDIATE,
  code_hash VARCHAR(128) NOT NULL UNIQUE,
  used_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_cde_recovery_codes_identity ON cde_recovery_codes(identity_id, used_at);

CREATE TABLE IF NOT EXISTS cde_dual_approvals (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  requester_id UUID NOT NULL REFERENCES cde_developer_identities(id) ON DELETE CASCADE DEFERRABLE INITIALLY IMMEDIATE,
  approver_id UUID REFERENCES cde_developer_identities(id) ON DELETE SET NULL DEFERRABLE INITIALLY IMMEDIATE,
  operation_code VARCHAR(80) NOT NULL,
  target_system_id VARCHAR(120),
  target_tenant_id UUID,
  payload_hash VARCHAR(128) NOT NULL,
  reason TEXT NOT NULL,
  status VARCHAR(24) NOT NULL DEFAULT 'PENDING'
    CHECK (status IN ('PENDING', 'APPROVED', 'REJECTED', 'EXPIRED', 'CONSUMED')),
  decision_note TEXT,
  expires_at TIMESTAMPTZ NOT NULL,
  decided_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CHECK (approver_id IS NULL OR approver_id <> requester_id)
);

CREATE TABLE IF NOT EXISTS cde_managed_secrets_meta (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  secret_name VARCHAR(120) NOT NULL UNIQUE,
  category VARCHAR(48) NOT NULL,
  storage_provider VARCHAR(64) NOT NULL DEFAULT 'RUNTIME_ENV_VAULT',
  rotation_interval_days INTEGER NOT NULL DEFAULT 90,
  last_rotated_at TIMESTAMPTZ,
  next_rotation_due_at TIMESTAMPTZ,
  rotated_by UUID REFERENCES cde_developer_identities(id) ON DELETE SET NULL DEFERRABLE INITIALLY IMMEDIATE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
