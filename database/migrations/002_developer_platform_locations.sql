-- =============================================================================
-- Migration 002: Hidden Developer Control Center, Exclusive GPS Tracking, Telemetry & Backups
-- =============================================================================

-- 1. Permanent Encrypted Developer Accounts (Completely Isolated from Tenant Users)
CREATE TABLE developer_accounts (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  email VARCHAR(180) NOT NULL UNIQUE,
  full_name VARCHAR(160) NOT NULL DEFAULT 'GBS Chief Platform Developer',
  password_hash TEXT NOT NULL,
  totp_secret_encrypted TEXT NOT NULL,
  mfa_enabled BOOLEAN NOT NULL DEFAULT TRUE,
  is_permanent BOOLEAN NOT NULL DEFAULT TRUE,
  account_status VARCHAR(24) NOT NULL DEFAULT 'ACTIVE' CHECK (account_status IN ('ACTIVE', 'LOCKED')),
  last_login_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 2. Verified Developer Devices
CREATE TABLE developer_devices (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  developer_id UUID NOT NULL REFERENCES developer_accounts(id) ON DELETE RESTRICT,
  device_fingerprint VARCHAR(160) NOT NULL,
  device_label VARCHAR(120) NOT NULL,
  ip_address VARCHAR(64),
  user_agent TEXT,
  is_verified BOOLEAN NOT NULL DEFAULT FALSE,
  verified_at TIMESTAMPTZ,
  last_seen_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (developer_id, device_fingerprint)
);

-- 3. Developer Sessions
CREATE TABLE developer_sessions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  developer_id UUID NOT NULL REFERENCES developer_accounts(id) ON DELETE RESTRICT,
  device_id UUID NOT NULL REFERENCES developer_devices(id) ON DELETE RESTRICT,
  token_hash VARCHAR(128) NOT NULL UNIQUE,
  mfa_verified BOOLEAN NOT NULL DEFAULT FALSE,
  ip_address VARCHAR(64),
  expires_at TIMESTAMPTZ NOT NULL,
  revoked_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 4. Five-Channel Developer Logs (Audit, Security, Device, Session, Activity)
CREATE TABLE developer_audit_logs (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  developer_id UUID REFERENCES developer_accounts(id) ON DELETE RESTRICT,
  log_channel VARCHAR(24) NOT NULL CHECK (log_channel IN ('AUDIT', 'SECURITY', 'DEVICE', 'SESSION', 'ACTIVITY')),
  action VARCHAR(120) NOT NULL,
  target_tenant_id UUID REFERENCES tenants(id) ON DELETE SET NULL,
  ip_address VARCHAR(64),
  device_fingerprint VARCHAR(160),
  severity VARCHAR(16) NOT NULL DEFAULT 'INFO' CHECK (severity IN ('INFO', 'WARNING', 'HIGH', 'CRITICAL')),
  metadata JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX idx_dev_audit_channel_time ON developer_audit_logs(log_channel, created_at DESC);

-- 5. Live Tenant GPS Locations (STRICTLY DEVELOPER-ONLY ACCESS)
CREATE TABLE tenant_locations (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id UUID NOT NULL REFERENCES tenants(id) ON DELETE RESTRICT,
  branch_name VARCHAR(160) NOT NULL,
  country VARCHAR(100) NOT NULL,
  region VARCHAR(120) NOT NULL,
  city VARCHAR(120) NOT NULL,
  latitude NUMERIC(10, 7) NOT NULL CHECK (latitude BETWEEN -90 AND 90),
  longitude NUMERIC(10, 7) NOT NULL CHECK (longitude BETWEEN -180 AND 180),
  accuracy_meters NUMERIC(10, 2),
  online_status VARCHAR(24) NOT NULL DEFAULT 'ONLINE' CHECK (online_status IN ('ONLINE', 'IDLE', 'OFFLINE', 'EMERGENCY')),
  active_machines_count INTEGER NOT NULL DEFAULT 0 CHECK (active_machines_count >= 0),
  nearest_support_team VARCHAR(160),
  emergency_flag BOOLEAN NOT NULL DEFAULT FALSE,
  last_ping_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX idx_tenant_locations_tenant ON tenant_locations(tenant_id);
CREATE INDEX idx_tenant_locations_geo ON tenant_locations(country, region, online_status);

CREATE TABLE location_history (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_location_id UUID NOT NULL REFERENCES tenant_locations(id) ON DELETE RESTRICT,
  tenant_id UUID NOT NULL REFERENCES tenants(id) ON DELETE RESTRICT,
  latitude NUMERIC(10, 7) NOT NULL,
  longitude NUMERIC(10, 7) NOT NULL,
  event_type VARCHAR(32) NOT NULL DEFAULT 'HEARTBEAT' CHECK (event_type IN ('HEARTBEAT', 'ROUTE_POINT', 'GEOFENCE_BREACH', 'EMERGENCY_DISPATCH')),
  recorded_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX idx_location_history_tenant_time ON location_history(tenant_id, recorded_at DESC);

CREATE TABLE geofences (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id UUID NOT NULL REFERENCES tenants(id) ON DELETE RESTRICT,
  name VARCHAR(120) NOT NULL,
  center_latitude NUMERIC(10, 7) NOT NULL,
  center_longitude NUMERIC(10, 7) NOT NULL,
  radius_meters NUMERIC(12, 2) NOT NULL CHECK (radius_meters > 0),
  alert_on_exit BOOLEAN NOT NULL DEFAULT TRUE,
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  created_by_developer_id UUID REFERENCES developer_accounts(id) ON DELETE RESTRICT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 6. Live System Telemetry, Remote Controls & Crash Reports
CREATE TABLE system_telemetry (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  cpu_load_1m NUMERIC(8, 3),
  memory_usage_percent NUMERIC(6, 2),
  heap_used_mb NUMERIC(10, 2),
  db_status VARCHAR(24) NOT NULL,
  db_latency_ms INTEGER,
  redis_status VARCHAR(24) NOT NULL,
  active_sockets INTEGER NOT NULL DEFAULT 0,
  queue_depth INTEGER NOT NULL DEFAULT 0,
  recorded_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX idx_sys_telemetry_time ON system_telemetry(recorded_at DESC);

CREATE TABLE system_controls (
  control_key VARCHAR(80) PRIMARY KEY,
  control_value JSONB NOT NULL,
  updated_by_developer_id UUID REFERENCES developer_accounts(id) ON DELETE RESTRICT,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE crash_reports (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  service_name VARCHAR(80) NOT NULL,
  error_code VARCHAR(80),
  message TEXT NOT NULL,
  stack_trace TEXT,
  severity VARCHAR(16) NOT NULL DEFAULT 'HIGH' CHECK (severity IN ('LOW', 'MEDIUM', 'HIGH', 'CRITICAL')),
  resolved BOOLEAN NOT NULL DEFAULT FALSE,
  resolved_by_developer_id UUID REFERENCES developer_accounts(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 7. Encrypted Backups & Verified Restore Testing
CREATE TABLE backup_records (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  backup_type VARCHAR(32) NOT NULL CHECK (backup_type IN ('DATABASE', 'MEDIA', 'DOCUMENTS', 'CONFIG', 'FULL')),
  trigger_mode VARCHAR(16) NOT NULL CHECK (trigger_mode IN ('AUTOMATIC', 'MANUAL')),
  file_path TEXT NOT NULL,
  file_size_bytes BIGINT NOT NULL CHECK (file_size_bytes >= 0),
  encryption_algorithm VARCHAR(32) NOT NULL DEFAULT 'aes-256-gcm',
  encryption_iv_hex VARCHAR(64) NOT NULL,
  encryption_auth_tag_hex VARCHAR(64) NOT NULL,
  sha256_checksum VARCHAR(64) NOT NULL,
  verification_status VARCHAR(24) NOT NULL DEFAULT 'PENDING' CHECK (verification_status IN ('PENDING', 'VERIFIED', 'CORRUPTED', 'FAILED')),
  created_by_developer_id UUID REFERENCES developer_accounts(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE recovery_validations (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  backup_id UUID NOT NULL REFERENCES backup_records(id) ON DELETE RESTRICT,
  checksum_matched BOOLEAN NOT NULL,
  decryption_verified BOOLEAN NOT NULL,
  restore_test_passed BOOLEAN NOT NULL,
  restored_table_count INTEGER,
  notes TEXT,
  validated_by_developer_id UUID REFERENCES developer_accounts(id) ON DELETE SET NULL,
  validated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
