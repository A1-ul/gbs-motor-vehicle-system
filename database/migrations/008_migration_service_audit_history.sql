-- =============================================================================
-- Migration 008: Enterprise Data Migration Service, Durable Job Queue, Notifications & Audit
-- =============================================================================

-- 1. Reusable Data Migration Mapping Templates
CREATE TABLE migration_templates (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id UUID NOT NULL REFERENCES tenants(id) ON DELETE RESTRICT,
  template_name VARCHAR(140) NOT NULL,
  source_format VARCHAR(24) NOT NULL CHECK (source_format IN ('EXCEL', 'CSV', 'JSON', 'SQL', 'API')),
  target_entity VARCHAR(40) NOT NULL CHECK (target_entity IN ('MACHINES', 'USERS', 'SPARE_PARTS', 'SERVICE_HISTORY')),
  field_mapping JSONB NOT NULL,
  created_by_user_id UUID REFERENCES users(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (tenant_id, template_name)
);

-- 2. Enterprise Data Migration Jobs (12-Stage Gated Workflow with Rollback)
CREATE TABLE migration_jobs (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id UUID NOT NULL REFERENCES tenants(id) ON DELETE RESTRICT,
  initiated_by_user_id UUID REFERENCES users(id) ON DELETE SET NULL,
  approved_by_user_id UUID REFERENCES users(id) ON DELETE SET NULL,
  template_id UUID REFERENCES migration_templates(id) ON DELETE SET NULL,
  source_format VARCHAR(24) NOT NULL CHECK (source_format IN ('EXCEL', 'CSV', 'JSON', 'SQL', 'API')),
  target_entity VARCHAR(40) NOT NULL CHECK (target_entity IN ('MACHINES', 'USERS', 'SPARE_PARTS', 'SERVICE_HISTORY')),
  original_filename VARCHAR(255) NOT NULL,
  stored_file_path TEXT NOT NULL,
  stage VARCHAR(32) NOT NULL DEFAULT 'UPLOADED' CHECK (stage IN (
    'UPLOADED', 'VALIDATED', 'MAPPED', 'PREVIEW_READY', 'APPROVED_QUEUED', 'IMPORTING', 'COMPLETED_VERIFIED', 'FAILED', 'ROLLED_BACK'
  )),
  field_mapping JSONB NOT NULL DEFAULT '{}'::jsonb,
  total_rows INTEGER NOT NULL DEFAULT 0 CHECK (total_rows >= 0),
  valid_rows INTEGER NOT NULL DEFAULT 0 CHECK (valid_rows >= 0),
  duplicate_rows INTEGER NOT NULL DEFAULT 0 CHECK (duplicate_rows >= 0),
  invalid_rows INTEGER NOT NULL DEFAULT 0 CHECK (invalid_rows >= 0),
  imported_count INTEGER NOT NULL DEFAULT 0 CHECK (imported_count >= 0),
  failed_count INTEGER NOT NULL DEFAULT 0 CHECK (failed_count >= 0),
  progress_pct NUMERIC(5, 2) NOT NULL DEFAULT 0 CHECK (progress_pct BETWEEN 0 AND 100),
  warnings JSONB NOT NULL DEFAULT '[]'::jsonb,
  errors JSONB NOT NULL DEFAULT '[]'::jsonb,
  imported_record_ids JSONB NOT NULL DEFAULT '[]'::jsonb,
  approved_at TIMESTAMPTZ,
  completed_at TIMESTAMPTZ,
  rolled_back_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX idx_migration_jobs_tenant_stage ON migration_jobs(tenant_id, stage, created_at DESC);

CREATE TABLE migration_row_logs (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  job_id UUID NOT NULL REFERENCES migration_jobs(id) ON DELETE CASCADE,
  row_number INTEGER NOT NULL CHECK (row_number > 0),
  status VARCHAR(24) NOT NULL CHECK (status IN ('VALID', 'DUPLICATE', 'INVALID', 'IMPORTED', 'FAILED', 'ROLLED_BACK')),
  generated_id VARCHAR(80),
  issue_message TEXT,
  raw_data JSONB NOT NULL DEFAULT '{}'::jsonb
);

-- 3. Durable PostgreSQL Background Job Queue (Complements BullMQ when Redis < 5.0 / Unconfigured)
CREATE TABLE durable_job_queue (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  queue_name VARCHAR(60) NOT NULL,
  job_type VARCHAR(80) NOT NULL,
  payload JSONB NOT NULL DEFAULT '{}'::jsonb,
  status VARCHAR(24) NOT NULL DEFAULT 'QUEUED' CHECK (status IN ('QUEUED', 'PROCESSING', 'COMPLETED', 'FAILED')),
  attempts INTEGER NOT NULL DEFAULT 0,
  max_attempts INTEGER NOT NULL DEFAULT 3,
  last_error TEXT,
  run_after TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  started_at TIMESTAMPTZ,
  completed_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX idx_durable_queue_poll ON durable_job_queue(queue_name, status, run_after);

-- 4. Enterprise Notifications & Delivery Audit
CREATE TABLE notifications (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id UUID REFERENCES tenants(id) ON DELETE RESTRICT,
  recipient_user_id UUID REFERENCES users(id) ON DELETE CASCADE,
  recipient_developer_id UUID REFERENCES developer_accounts(id) ON DELETE CASCADE,
  category VARCHAR(40) NOT NULL CHECK (category IN (
    'CRITICAL_FAULT', 'USER_REGISTRATION', 'SUBSCRIPTION_WARNING', 'REPAIR_VERIFICATION', 'CONSULTATION_INVITE', 'MIGRATION_STATUS', 'SECURITY_ALERT', 'SYSTEM_NOTICE'
  )),
  severity VARCHAR(16) NOT NULL DEFAULT 'INFO' CHECK (severity IN ('INFO', 'LOW', 'MEDIUM', 'HIGH', 'CRITICAL')),
  title VARCHAR(180) NOT NULL,
  message TEXT NOT NULL,
  action_url VARCHAR(255),
  is_read BOOLEAN NOT NULL DEFAULT FALSE,
  read_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX idx_notifications_user_read ON notifications(recipient_user_id, is_read, created_at DESC);

CREATE TABLE notification_deliveries (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  notification_id UUID NOT NULL REFERENCES notifications(id) ON DELETE CASCADE,
  channel VARCHAR(16) NOT NULL CHECK (channel IN ('IN_APP', 'EMAIL', 'SMS')),
  delivery_status VARCHAR(24) NOT NULL CHECK (delivery_status IN ('DELIVERED', 'UNCONFIGURED', 'FAILED')),
  provider_response TEXT,
  attempted_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 5. Immutable Enterprise Audit, Security & Activity Logs
CREATE TABLE audit_logs (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id UUID REFERENCES tenants(id) ON DELETE RESTRICT,
  actor_type VARCHAR(24) NOT NULL CHECK (actor_type IN ('USER', 'DEVELOPER', 'SYSTEM')),
  actor_id UUID,
  actor_role VARCHAR(40),
  action VARCHAR(120) NOT NULL,
  entity_type VARCHAR(80) NOT NULL,
  entity_id VARCHAR(120),
  ip_address VARCHAR(64),
  user_agent TEXT,
  before_state JSONB,
  after_state JSONB,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX idx_audit_logs_tenant_time ON audit_logs(tenant_id, created_at DESC);

CREATE TABLE security_events (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id UUID REFERENCES tenants(id) ON DELETE RESTRICT,
  event_type VARCHAR(80) NOT NULL,
  severity VARCHAR(16) NOT NULL CHECK (severity IN ('LOW', 'MEDIUM', 'HIGH', 'CRITICAL')),
  actor_email VARCHAR(180),
  ip_address VARCHAR(64),
  details JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE activity_logs (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id UUID REFERENCES tenants(id) ON DELETE RESTRICT,
  user_id UUID REFERENCES users(id) ON DELETE SET NULL,
  module_name VARCHAR(80) NOT NULL,
  activity_description TEXT NOT NULL,
  metadata JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX idx_activity_logs_tenant_time ON activity_logs(tenant_id, created_at DESC);
