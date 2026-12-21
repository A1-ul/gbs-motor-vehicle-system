-- =============================================================================
-- Rollback 014: Drop Multi-Institution Composite Performance Indexes
-- =============================================================================

DROP INDEX IF EXISTS public.idx_p14_ai_diagnostics_tenant_created;
DROP INDEX IF EXISTS public.idx_p14_media_assets_tenant_created;
DROP INDEX IF EXISTS public.idx_p14_durable_queue_status_run;
DROP INDEX IF EXISTS public.idx_p14_audit_logs_tenant_created;
DROP INDEX IF EXISTS public.idx_p14_notifications_tenant_recipient_read;
DROP INDEX IF EXISTS public.idx_p14_invoices_tenant_status_created;
DROP INDEX IF EXISTS public.idx_p14_faults_tenant_status_detected;
DROP INDEX IF EXISTS public.idx_p14_scans_tenant_machine_started;
DROP INDEX IF EXISTS public.idx_p14_machines_tenant_created;
DROP INDEX IF EXISTS public.idx_p14_users_tenant_created;
DROP INDEX IF EXISTS public.idx_p14_users_tenant_role_status;
