-- Migration 025: GBS Central Developer Ecosystem — Phase 16 Tamper-Evident Hash-Chained Audit Ledger & Central Live Multi-System Monitoring
-- Strictly additive (cde_* tables only) with DEFERRABLE INITIALLY IMMEDIATE FKs for clean V2 restore.

CREATE TABLE IF NOT EXISTS cde_immutable_audit_ledger (
  seq_no BIGSERIAL PRIMARY KEY,
  audit_uid VARCHAR(64) NOT NULL UNIQUE,
  actor_type VARCHAR(32) NOT NULL CHECK (actor_type IN ('DEVELOPER', 'TENANT_ADMIN', 'SYSTEM_SERVICE')),
  actor_identity_ref VARCHAR(180) NOT NULL,
  registered_system_id UUID REFERENCES cde_registered_systems(id) ON DELETE SET NULL DEFERRABLE INITIALLY IMMEDIATE,
  global_tenant_id UUID REFERENCES cde_global_tenants(id) ON DELETE SET NULL DEFERRABLE INITIALLY IMMEDIATE,
  operation VARCHAR(100) NOT NULL,
  previous_state JSONB NOT NULL DEFAULT '{}'::jsonb,
  new_state JSONB NOT NULL DEFAULT '{}'::jsonb,
  command_uid VARCHAR(80),
  approval_reference UUID REFERENCES cde_dual_approvals(id) ON DELETE SET NULL DEFERRABLE INITIALLY IMMEDIATE,
  result VARCHAR(24) NOT NULL DEFAULT 'SUCCESS' CHECK (result IN ('SUCCESS', 'DENIED', 'FAILED')),
  security_context JSONB NOT NULL DEFAULT '{}'::jsonb,
  prev_hash VARCHAR(64) NOT NULL,
  entry_hash VARCHAR(64) NOT NULL UNIQUE,
  retention_until TIMESTAMPTZ NOT NULL DEFAULT (NOW() + INTERVAL '7 years'),
  recorded_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_cde_imm_audit_sys ON cde_immutable_audit_ledger(registered_system_id, global_tenant_id, recorded_at DESC);
CREATE INDEX IF NOT EXISTS idx_cde_imm_audit_op ON cde_immutable_audit_ledger(operation, recorded_at DESC);

CREATE OR REPLACE FUNCTION cde_prevent_audit_tampering()
RETURNS TRIGGER AS $$
BEGIN
  RAISE EXCEPTION 'IMMUTABLE_AUDIT_VIOLATION: Historical records in cde_immutable_audit_ledger cannot be modified or deleted.';
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS trg_cde_immutable_audit_no_modify ON cde_immutable_audit_ledger;
CREATE TRIGGER trg_cde_immutable_audit_no_modify
  BEFORE UPDATE OR DELETE ON cde_immutable_audit_ledger
  FOR EACH ROW
  EXECUTE FUNCTION cde_prevent_audit_tampering();

CREATE TABLE IF NOT EXISTS cde_system_health_snapshots (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  registered_system_id UUID NOT NULL REFERENCES cde_registered_systems(id) ON DELETE CASCADE DEFERRABLE INITIALLY IMMEDIATE,
  api_health VARCHAR(24) NOT NULL CHECK (api_health IN ('HEALTHY', 'DEGRADED', 'DOWN', 'UNVERIFIED')),
  server_health VARCHAR(24) NOT NULL CHECK (server_health IN ('HEALTHY', 'DEGRADED', 'DOWN', 'UNVERIFIED')),
  database_available BOOLEAN NOT NULL DEFAULT FALSE,
  response_time_ms INTEGER NOT NULL DEFAULT 0 CHECK (response_time_ms >= 0),
  error_rate_percent NUMERIC(6, 2) NOT NULL DEFAULT 0 CHECK (error_rate_percent >= 0 AND error_rate_percent <= 100),
  cpu_percent NUMERIC(6, 2) NOT NULL DEFAULT 0 CHECK (cpu_percent >= 0 AND cpu_percent <= 100),
  memory_percent NUMERIC(6, 2) NOT NULL DEFAULT 0 CHECK (memory_percent >= 0 AND memory_percent <= 100),
  storage_percent NUMERIC(6, 2) NOT NULL DEFAULT 0 CHECK (storage_percent >= 0 AND storage_percent <= 100),
  queue_status VARCHAR(32) NOT NULL DEFAULT 'UNKNOWN',
  queue_backlog INTEGER NOT NULL DEFAULT 0,
  background_jobs_failed INTEGER NOT NULL DEFAULT 0,
  ssl_valid BOOLEAN NOT NULL DEFAULT TRUE,
  ssl_expires_in_days INTEGER,
  backup_status VARCHAR(32) NOT NULL DEFAULT 'UNVERIFIED',
  deployment_status VARCHAR(32) NOT NULL DEFAULT 'UNKNOWN',
  deployed_commit VARCHAR(64),
  integration_status VARCHAR(32) NOT NULL DEFAULT 'UNVERIFIED',
  raw_metrics_json JSONB NOT NULL DEFAULT '{}'::jsonb,
  measured_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_cde_health_snap_sys ON cde_system_health_snapshots(registered_system_id, measured_at DESC);

CREATE TABLE IF NOT EXISTS cde_monitoring_alerts (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  alert_uid VARCHAR(64) NOT NULL UNIQUE,
  registered_system_id UUID NOT NULL REFERENCES cde_registered_systems(id) ON DELETE CASCADE DEFERRABLE INITIALLY IMMEDIATE,
  snapshot_id UUID REFERENCES cde_system_health_snapshots(id) ON DELETE SET NULL DEFERRABLE INITIALLY IMMEDIATE,
  alert_code VARCHAR(64) NOT NULL,
  severity VARCHAR(16) NOT NULL CHECK (severity IN ('WARNING', 'HIGH', 'CRITICAL')),
  message TEXT NOT NULL,
  status VARCHAR(24) NOT NULL DEFAULT 'OPEN' CHECK (status IN ('OPEN', 'ACKNOWLEDGED', 'RESOLVED')),
  acknowledged_by UUID REFERENCES cde_developer_identities(id) ON DELETE SET NULL DEFERRABLE INITIALLY IMMEDIATE,
  resolved_by UUID REFERENCES cde_developer_identities(id) ON DELETE SET NULL DEFERRABLE INITIALLY IMMEDIATE,
  resolved_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_cde_mon_alerts_status ON cde_monitoring_alerts(status, severity, created_at DESC);
