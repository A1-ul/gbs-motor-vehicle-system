-- Migration 026: GBS Central Developer Ecosystem — Phase 17 Encrypted Backup Governance, Verified Restore Drills, RPO/RTO DR & Controlled Deployments
-- Strictly additive (cde_* tables only) with DEFERRABLE INITIALLY IMMEDIATE FKs for clean V2 restore.

CREATE TABLE IF NOT EXISTS cde_dr_policies (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  registered_system_id UUID NOT NULL UNIQUE REFERENCES cde_registered_systems(id) ON DELETE CASCADE DEFERRABLE INITIALLY IMMEDIATE,
  rpo_target_minutes INTEGER NOT NULL DEFAULT 60 CHECK (rpo_target_minutes >= 1 AND rpo_target_minutes <= 1440),
  rto_target_minutes INTEGER NOT NULL DEFAULT 30 CHECK (rto_target_minutes >= 1 AND rto_target_minutes <= 1440),
  full_backup_cadence_hours INTEGER NOT NULL DEFAULT 24 CHECK (full_backup_cadence_hours >= 1),
  incremental_cadence_minutes INTEGER NOT NULL DEFAULT 60 CHECK (incremental_cadence_minutes >= 5),
  retention_days INTEGER NOT NULL DEFAULT 90 CHECK (retention_days >= 7),
  require_independent_offsite_copy BOOLEAN NOT NULL DEFAULT TRUE,
  require_independent_credentials BOOLEAN NOT NULL DEFAULT TRUE,
  updated_by UUID REFERENCES cde_developer_identities(id) ON DELETE SET NULL DEFERRABLE INITIALLY IMMEDIATE,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS cde_backup_governance_records (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  backup_uid VARCHAR(64) NOT NULL UNIQUE,
  registered_system_id UUID NOT NULL REFERENCES cde_registered_systems(id) ON DELETE CASCADE DEFERRABLE INITIALLY IMMEDIATE,
  backup_type VARCHAR(24) NOT NULL CHECK (backup_type IN ('FULL', 'INCREMENTAL')),
  base_backup_uid VARCHAR(64),
  encryption_algorithm VARCHAR(32) NOT NULL DEFAULT 'AES-256-GCM',
  storage_location VARCHAR(120) NOT NULL,
  offsite_replica_location VARCHAR(160),
  uses_independent_credentials BOOLEAN NOT NULL DEFAULT TRUE,
  size_bytes BIGINT NOT NULL DEFAULT 0 CHECK (size_bytes >= 0),
  sha256_checksum VARCHAR(64) NOT NULL,
  verification_status VARCHAR(32) NOT NULL DEFAULT 'PENDING_VERIFICATION' CHECK (verification_status IN (
    'PENDING_VERIFICATION', 'VERIFIED_SUCCESS', 'VERIFICATION_FAILED', 'EXPIRED'
  )),
  verified_by UUID REFERENCES cde_developer_identities(id) ON DELETE SET NULL DEFERRABLE INITIALLY IMMEDIATE,
  verified_at TIMESTAMPTZ,
  verification_notes TEXT,
  initiated_by UUID REFERENCES cde_developer_identities(id) ON DELETE SET NULL DEFERRABLE INITIALLY IMMEDIATE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_cde_backups_sys ON cde_backup_governance_records(registered_system_id, verification_status, created_at DESC);

CREATE TABLE IF NOT EXISTS cde_restore_drills (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  drill_uid VARCHAR(64) NOT NULL UNIQUE,
  backup_id UUID NOT NULL REFERENCES cde_backup_governance_records(id) ON DELETE CASCADE DEFERRABLE INITIALLY IMMEDIATE,
  registered_system_id UUID NOT NULL REFERENCES cde_registered_systems(id) ON DELETE CASCADE DEFERRABLE INITIALLY IMMEDIATE,
  drill_type VARCHAR(32) NOT NULL DEFAULT 'SCRATCH_SCHEMA_DRILL' CHECK (drill_type IN (
    'SCRATCH_SCHEMA_DRILL', 'STAGING_RESTORE_DRILL', 'PRODUCTION_RECOVERY_AUTHORIZED'
  )),
  checksum_verified BOOLEAN NOT NULL DEFAULT FALSE,
  tables_verified_count INTEGER NOT NULL DEFAULT 0,
  measured_rto_minutes NUMERIC(8, 2) NOT NULL DEFAULT 0,
  measured_rpo_minutes NUMERIC(8, 2) NOT NULL DEFAULT 0,
  meets_rto_sla BOOLEAN NOT NULL DEFAULT FALSE,
  meets_rpo_sla BOOLEAN NOT NULL DEFAULT FALSE,
  outcome VARCHAR(24) NOT NULL CHECK (outcome IN ('PASSED', 'FAILED')),
  approval_reference UUID REFERENCES cde_dual_approvals(id) ON DELETE SET NULL DEFERRABLE INITIALLY IMMEDIATE,
  executed_by UUID REFERENCES cde_developer_identities(id) ON DELETE SET NULL DEFERRABLE INITIALLY IMMEDIATE,
  notes TEXT,
  executed_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_cde_restore_drills_sys ON cde_restore_drills(registered_system_id, executed_at DESC);

CREATE TABLE IF NOT EXISTS cde_controlled_deployments (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  release_uid VARCHAR(64) NOT NULL UNIQUE,
  registered_system_id UUID NOT NULL REFERENCES cde_registered_systems(id) ON DELETE CASCADE DEFERRABLE INITIALLY IMMEDIATE,
  version_tag VARCHAR(48) NOT NULL,
  git_commit_sha VARCHAR(64) NOT NULL,
  target_environment VARCHAR(24) NOT NULL CHECK (target_environment IN ('DEVELOPMENT', 'STAGING', 'PRODUCTION')),
  tests_passed BOOLEAN NOT NULL DEFAULT FALSE,
  migration_validated BOOLEAN NOT NULL DEFAULT FALSE,
  rollback_plan_verified BOOLEAN NOT NULL DEFAULT FALSE,
  health_check_passed BOOLEAN NOT NULL DEFAULT FALSE,
  status VARCHAR(32) NOT NULL DEFAULT 'PENDING_APPROVAL' CHECK (status IN (
    'PENDING_APPROVAL', 'APPROVED_FOR_DEPLOY', 'DEPLOYED_VERIFIED', 'ROLLED_BACK', 'REJECTED'
  )),
  requested_by UUID NOT NULL REFERENCES cde_developer_identities(id) ON DELETE RESTRICT DEFERRABLE INITIALLY IMMEDIATE,
  approved_by UUID REFERENCES cde_developer_identities(id) ON DELETE SET NULL DEFERRABLE INITIALLY IMMEDIATE,
  approved_at TIMESTAMPTZ,
  deployed_at TIMESTAMPTZ,
  rolled_back_at TIMESTAMPTZ,
  rollback_reason TEXT,
  release_notes TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_cde_deployments_sys ON cde_controlled_deployments(registered_system_id, target_environment, created_at DESC);
