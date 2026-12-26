-- =============================================================================
-- Migration 039: Enterprise Institutional Data Migration & Continuity Engine
-- Implements Command 4 (Phases 1-18):
--   - Institutional migration projects with 16-state lifecycle & cutover tracking
--   - Source profiling, role mapping, pre-migration backup gates & retry checkpoints
--   - Source-to-GBS ID crosswalk for traceability & idempotent safe retries
--   - Historical records & binary document archive continuity vault
--   - Post-migration reconciliation, institutional acceptance sign-off & certification
--   - Post-migration issue reporting & resolution tracking
-- =============================================================================

BEGIN;

-- 1. Institutional Migration Projects (Phases 2, 16, 17, 18)
CREATE TABLE IF NOT EXISTS public.migration_projects (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id UUID NOT NULL REFERENCES public.tenants(id) ON DELETE CASCADE,
  project_ref_code VARCHAR(48) NOT NULL UNIQUE,
  project_name VARCHAR(180) NOT NULL,
  institution_name VARCHAR(200) NOT NULL,
  institution_type VARCHAR(80) NOT NULL DEFAULT 'AUTOMOTIVE_WORKSHOP',
  gbs_product_code VARCHAR(64) NOT NULL DEFAULT 'GBS-UIMDES',
  legacy_system_name VARCHAR(180) NOT NULL,
  legacy_database_type VARCHAR(80) NOT NULL DEFAULT 'MIXED',
  authorized_representative VARCHAR(180) NOT NULL,
  departments_scope JSONB NOT NULL DEFAULT '[]'::jsonb,
  data_categories JSONB NOT NULL DEFAULT '["ACTIVE","HISTORICAL"]'::jsonb,
  cutover_mode VARCHAR(24) NOT NULL DEFAULT 'PHASED_SYNC' CHECK (cutover_mode IN ('PHASED_SYNC', 'ONE_TIME')),
  project_status VARCHAR(48) NOT NULL DEFAULT 'INITIATED' CHECK (project_status IN (
    'DRAFT',
    'INITIATED',
    'SOURCE_RECEIVED',
    'PROFILING_IN_PROGRESS',
    'MAPPING_IN_PROGRESS',
    'READY_FOR_TEST_MIGRATION',
    'TEST_MIGRATION_COMPLETED',
    'VALIDATION_FAILED',
    'CORRECTION_REQUIRED',
    'APPROVED_FOR_EXECUTION',
    'MIGRATION_IN_PROGRESS',
    'RECONCILIATION_IN_PROGRESS',
    'AWAITING_INSTITUTIONAL_ACCEPTANCE',
    'COMPLETED',
    'COMPLETED_WITH_EXCEPTIONS',
    'ROLLED_BACK',
    'CANCELLED'
  )),
  pre_migration_backup_id UUID,
  pre_migration_backup_ref VARCHAR(160),
  backup_verified_at TIMESTAMPTZ,
  initiated_by_user_id UUID REFERENCES public.users(id) ON DELETE SET NULL,
  initiated_by_developer_id UUID REFERENCES public.developer_accounts(id) ON DELETE SET NULL,
  institutional_approved_by VARCHAR(180),
  institutional_approved_at TIMESTAMPTZ,
  institutional_signoff_notes TEXT,
  cutover_completed_at TIMESTAMPTZ,
  notes TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_migration_projects_tenant_status
  ON public.migration_projects(tenant_id, project_status, created_at DESC);

-- 2. Additive Enterprise Continuity Columns on migration_jobs (100% backward-compatible with Migration 008)
ALTER TABLE public.migration_jobs
  ADD COLUMN IF NOT EXISTS project_id UUID REFERENCES public.migration_projects(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS migration_ref_code VARCHAR(48),
  ADD COLUMN IF NOT EXISTS record_category VARCHAR(32) NOT NULL DEFAULT 'ACTIVE'
    CHECK (record_category IN ('ACTIVE', 'HISTORICAL', 'ARCHIVED_DOCUMENT')),
  ADD COLUMN IF NOT EXISTS source_profile JSONB NOT NULL DEFAULT '{}'::jsonb,
  ADD COLUMN IF NOT EXISTS role_mapping JSONB NOT NULL DEFAULT '{}'::jsonb,
  ADD COLUMN IF NOT EXISTS pre_migration_backup_id UUID,
  ADD COLUMN IF NOT EXISTS pre_migration_backup_ref VARCHAR(160),
  ADD COLUMN IF NOT EXISTS reconciliation_status VARCHAR(32) NOT NULL DEFAULT 'PENDING'
    CHECK (reconciliation_status IN ('PENDING', 'RECONCILED', 'DISCREPANCIES_FOUND', 'CERTIFIED', 'CERTIFIED_WITH_EXCEPTIONS')),
  ADD COLUMN IF NOT EXISTS retry_count INTEGER NOT NULL DEFAULT 0 CHECK (retry_count >= 0),
  ADD COLUMN IF NOT EXISTS last_checkpoint_row INTEGER NOT NULL DEFAULT 0 CHECK (last_checkpoint_row >= 0),
  ADD COLUMN IF NOT EXISTS initiated_by_developer_id UUID REFERENCES public.developer_accounts(id) ON DELETE SET NULL;

CREATE INDEX IF NOT EXISTS idx_migration_jobs_project ON public.migration_jobs(project_id);
CREATE INDEX IF NOT EXISTS idx_migration_jobs_ref_code ON public.migration_jobs(migration_ref_code);

-- 3. Source-to-GBS ID Crosswalk Table (Phases 8, 12, 13 — Idempotent Retries & Traceability)
CREATE TABLE IF NOT EXISTS public.migration_id_crosswalk (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id UUID NOT NULL REFERENCES public.tenants(id) ON DELETE CASCADE,
  project_id UUID REFERENCES public.migration_projects(id) ON DELETE SET NULL,
  job_id UUID NOT NULL REFERENCES public.migration_jobs(id) ON DELETE CASCADE,
  target_entity VARCHAR(40) NOT NULL CHECK (target_entity IN ('MACHINES', 'USERS', 'SPARE_PARTS', 'SERVICE_HISTORY')),
  legacy_source_id VARCHAR(180) NOT NULL,
  gbs_record_id VARCHAR(80) NOT NULL,
  record_category VARCHAR(32) NOT NULL DEFAULT 'ACTIVE' CHECK (record_category IN ('ACTIVE', 'HISTORICAL', 'ARCHIVED_DOCUMENT')),
  row_number INTEGER,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (tenant_id, target_entity, legacy_source_id)
);

CREATE INDEX IF NOT EXISTS idx_migration_crosswalk_job ON public.migration_id_crosswalk(job_id);

-- 4. Historical Records & Document Archive Vault (Phases 3D & 14)
CREATE TABLE IF NOT EXISTS public.migration_historical_archives (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id UUID NOT NULL REFERENCES public.tenants(id) ON DELETE CASCADE,
  project_id UUID REFERENCES public.migration_projects(id) ON DELETE SET NULL,
  job_id UUID REFERENCES public.migration_jobs(id) ON DELETE SET NULL,
  archive_ref_code VARCHAR(48) NOT NULL UNIQUE,
  record_category VARCHAR(32) NOT NULL DEFAULT 'ARCHIVED_DOCUMENT' CHECK (record_category IN ('HISTORICAL', 'ARCHIVED_DOCUMENT')),
  document_title VARCHAR(220) NOT NULL,
  document_type VARCHAR(64) NOT NULL DEFAULT 'LEGACY_REPORT',
  original_filename VARCHAR(255) NOT NULL,
  mime_type VARCHAR(120) NOT NULL DEFAULT 'application/octet-stream',
  size_bytes INTEGER NOT NULL DEFAULT 0 CHECK (size_bytes >= 0),
  sha256_checksum VARCHAR(64) NOT NULL,
  linked_entity_type VARCHAR(40),
  linked_record_id VARCHAR(80),
  legacy_reference_id VARCHAR(140),
  historical_record_date DATE,
  searchable_metadata JSONB NOT NULL DEFAULT '{}'::jsonb,
  stored_file_path TEXT,
  binary_payload BYTEA,
  uploaded_by_user_id UUID REFERENCES public.users(id) ON DELETE SET NULL,
  uploaded_by_developer_id UUID REFERENCES public.developer_accounts(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_migration_archives_tenant_created
  ON public.migration_historical_archives(tenant_id, created_at DESC);

-- 5. Post-Migration Reconciliation & Institutional Certification Reports (Phases 15 & 18)
CREATE TABLE IF NOT EXISTS public.migration_reconciliation_reports (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id UUID NOT NULL REFERENCES public.tenants(id) ON DELETE CASCADE,
  project_id UUID REFERENCES public.migration_projects(id) ON DELETE SET NULL,
  job_id UUID NOT NULL REFERENCES public.migration_jobs(id) ON DELETE CASCADE,
  report_ref_code VARCHAR(48) NOT NULL UNIQUE,
  source_count INTEGER NOT NULL DEFAULT 0,
  imported_count INTEGER NOT NULL DEFAULT 0,
  skipped_count INTEGER NOT NULL DEFAULT 0,
  failed_count INTEGER NOT NULL DEFAULT 0,
  duplicate_count INTEGER NOT NULL DEFAULT 0,
  source_financial_total NUMERIC(14, 2) NOT NULL DEFAULT 0,
  destination_financial_total NUMERIC(14, 2) NOT NULL DEFAULT 0,
  financial_reconciled BOOLEAN NOT NULL DEFAULT TRUE,
  relationship_checks JSONB NOT NULL DEFAULT '{}'::jsonb,
  discrepancies JSONB NOT NULL DEFAULT '[]'::jsonb,
  reconciliation_status VARCHAR(32) NOT NULL DEFAULT 'RECONCILED' CHECK (reconciliation_status IN (
    'RECONCILED', 'DISCREPANCIES_FOUND', 'CERTIFIED', 'CERTIFIED_WITH_EXCEPTIONS'
  )),
  reconciled_by_user_id UUID REFERENCES public.users(id) ON DELETE SET NULL,
  reconciled_by_developer_id UUID REFERENCES public.developer_accounts(id) ON DELETE SET NULL,
  institutional_signoff_by VARCHAR(180),
  institutional_signoff_role VARCHAR(80),
  institutional_signoff_notes TEXT,
  institutional_signoff_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_migration_reconciliation_job
  ON public.migration_reconciliation_reports(tenant_id, job_id, created_at DESC);

-- 6. Post-Migration Issue Reporting & Tracking (Phase 17)
CREATE TABLE IF NOT EXISTS public.migration_issues (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id UUID NOT NULL REFERENCES public.tenants(id) ON DELETE CASCADE,
  project_id UUID REFERENCES public.migration_projects(id) ON DELETE SET NULL,
  job_id UUID REFERENCES public.migration_jobs(id) ON DELETE SET NULL,
  issue_ref_code VARCHAR(48) NOT NULL UNIQUE,
  severity VARCHAR(16) NOT NULL DEFAULT 'MEDIUM' CHECK (severity IN ('LOW', 'MEDIUM', 'HIGH', 'CRITICAL')),
  category VARCHAR(48) NOT NULL DEFAULT 'DATA_DISCREPANCY',
  title VARCHAR(200) NOT NULL,
  description TEXT NOT NULL,
  affected_entity VARCHAR(40),
  affected_record_ref VARCHAR(120),
  status VARCHAR(24) NOT NULL DEFAULT 'OPEN' CHECK (status IN ('OPEN', 'INVESTIGATING', 'RESOLVED', 'CLOSED')),
  resolution_notes TEXT,
  reported_by_user_id UUID REFERENCES public.users(id) ON DELETE SET NULL,
  reported_by_developer_id UUID REFERENCES public.developer_accounts(id) ON DELETE SET NULL,
  resolved_by_user_id UUID REFERENCES public.users(id) ON DELETE SET NULL,
  resolved_by_developer_id UUID REFERENCES public.developer_accounts(id) ON DELETE SET NULL,
  resolved_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_migration_issues_tenant_status
  ON public.migration_issues(tenant_id, status, created_at DESC);

-- 7. Register RCCE Response Catalogue Entries for Data Migration Governance
INSERT INTO public.rcce_response_catalogue
  (response_code, category, http_status, default_message, severity, is_active)
VALUES
  ('MIGRATION_ROLE_ESCALATION_BLOCKED', 'AUTHORIZATION', 403,
   'Legacy role mapping cannot assign the protected DEVELOPER role or escalate privileges.',
   'CRITICAL', TRUE),
  ('MIGRATION_BACKUP_REQUIRED', 'WORKFLOW', 409,
   'A verified pre-migration backup snapshot must be recorded before executing live cutover.',
   'WARNING', TRUE),
  ('MIGRATION_RECONCILIATION_REQUIRED', 'WORKFLOW', 409,
   'Post-migration reconciliation must be run before official institutional sign-off.',
   'WARNING', TRUE),
  ('MIGRATION_ORPHAN_REFERENCE_DETECTED', 'VALIDATION', 422,
   'One or more migrated records reference parent entities that do not exist in this organization.',
   'WARNING', TRUE)
ON CONFLICT (response_code) DO UPDATE SET
  category = EXCLUDED.category,
  http_status = EXCLUDED.http_status,
  default_message = EXCLUDED.default_message,
  severity = EXCLUDED.severity,
  is_active = EXCLUDED.is_active;

COMMIT;
