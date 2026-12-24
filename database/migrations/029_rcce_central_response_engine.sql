-- =============================================================================
-- Migration 029: GBS Central System Response, Control & Communication Engine (GBS-RCCE)
-- Purely deterministic enterprise infrastructure (zero AI models).
-- =============================================================================

-- 1. Centralized Predefined System Response Catalogue
CREATE TABLE IF NOT EXISTS rcce_response_catalogue (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  response_code VARCHAR(64) NOT NULL UNIQUE,
  category VARCHAR(40) NOT NULL CHECK (category IN (
    'AUTH', 'REGISTRATION', 'VALIDATION', 'AUTHORIZATION', 'PAYMENT',
    'APPROVAL', 'RECORD_CRUD', 'SYSTEM_ERROR', 'CONNECTIVITY', 'WORKFLOW'
  )),
  http_status SMALLINT NOT NULL CHECK (http_status BETWEEN 100 AND 599),
  default_message TEXT NOT NULL,
  severity VARCHAR(16) NOT NULL DEFAULT 'INFO' CHECK (severity IN ('INFO', 'SUCCESS', 'WARNING', 'ERROR', 'CRITICAL')),
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 2. Global Duplicate-Submission & Idempotency Ledger
CREATE TABLE IF NOT EXISTS rcce_idempotency_records (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  idempotency_key VARCHAR(160) NOT NULL,
  scope_hash VARCHAR(64) NOT NULL UNIQUE,
  tenant_id UUID REFERENCES tenants(id) ON DELETE CASCADE DEFERRABLE INITIALLY IMMEDIATE,
  actor_id UUID,
  http_method VARCHAR(12) NOT NULL,
  request_path VARCHAR(255) NOT NULL,
  request_sha256 VARCHAR(64) NOT NULL,
  response_status SMALLINT NOT NULL,
  response_body JSONB NOT NULL,
  expires_at TIMESTAMPTZ NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_rcce_idemp_expires ON rcce_idempotency_records(expires_at);
CREATE INDEX IF NOT EXISTS idx_rcce_idemp_tenant ON rcce_idempotency_records(tenant_id, created_at DESC);

-- 3. Deterministic Domain Events & Operational Communication Ledger
CREATE TABLE IF NOT EXISTS rcce_domain_events (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  event_uid VARCHAR(64) NOT NULL UNIQUE,
  event_type VARCHAR(80) NOT NULL,
  source_module VARCHAR(64) NOT NULL,
  tenant_id UUID REFERENCES tenants(id) ON DELETE SET NULL DEFERRABLE INITIALLY IMMEDIATE,
  actor_id UUID,
  actor_role VARCHAR(40),
  entity_type VARCHAR(64),
  entity_id VARCHAR(128),
  request_id VARCHAR(80),
  outcome VARCHAR(24) NOT NULL CHECK (outcome IN ('SUCCESS', 'FAILURE', 'DENIED', 'PENDING', 'CONFLICT')),
  response_code VARCHAR(64) NOT NULL,
  payload JSONB NOT NULL DEFAULT '{}'::jsonb,
  notification_dispatched BOOLEAN NOT NULL DEFAULT FALSE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_rcce_events_tenant_created ON rcce_domain_events(tenant_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_rcce_events_type ON rcce_domain_events(event_type, created_at DESC);

-- Seed Standardized Predefined System Response Catalogue
INSERT INTO rcce_response_catalogue (response_code, category, http_status, default_message, severity) VALUES
  ('OPERATION_SUCCESS', 'WORKFLOW', 200, 'Operation completed successfully.', 'SUCCESS'),
  ('REGISTRATION_SUCCESS', 'REGISTRATION', 201, 'Registration completed successfully.', 'SUCCESS'),
  ('REGISTRATION_FAILED', 'REGISTRATION', 400, 'Registration could not be completed. Please review the information and try again.', 'ERROR'),
  ('MISSING_INFORMATION', 'VALIDATION', 400, 'Some required information is missing.', 'WARNING'),
  ('VALIDATION_ERROR', 'VALIDATION', 400, 'Request validation failed. Please check the submitted fields.', 'WARNING'),
  ('UNAUTHORIZED_ACTION', 'AUTHORIZATION', 403, 'You do not have permission to perform this operation.', 'WARNING'),
  ('AUTHENTICATION_REQUIRED', 'AUTH', 401, 'Authentication is required to access this resource.', 'WARNING'),
  ('PAYMENT_SUCCESS', 'PAYMENT', 200, 'Payment received successfully.', 'SUCCESS'),
  ('PAYMENT_FAILED', 'PAYMENT', 402, 'Payment could not be completed. Please verify your payment details.', 'ERROR'),
  ('PENDING_APPROVAL', 'APPROVAL', 202, 'Your request has been submitted and is awaiting approval.', 'INFO'),
  ('RECORD_NOT_FOUND', 'RECORD_CRUD', 404, 'No matching record was found.', 'WARNING'),
  ('UPDATE_SUCCESS', 'RECORD_CRUD', 200, 'Your information has been updated successfully.', 'SUCCESS'),
  ('DELETE_SUCCESS', 'RECORD_CRUD', 200, 'Record removed successfully.', 'SUCCESS'),
  ('DUPLICATE_SUBMISSION', 'WORKFLOW', 409, 'Duplicate submission detected. Existing verified operation state preserved.', 'WARNING'),
  ('BUSINESS_RULE_VIOLATION', 'WORKFLOW', 422, 'Operation violates an active business rule.', 'ERROR'),
  ('DATABASE_UNAVAILABLE', 'SYSTEM_ERROR', 503, 'Database service is temporarily unavailable. Please try again shortly.', 'CRITICAL'),
  ('SERVICE_UNAVAILABLE', 'CONNECTIVITY', 503, 'Required external or downstream service is currently unavailable.', 'ERROR'),
  ('NETWORK_TIMEOUT', 'CONNECTIVITY', 504, 'Network request timed out before completion.', 'ERROR'),
  ('OPERATION_INCOMPLETE', 'WORKFLOW', 422, 'Operation could not be completed cleanly. Please review status and retry safely.', 'ERROR'),
  ('INTERNAL_SERVER_ERROR', 'SYSTEM_ERROR', 500, 'An unexpected system error occurred. Technical diagnostics have been recorded.', 'CRITICAL')
ON CONFLICT (response_code) DO NOTHING;
