-- Migration 018: GBS Central Developer Ecosystem — Phase 9 Intrusion Detection, Fraud Monitoring & SOC
-- Strictly additive (cde_* tables only) with DEFERRABLE INITIALLY IMMEDIATE FKs for clean V2 restore.
-- Privacy-by-design: NEVER stores covert webcam images, microphone audio, or biometric templates of suspected intruders.

CREATE TABLE IF NOT EXISTS cde_soc_risk_policies (
  policy_code VARCHAR(48) PRIMARY KEY,
  failed_login_alert_threshold INTEGER NOT NULL DEFAULT 2 CHECK (failed_login_alert_threshold >= 1 AND failed_login_alert_threshold <= 20),
  max_failed_attempts_before_lock INTEGER NOT NULL DEFAULT 5 CHECK (max_failed_attempts_before_lock >= 2 AND max_failed_attempts_before_lock <= 50),
  password_spray_distinct_accounts INTEGER NOT NULL DEFAULT 3 CHECK (password_spray_distinct_accounts >= 2),
  credential_stuffing_window_minutes INTEGER NOT NULL DEFAULT 15 CHECK (credential_stuffing_window_minutes >= 1),
  impossible_travel_kmh INTEGER NOT NULL DEFAULT 900 CHECK (impossible_travel_kmh >= 200),
  auto_revoke_session_risk_score INTEGER NOT NULL DEFAULT 85 CHECK (auto_revoke_session_risk_score >= 50 AND auto_revoke_session_risk_score <= 100),
  covert_surveillance_prohibited BOOLEAN NOT NULL DEFAULT TRUE CHECK (covert_surveillance_prohibited = TRUE),
  early_warning_policy_note TEXT NOT NULL DEFAULT 'Two failed login attempts trigger early security monitoring and notification; they do not automatically establish criminal intent.',
  updated_by UUID REFERENCES cde_developer_identities(id) ON DELETE SET NULL DEFERRABLE INITIALLY IMMEDIATE,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

INSERT INTO cde_soc_risk_policies (policy_code)
VALUES ('GLOBAL_DEFAULT')
ON CONFLICT (policy_code) DO NOTHING;

CREATE TABLE IF NOT EXISTS cde_security_incidents (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  incident_uid VARCHAR(64) NOT NULL UNIQUE,
  registered_system_id UUID REFERENCES cde_registered_systems(id) ON DELETE SET NULL DEFERRABLE INITIALLY IMMEDIATE,
  global_tenant_id UUID REFERENCES cde_global_tenants(id) ON DELETE SET NULL DEFERRABLE INITIALLY IMMEDIATE,
  protected_account_ref VARCHAR(180) NOT NULL,
  event_category VARCHAR(64) NOT NULL CHECK (event_category IN (
    'FAILED_LOGIN_EARLY_WARNING',
    'PASSWORD_SPRAYING',
    'CREDENTIAL_STUFFING',
    'SUSPICIOUS_IP',
    'UNUSUAL_DEVICE',
    'ABNORMAL_LOCATION',
    'IMPOSSIBLE_TRAVEL',
    'OTP_FAILURE',
    'PASSWORD_RESET_ABUSE',
    'PRIVILEGE_ESCALATION',
    'CROSS_TENANT_ACCESS_ATTEMPT',
    'SUSPICIOUS_API_TRAFFIC',
    'SESSION_HIJACKING_INDICATOR',
    'UNAUTHORIZED_ADMIN_OP',
    'PAYMENT_MANIPULATION',
    'LICENSE_TAMPERING',
    'UNAUTHORIZED_CONFIG_CHANGE',
    'INTEGRATION_CREDENTIAL_MISUSE',
    'EMERGENCY_LOCKDOWN'
  )),
  occurred_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  ip_address VARCHAR(64),
  device_info JSONB NOT NULL DEFAULT '{}'::jsonb,
  approx_network_location JSONB NOT NULL DEFAULT '{}'::jsonb,
  risk_score INTEGER NOT NULL DEFAULT 30 CHECK (risk_score >= 0 AND risk_score <= 100),
  severity VARCHAR(16) NOT NULL DEFAULT 'MEDIUM' CHECK (severity IN ('LOW', 'MEDIUM', 'HIGH', 'CRITICAL')),
  detection_reason TEXT NOT NULL,
  security_action VARCHAR(48) NOT NULL DEFAULT 'MONITOR_AND_NOTIFY' CHECK (security_action IN (
    'MONITOR_AND_NOTIFY',
    'RATE_LIMITED',
    'CHALLENGE_REQUIRED',
    'SESSION_REVOKED',
    'ACCOUNT_PROTECTED',
    'INTEGRATION_ISOLATED',
    'EMERGENCY_LOCKDOWN'
  )),
  investigation_status VARCHAR(24) NOT NULL DEFAULT 'OPEN' CHECK (investigation_status IN (
    'OPEN', 'INVESTIGATING', 'CONTAINED', 'RESOLVED', 'FALSE_POSITIVE'
  )),
  assigned_to UUID REFERENCES cde_developer_identities(id) ON DELETE SET NULL DEFERRABLE INITIALLY IMMEDIATE,
  resolution_notes TEXT,
  resolved_by UUID REFERENCES cde_developer_identities(id) ON DELETE SET NULL DEFERRABLE INITIALLY IMMEDIATE,
  resolved_at TIMESTAMPTZ,
  evidence_snapshot JSONB NOT NULL DEFAULT '{}'::jsonb,
  evidence_sha256 VARCHAR(64),
  evidence_preserved_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_cde_soc_incidents_status ON cde_security_incidents(investigation_status, severity, occurred_at DESC);
CREATE INDEX IF NOT EXISTS idx_cde_soc_incidents_sys ON cde_security_incidents(registered_system_id, global_tenant_id, occurred_at DESC);

CREATE TABLE IF NOT EXISTS cde_failed_login_tracker (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  registered_system_id UUID REFERENCES cde_registered_systems(id) ON DELETE SET NULL DEFERRABLE INITIALLY IMMEDIATE,
  global_tenant_id UUID REFERENCES cde_global_tenants(id) ON DELETE SET NULL DEFERRABLE INITIALLY IMMEDIATE,
  protected_account_ref VARCHAR(180) NOT NULL,
  ip_address VARCHAR(64),
  device_fingerprint VARCHAR(180),
  failure_reason VARCHAR(80) NOT NULL DEFAULT 'INVALID_PASSWORD',
  approx_network_location JSONB NOT NULL DEFAULT '{}'::jsonb,
  occurred_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_cde_failed_login_acct ON cde_failed_login_tracker(protected_account_ref, occurred_at DESC);
CREATE INDEX IF NOT EXISTS idx_cde_failed_login_ip ON cde_failed_login_tracker(ip_address, occurred_at DESC);

CREATE TABLE IF NOT EXISTS cde_soc_lockdowns (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  lockdown_uid VARCHAR(64) NOT NULL UNIQUE,
  scope VARCHAR(32) NOT NULL CHECK (scope IN ('GLOBAL_CONTROL_PLANE', 'REGISTERED_SYSTEM', 'GLOBAL_TENANT')),
  registered_system_id UUID REFERENCES cde_registered_systems(id) ON DELETE SET NULL DEFERRABLE INITIALLY IMMEDIATE,
  global_tenant_id UUID REFERENCES cde_global_tenants(id) ON DELETE SET NULL DEFERRABLE INITIALLY IMMEDIATE,
  status VARCHAR(16) NOT NULL DEFAULT 'ACTIVE' CHECK (status IN ('ACTIVE', 'LIFTED')),
  reason TEXT NOT NULL,
  actions_taken JSONB NOT NULL DEFAULT '[]'::jsonb,
  approval_reference UUID REFERENCES cde_dual_approvals(id) ON DELETE SET NULL DEFERRABLE INITIALLY IMMEDIATE,
  initiated_by UUID NOT NULL REFERENCES cde_developer_identities(id) ON DELETE RESTRICT DEFERRABLE INITIALLY IMMEDIATE,
  lifted_by UUID REFERENCES cde_developer_identities(id) ON DELETE SET NULL DEFERRABLE INITIALLY IMMEDIATE,
  lift_note TEXT,
  initiated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  lifted_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_cde_soc_lockdowns_active ON cde_soc_lockdowns(status, scope, initiated_at DESC);
