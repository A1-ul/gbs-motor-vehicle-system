-- Rollback 040: Remove additive high-concurrency composite indexes
BEGIN;

DROP INDEX IF EXISTS idx_p40_user_sessions_tenant_active;
DROP INDEX IF EXISTS idx_p40_call_sessions_tenant_status;
DROP INDEX IF EXISTS idx_p40_reliability_unresolved;
DROP INDEX IF EXISTS idx_p40_migration_row_logs_job_status;
DROP INDEX IF EXISTS idx_p40_payment_ledger_invoice_status;
DROP INDEX IF EXISTS idx_p40_payment_ledger_tenant_status_time;
DROP INDEX IF EXISTS idx_p40_attendance_sec_tenant_time;
DROP INDEX IF EXISTS idx_p40_attendance_tenant_user_action_time;

COMMIT;
