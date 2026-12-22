-- Migration 024: GBS Central Developer Ecosystem — Phase 15 Company Policy Centre, Notification Centre & Authorized Gmail OAuth Audit
-- Strictly additive (cde_* tables only) with DEFERRABLE INITIALLY IMMEDIATE FKs for clean V2 restore.

CREATE TABLE IF NOT EXISTS cde_company_policies (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  policy_uid VARCHAR(64) NOT NULL UNIQUE,
  version_number INTEGER NOT NULL DEFAULT 1 CHECK (version_number >= 1),
  category VARCHAR(40) NOT NULL CHECK (category IN (
    'SUBSCRIPTION_POLICY',
    'PAYMENT_REMINDER',
    'OVERDUE_PAYMENT_NOTICE',
    'SUSPENSION_NOTICE',
    'LICENSE_EXPIRATION',
    'MAINTENANCE_NOTICE',
    'SECURITY_ANNOUNCEMENT',
    'NEW_FEATURES',
    'REGULATORY_NOTICE'
  )),
  title VARCHAR(220) NOT NULL,
  body_text TEXT NOT NULL,
  issuing_developer_id UUID NOT NULL REFERENCES cde_developer_identities(id) ON DELETE RESTRICT DEFERRABLE INITIALLY IMMEDIATE,
  target_scope VARCHAR(32) NOT NULL CHECK (target_scope IN (
    'ONE_TENANT', 'SELECTED_TENANTS', 'ONE_SYSTEM', 'MULTIPLE_SYSTEMS', 'ALL_AUTHORIZED_TENANTS'
  )),
  target_system_ids JSONB NOT NULL DEFAULT '[]'::jsonb,
  target_tenant_ids JSONB NOT NULL DEFAULT '[]'::jsonb,
  requires_acknowledgement BOOLEAN NOT NULL DEFAULT TRUE,
  effective_date TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  review_date TIMESTAMPTZ,
  status VARCHAR(24) NOT NULL DEFAULT 'PUBLISHED' CHECK (status IN ('DRAFT', 'PUBLISHED', 'SUPERSEDED', 'ARCHIVED')),
  published_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_cde_policies_cat ON cde_company_policies(category, status, effective_date DESC);

CREATE TABLE IF NOT EXISTS cde_policy_deliveries (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  policy_id UUID NOT NULL REFERENCES cde_company_policies(id) ON DELETE CASCADE DEFERRABLE INITIALLY IMMEDIATE,
  global_tenant_id UUID NOT NULL REFERENCES cde_global_tenants(id) ON DELETE CASCADE DEFERRABLE INITIALLY IMMEDIATE,
  registered_system_id UUID NOT NULL REFERENCES cde_registered_systems(id) ON DELETE RESTRICT DEFERRABLE INITIALLY IMMEDIATE,
  delivery_status VARCHAR(24) NOT NULL DEFAULT 'DELIVERED' CHECK (delivery_status IN (
    'DELIVERED', 'READ', 'ACKNOWLEDGED'
  )),
  delivered_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  read_at TIMESTAMPTZ,
  acknowledged_at TIMESTAMPTZ,
  acknowledged_by_email VARCHAR(180),
  acknowledgement_note TEXT,
  UNIQUE (policy_id, global_tenant_id)
);

CREATE INDEX IF NOT EXISTS idx_cde_policy_deliv_tenant ON cde_policy_deliveries(global_tenant_id, delivery_status);

CREATE TABLE IF NOT EXISTS cde_central_notifications (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  notification_uid VARCHAR(64) NOT NULL UNIQUE,
  category VARCHAR(40) NOT NULL CHECK (category IN (
    'SECURITY_ALERT',
    'LOGIN_NOTIFICATION',
    'TENANT_REGISTRATION',
    'APPROVAL_NOTIFICATION',
    'PAYMENT_NOTIFICATION',
    'SUBSCRIPTION_REMINDER',
    'LICENSE_EXPIRATION',
    'INCIDENT_REPORT',
    'DEVELOPER_COMMUNICATION',
    'SYSTEM_HEALTH'
  )),
  severity VARCHAR(16) NOT NULL DEFAULT 'INFO' CHECK (severity IN ('INFO', 'WARNING', 'HIGH', 'CRITICAL')),
  registered_system_id UUID REFERENCES cde_registered_systems(id) ON DELETE SET NULL DEFERRABLE INITIALLY IMMEDIATE,
  global_tenant_id UUID REFERENCES cde_global_tenants(id) ON DELETE SET NULL DEFERRABLE INITIALLY IMMEDIATE,
  recipient_email VARCHAR(180) NOT NULL,
  subject VARCHAR(240) NOT NULL,
  message_body TEXT NOT NULL,
  delivery_channel VARCHAR(32) NOT NULL DEFAULT 'IN_APP_PORTAL' CHECK (delivery_channel IN (
    'IN_APP_PORTAL', 'GMAIL_OAUTH_RELAY', 'BOTH'
  )),
  delivery_status VARCHAR(48) NOT NULL DEFAULT 'DELIVERED_IN_APP',
  read_at TIMESTAMPTZ,
  sent_by UUID REFERENCES cde_developer_identities(id) ON DELETE SET NULL DEFERRABLE INITIALLY IMMEDIATE,
  metadata_json JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_cde_central_notif_cat ON cde_central_notifications(category, created_at DESC);
