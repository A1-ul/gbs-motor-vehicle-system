-- =============================================================================
-- Migration 040: Enterprise Database Pool & High-Concurrency Query Indexes
-- Strictly additive & non-destructive (zero table drops or data mutations).
-- Extends Migration 014 composite multi-tenant indexing to high-traffic tables
-- introduced across Migrations 015-039 (Attendance, Payments, Migration, Calls,
-- Reliability & Sessions) to sustain multi-institution concurrent load.
-- =============================================================================

BEGIN;

CREATE INDEX IF NOT EXISTS idx_p40_attendance_tenant_user_action_time
  ON public.staff_attendance_logs (tenant_id, user_id, action_type, recorded_at DESC);

CREATE INDEX IF NOT EXISTS idx_p40_attendance_sec_tenant_time
  ON public.attendance_security_events (tenant_id, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_p40_payment_ledger_tenant_status_time
  ON public.payment_transactions_ledger (tenant_id, transaction_status, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_p40_payment_ledger_invoice_status
  ON public.payment_transactions_ledger (payment_invoice_id, transaction_status);

CREATE INDEX IF NOT EXISTS idx_p40_migration_row_logs_job_status
  ON public.migration_row_logs (job_id, status, row_number);

CREATE INDEX IF NOT EXISTS idx_p40_reliability_unresolved
  ON public.reliability_error_events (resolved, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_p40_call_sessions_tenant_status
  ON public.system_call_sessions (tenant_id, call_status, started_at DESC);

CREATE INDEX IF NOT EXISTS idx_p40_user_sessions_tenant_active
  ON public.user_sessions (tenant_id, user_id, expires_at DESC);

COMMIT;
