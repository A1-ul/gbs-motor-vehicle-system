-- =============================================================================
-- Rollback 010: Reverses 010_record_provenance_backups.sql cleanly
-- =============================================================================

-- 1. Drop restore_operations and backup_archives
DROP INDEX IF EXISTS public.idx_restore_operations_backup;
DROP TABLE IF EXISTS public.restore_operations;
DROP TABLE IF EXISTS public.backup_archives;

-- 2. Restore original backup_records columns and trigger_mode constraint
DO $$
DECLARE
  chk_name TEXT;
BEGIN
  FOR chk_name IN
    SELECT conname
    FROM pg_constraint
    WHERE conrelid = 'public.backup_records'::regclass
      AND contype = 'c'
      AND (pg_get_constraintdef(oid) ILIKE '%trigger_mode%' OR conname = 'backup_records_storage_location_chk')
  LOOP
    EXECUTE format('ALTER TABLE public.backup_records DROP CONSTRAINT %I', chk_name);
  END LOOP;
END $$;

UPDATE public.backup_records
SET trigger_mode = 'MANUAL'
WHERE trigger_mode NOT IN ('AUTOMATIC', 'MANUAL');

ALTER TABLE public.backup_records
  ADD CONSTRAINT backup_records_trigger_mode_check
  CHECK (trigger_mode IN ('AUTOMATIC', 'MANUAL'));

ALTER TABLE public.backup_records
  DROP COLUMN IF EXISTS storage_location,
  DROP COLUMN IF EXISTS payload_format,
  DROP COLUMN IF EXISTS table_count,
  DROP COLUMN IF EXISTS total_row_count,
  DROP COLUMN IF EXISTS app_environment,
  DROP COLUMN IF EXISTS schema_versions;

-- 3. Drop provenance indexes, check constraints, and columns
DROP INDEX IF EXISTS public.idx_tenants_record_source;
DROP INDEX IF EXISTS public.idx_users_record_source;

DO $$
DECLARE
  tbl TEXT;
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
  recorded_at_tables TEXT[] := ARRAY[
    'diagnostic_scans',
    'detected_faults',
    'repair_verifications',
    'service_history'
  ];
BEGIN
  FOREACH tbl IN ARRAY prov_tables LOOP
    EXECUTE format('ALTER TABLE public.%I DROP CONSTRAINT IF EXISTS %I', tbl, tbl || '_record_source_chk');
    EXECUTE format('ALTER TABLE public.%I DROP COLUMN IF EXISTS record_source', tbl);
    EXECUTE format('ALTER TABLE public.%I DROP COLUMN IF EXISTS app_environment', tbl);
  END LOOP;

  FOREACH tbl IN ARRAY recorded_at_tables LOOP
    EXECUTE format('ALTER TABLE public.%I DROP COLUMN IF EXISTS recorded_at', tbl);
  END LOOP;
END $$;

-- 4. Restore foreign keys in public schema back to NOT DEFERRABLE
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
      AND c.condeferrable
  LOOP
    EXECUTE format(
      'ALTER TABLE public.%I ALTER CONSTRAINT %I NOT DEFERRABLE',
      r.table_name, r.conname
    );
  END LOOP;
END $$;

-- 5. Drop helper function and system_environment table
DROP FUNCTION IF EXISTS public.gbs_current_environment();
DROP TABLE IF EXISTS public.system_environment;
