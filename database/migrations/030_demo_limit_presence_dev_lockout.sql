-- Migration 030: Demo 10-Entry Trial Limit, Live Online Presence, and 30-Minute Developer Login Lockout + Intrusion Capture
BEGIN;

ALTER TABLE tenants
  ADD COLUMN IF NOT EXISTS demo_trial_entries_used INTEGER NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS demo_trial_entries_limit INTEGER NOT NULL DEFAULT 10;

ALTER TABLE users
  ADD COLUMN IF NOT EXISTS last_seen_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS online_status VARCHAR(24) NOT NULL DEFAULT 'OFFLINE';

ALTER TABLE developer_accounts
  ADD COLUMN IF NOT EXISTS last_seen_at TIMESTAMPTZ;

CREATE TABLE IF NOT EXISTS developer_login_lockouts (
  id SERIAL PRIMARY KEY,
  lock_key VARCHAR(255) NOT NULL UNIQUE,
  ip_address VARCHAR(120),
  device_fingerprint VARCHAR(255),
  failed_attempts INTEGER NOT NULL DEFAULT 0,
  locked_until TIMESTAMPTZ,
  last_attempt_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_dev_lockouts_key ON developer_login_lockouts(lock_key);
CREATE INDEX IF NOT EXISTS idx_dev_lockouts_until ON developer_login_lockouts(locked_until);

CREATE TABLE IF NOT EXISTS developer_intrusion_attempts (
  id SERIAL PRIMARY KEY,
  attempt_uid UUID NOT NULL DEFAULT gen_random_uuid(),
  submitted_email VARCHAR(255),
  ip_address VARCHAR(120),
  device_fingerprint VARCHAR(255),
  user_agent TEXT,
  gps_latitude DOUBLE PRECISION,
  gps_longitude DOUBLE PRECISION,
  google_maps_url TEXT,
  captured_image_data_url TEXT,
  matched_user_id UUID REFERENCES users(id) ON DELETE SET NULL,
  matched_tenant_id UUID REFERENCES tenants(id) ON DELETE SET NULL,
  matched_tenant_name VARCHAR(255),
  matched_user_role VARCHAR(64),
  attempt_outcome VARCHAR(64) NOT NULL,
  locked_until TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_dev_intrusion_created ON developer_intrusion_attempts(created_at DESC);
CREATE INDEX IF NOT EXISTS idx_dev_intrusion_tenant ON developer_intrusion_attempts(matched_tenant_id);

INSERT INTO rcce_response_catalogue (
  response_code, category, http_status, default_message, severity, is_active
)
VALUES
  (
    'DEMO_TRIAL_LIMIT_REACHED',
    'AUTHORIZATION',
    403,
    'You have reached the 10-entry trial limit in the Demo Sandbox. Sign in to a live workspace to create unlimited records.',
    'WARNING',
    TRUE
  ),
  (
    'DEVELOPER_LOGIN_LOCKED_30M',
    'AUTH',
    423,
    'Unauthorized developer login attempts triggered a 30-minute security lockout. All login inputs remain hidden until expiry.',
    'CRITICAL',
    TRUE
  )
ON CONFLICT (response_code) DO UPDATE SET
  category = EXCLUDED.category,
  http_status = EXCLUDED.http_status,
  default_message = EXCLUDED.default_message,
  severity = EXCLUDED.severity,
  is_active = EXCLUDED.is_active;

COMMIT;
