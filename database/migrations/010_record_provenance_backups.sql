-- =============================================================================
-- Migration 010: Environment Identity, Record Provenance, Persistent Backups & Restore Tracking
-- Additive, non-destructive migration (preserves all existing records intact).
-- =============================================================================

-- 1. Database Environment Identity Stamp (singleton row id = 1)
CREATE TABLE IF NOT EXISTS system_environment (
  id SMALLINT PRIMARY KEY CHECK (id = 1),
  environment VARCHAR(20) NOT NULL CHECK (environment IN ('PRODUCTION', 'DEVELOPMENT', 'TEST', 'DEMO')),
  database_name TEXT NOT NULL,
  stamped_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  last_boot_at TIMESTAMPTZ,
  last_boot_environment VARCHAR(20) CHECK (last_boot_environment IS NULL OR last_boot_environment IN ('PRODUCTION', 'DEVELOPMENT', 'TEST', 'DEMO'))
);

-- Stable SQL helper used as default for app_environment across transaction-pooled connections (Neon/PgBouncer safe)
CREATE OR REPLACE FUNCTION gbs_current_environment()
RETURNS VARCHAR
LANGUAGE sql
STABLE
AS $$
  SELECT COALESCE((SELECT environment FROM public.system_environment WHERE id = 1), 'UNSTAMPED');
$$;

-- 2. Add Record Provenance Columns across all 29 domain operational tables
DO $$
DECLARE
  tbl TEXT;
  has_created_at BOOLEAN;
  has_tenant_id BOOLEAN;
  prov_tables TEXT[] := ARRAY[
    'tenants',
    'institutions',
    'departments',
    'users',
    'subscriptions',
    'subscription_history',
    'invoices',
    'billing_transactions',
    'tenant_locations',
    'geofences',
    'registered_machines',
    'hardware_devices',
    'diagnostic_scans',
    'detected_faults',
    'early_warnings',
    'root_cause_investigations',
    'fault_response_cases',
    'repair_workflows',
    'repair_verifications',
    'replacement_decisions',
    'engineering_reports',
    'maintenance_schedules',
    'service_history',
    'consultations',
    'migration_jobs',
    'notifications',
    'audit_logs',
    'activity_logs',
    'security_events'
  ];
BEGIN
  FOREACH tbl IN ARRAY prov_tables LOOP
    -- Existing rows receive LEGACY_UNCLASSIFIED / PRE_PROVENANCE honestly; new rows default to APPLICATION / gbs_current_environment()
    EXECUTE format(
      'ALTER TABLE public.%I ADD COLUMN IF NOT EXISTS record_source VARCHAR(40) NOT NULL DEFAULT %L',
      tbl, 'LEGACY_UNCLASSIFIED'
    );
    EXECUTE format(
      'ALTER TABLE public.%I ALTER COLUMN record_source SET DEFAULT %L',
      tbl, 'APPLICATION'
    );

    -- Add CHECK constraint on record_source if not already present
    IF NOT EXISTS (
      SELECT 1 FROM pg_constraint
      WHERE conname = tbl || '_record_source_chk'
        AND conrelid = format('public.%I', tbl)::regclass
    ) THEN
      EXECUTE format(
        'ALTER TABLE public.%I ADD CONSTRAINT %I CHECK (record_source IN (''LEGACY_UNCLASSIFIED'',''APPLICATION'',''PUBLIC_REGISTRATION'',''DEVELOPER_CONSOLE'',''TENANT_ADMIN_CONSOLE'',''DATA_MIGRATION'',''DEMO_SANDBOX'',''SYSTEM_SEED'',''AUTOMATED_JOB'',''TEST_SUITE''))',
        tbl, tbl || '_record_source_chk'
      );
    END IF;

    EXECUTE format(
      'ALTER TABLE public.%I ADD COLUMN IF NOT EXISTS app_environment VARCHAR(20) NOT NULL DEFAULT %L',
      tbl, 'PRE_PROVENANCE'
    );
    EXECUTE format(
      'ALTER TABLE public.%I ALTER COLUMN app_environment SET DEFAULT public.gbs_current_environment()',
      tbl
    );

    -- Add recorded_at only on tables that do not already have created_at (existing rows stay NULL = unknown)
    SELECT EXISTS (
      SELECT 1 FROM information_schema.columns
      WHERE table_schema = 'public' AND table_name = tbl AND column_name = 'created_at'
    ) INTO has_created_at;

    IF NOT has_created_at THEN
      EXECUTE format('ALTER TABLE public.%I ADD COLUMN IF NOT EXISTS recorded_at TIMESTAMPTZ', tbl);
      EXECUTE format('ALTER TABLE public.%I ALTER COLUMN recorded_at SET DEFAULT NOW()', tbl);
    END IF;
  END LOOP;

  -- 3. Backfill provenance ONLY from the explicit recorded is_demo_sandbox flag (never infer from names or dates)
  UPDATE public.tenants
  SET record_source = 'DEMO_SANDBOX', app_environment = 'DEMO'
  WHERE is_demo_sandbox = TRUE;

  FOREACH tbl IN ARRAY prov_tables LOOP
    IF tbl <> 'tenants' THEN
      SELECT EXISTS (
        SELECT 1 FROM information_schema.columns
        WHERE table_schema = 'public' AND table_name = tbl AND column_name = 'tenant_id'
      ) INTO has_tenant_id;

      IF has_tenant_id THEN
        EXECUTE format(
          'UPDATE public.%I SET record_source = ''DEMO_SANDBOX'', app_environment = ''DEMO'' WHERE tenant_id IN (SELECT id FROM public.tenants WHERE is_demo_sandbox = TRUE)',
          tbl
        );
      END IF;
    END IF;
  END LOOP;
