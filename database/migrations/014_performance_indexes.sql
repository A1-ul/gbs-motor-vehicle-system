-- =============================================================================
-- Migration 014: Multi-Institution Composite Performance Indexes
-- Strictly additive & non-destructive (zero table drops or data mutations).
-- Optimizes concurrent multi-tenant reads, dashboards, billing, notifications,
-- audit logs, durable background queue polling, and media/AI diagnostics.
-- =============================================================================

CREATE INDEX IF NOT EXISTS idx_p14_users_tenant_role_status
  ON public.users (tenant_id, role_code, account_status);

CREATE INDEX IF NOT EXISTS idx_p14_users_tenant_created
  ON public.users (tenant_id, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_p14_machines_tenant_created
  ON public.registered_machines (tenant_id, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_p14_scans_tenant_machine_started
  ON public.diagnostic_scans (tenant_id, machine_id, started_at DESC);

CREATE INDEX IF NOT EXISTS idx_p14_faults_tenant_status_detected
  ON public.detected_faults (tenant_id, status, detected_at DESC);

CREATE INDEX IF NOT EXISTS idx_p14_invoices_tenant_status_created
  ON public.invoices (tenant_id, status, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_p14_notifications_tenant_recipient_read
  ON public.notifications (tenant_id, recipient_user_id, is_read, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_p14_audit_logs_tenant_created
  ON public.audit_logs (tenant_id, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_p14_durable_queue_status_run
  ON public.durable_job_queue (status, run_after ASC);

CREATE INDEX IF NOT EXISTS idx_p14_media_assets_tenant_created
  ON public.media_assets (tenant_id, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_p14_ai_diagnostics_tenant_created
  ON public.ai_media_diagnostics (tenant_id, created_at DESC);
