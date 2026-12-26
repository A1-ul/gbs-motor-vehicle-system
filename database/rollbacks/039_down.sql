-- Rollback 039: Revert Enterprise Institutional Data Migration & Continuity Engine
BEGIN;

DELETE FROM public.rcce_response_catalogue WHERE response_code IN (
  'MIGRATION_ROLE_ESCALATION_BLOCKED',
  'MIGRATION_BACKUP_REQUIRED',
  'MIGRATION_RECONCILIATION_REQUIRED',
  'MIGRATION_ORPHAN_REFERENCE_DETECTED'
);

DROP INDEX IF EXISTS idx_migration_jobs_ref_code;
DROP INDEX IF EXISTS idx_migration_jobs_project;

ALTER TABLE public.migration_jobs
  DROP COLUMN IF EXISTS initiated_by_developer_id,
  DROP COLUMN IF EXISTS last_checkpoint_row,
  DROP COLUMN IF EXISTS retry_count,
  DROP COLUMN IF EXISTS reconciliation_status,
  DROP COLUMN IF EXISTS pre_migration_backup_ref,
  DROP COLUMN IF EXISTS pre_migration_backup_id,
  DROP COLUMN IF EXISTS role_mapping,
  DROP COLUMN IF EXISTS source_profile,
  DROP COLUMN IF EXISTS record_category,
  DROP COLUMN IF EXISTS migration_ref_code,
  DROP COLUMN IF EXISTS project_id;

DROP TABLE IF EXISTS public.migration_issues CASCADE;
DROP TABLE IF EXISTS public.migration_reconciliation_reports CASCADE;
DROP TABLE IF EXISTS public.migration_historical_archives CASCADE;
DROP TABLE IF EXISTS public.migration_id_crosswalk CASCADE;
DROP TABLE IF EXISTS public.migration_projects CASCADE;

COMMIT;
