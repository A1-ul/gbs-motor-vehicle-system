-- Migration 034: Universal Software Reliability, Request Handling, HTTP Status Matrix & Portfolio Engine
BEGIN;

CREATE TABLE IF NOT EXISTS reliability_error_events (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  request_id VARCHAR(100),
  source_layer VARCHAR(24) NOT NULL CHECK (source_layer IN ('BACKEND', 'FRONTEND', 'DATABASE', 'INTEGRATION', 'NETWORK')),
  http_method VARCHAR(12),
  request_path VARCHAR(255),
  http_status SMALLINT NOT NULL DEFAULT 500,
  error_code VARCHAR(80) NOT NULL,
  category VARCHAR(40) NOT NULL,
  message TEXT NOT NULL,
  root_cause_hint TEXT,
  tenant_id UUID REFERENCES tenants(id) ON DELETE SET NULL,
  user_id UUID REFERENCES users(id) ON DELETE SET NULL,
  user_role VARCHAR(40),
  client_context JSONB NOT NULL DEFAULT '{}'::jsonb,
  resolved BOOLEAN NOT NULL DEFAULT FALSE,
  resolved_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_reliability_errors_created ON reliability_error_events(created_at DESC);
CREATE INDEX IF NOT EXISTS idx_reliability_errors_status ON reliability_error_events(http_status, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_reliability_errors_tenant ON reliability_error_events(tenant_id, created_at DESC);

CREATE TABLE IF NOT EXISTS gbs_portfolio_registry (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  project_code VARCHAR(80) NOT NULL UNIQUE,
  project_name VARCHAR(200) NOT NULL,
  industry VARCHAR(120) NOT NULL,
  project_purpose TEXT NOT NULL,
  tech_stack TEXT NOT NULL,
  frontend_architecture TEXT NOT NULL,
  backend_architecture TEXT NOT NULL,
  database_engine VARCHAR(120) NOT NULL,
  user_roles_json JSONB NOT NULL DEFAULT '[]'::jsonb,
  existing_modules_count INTEGER NOT NULL DEFAULT 0,
  deployment_environment VARCHAR(120) NOT NULL,
  development_status VARCHAR(64) NOT NULL,
  outstanding_errors_count INTEGER NOT NULL DEFAULT 0,
  testing_status VARCHAR(120) NOT NULL,
  production_readiness VARCHAR(64) NOT NULL,
  in_current_workspace BOOLEAN NOT NULL DEFAULT FALSE,
  inspection_note TEXT,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

INSERT INTO rcce_response_catalogue (
  response_code, category, http_status, default_message, severity, is_active
)
VALUES
  ('ACCEPTED_ASYNC', 'WORKFLOW', 202, 'Request accepted and queued for asynchronous processing.', 'INFO', TRUE),
  ('NO_CONTENT_SUCCESS', 'RECORD_CRUD', 204, 'Operation completed with no content body.', 'SUCCESS', TRUE),
  ('NOT_MODIFIED', 'WORKFLOW', 304, 'Resource has not changed since the last cached version.', 'INFO', TRUE),
  ('METHOD_NOT_ALLOWED', 'VALIDATION', 405, 'HTTP method is not supported for this endpoint.', 'WARNING', TRUE),
  ('REQUEST_TIMEOUT', 'CONNECTIVITY', 408, 'Request timed out before completing cleanly.', 'ERROR', TRUE),
  ('RATE_LIMIT_EXCEEDED', 'AUTHORIZATION', 429, 'Too many requests submitted. Please wait and retry.', 'WARNING', TRUE),
  ('NOT_IMPLEMENTED', 'WORKFLOW', 501, 'Requested endpoint capability is not implemented.', 'WARNING', TRUE),
  ('BAD_GATEWAY', 'CONNECTIVITY', 502, 'Upstream external gateway returned an invalid or failed response.', 'ERROR', TRUE)
ON CONFLICT (response_code) DO UPDATE SET
  category = EXCLUDED.category,
  http_status = EXCLUDED.http_status,
  default_message = EXCLUDED.default_message,
  severity = EXCLUDED.severity,
  is_active = EXCLUDED.is_active;

COMMIT;