END $$;

CREATE INDEX IF NOT EXISTS idx_tenants_record_source ON public.tenants (record_source);
CREATE INDEX IF NOT EXISTS idx_users_record_source ON public.users (record_source);

-- 4. Upgrade backup_records for persistent encrypted database archiving & richer metadata
ALTER TABLE public.backup_records
  ADD COLUMN IF NOT EXISTS storage_location VARCHAR(24) NOT NULL DEFAULT 'LOCAL_FILE';

DO $$
DECLARE
  chk_name TEXT;
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'backup_records_storage_location_chk'
      AND conrelid = 'public.backup_records'::regclass
  ) THEN
    ALTER TABLE public.backup_records
      ADD CONSTRAINT backup_records_storage_location_chk
      CHECK (storage_location IN ('LOCAL_FILE', 'DATABASE_ARCHIVE', 'PRUNED'));
  END IF;

  -- Replace existing trigger_mode check constraint to allow PRE_RESTORE and PRE_MIGRATION
  FOR chk_name IN
    SELECT conname
    FROM pg_constraint
    WHERE conrelid = 'public.backup_records'::regclass
      AND contype = 'c'
      AND pg_get_constraintdef(oid) ILIKE '%trigger_mode%'
  LOOP
    EXECUTE format('ALTER TABLE public.backup_records DROP CONSTRAINT %I', chk_name);
  END LOOP;

  ALTER TABLE public.backup_records
    ADD CONSTRAINT backup_records_trigger_mode_check
    CHECK (trigger_mode IN ('AUTOMATIC', 'MANUAL', 'PRE_RESTORE', 'PRE_MIGRATION'));
END $$;

ALTER TABLE public.backup_records
  ADD COLUMN IF NOT EXISTS payload_format VARCHAR(48),
  ADD COLUMN IF NOT EXISTS table_count INTEGER,
  ADD COLUMN IF NOT EXISTS total_row_count BIGINT,
  ADD COLUMN IF NOT EXISTS app_environment VARCHAR(20),
  ADD COLUMN IF NOT EXISTS schema_versions TEXT[];

-- Persistent encrypted backup payload storage inside PostgreSQL (survives ephemeral cloud container redeploys)
CREATE TABLE IF NOT EXISTS public.backup_archives (
  backup_id UUID PRIMARY KEY REFERENCES public.backup_records(id) ON DELETE CASCADE,
  encrypted_payload BYTEA NOT NULL,
  compression VARCHAR(16) NOT NULL DEFAULT 'gzip',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- Audited restore execution history (records REFUSED, FAILED, and COMPLETED restore operations)
CREATE TABLE IF NOT EXISTS public.restore_operations (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  backup_id UUID NOT NULL REFERENCES public.backup_records(id) ON DELETE RESTRICT,
  pre_restore_backup_id UUID REFERENCES public.backup_records(id) ON DELETE SET NULL,
  requested_by_developer_id UUID REFERENCES public.developer_accounts(id) ON DELETE SET NULL,
  reason TEXT NOT NULL,
  status VARCHAR(16) NOT NULL CHECK (status IN ('COMPLETED', 'FAILED', 'REFUSED')),
  tables_restored INTEGER,
  rows_restored BIGINT,
  error TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_restore_operations_backup ON public.restore_operations (backup_id, created_at DESC);

-- 5. Make all foreign keys in public schema DEFERRABLE INITIALLY IMMEDIATE
-- (Zero behavioral change for normal operations; allows atomic transactional restore via SET CONSTRAINTS ALL DEFERRED)
DO $$
DECLARE
  r RECORD;
BEGIN
  FOR r IN
    SELECT c.conname, cl.relname AS table_name
    FROM pg_constraint c
    JOIN pg_class cl ON cl.oid = c.conrelid
    JOIN pg_namespace n ON n.oid = cl.relnamespace
    WHERE n.nspname = 'public'
      AND c.contype = 'f'
      AND NOT c.condeferrable
  LOOP
    EXECUTE format(
      'ALTER TABLE public.%I ALTER CONSTRAINT %I DEFERRABLE INITIALLY IMMEDIATE',
      r.table_name, r.conname
    );
  END LOOP;
END $$;
