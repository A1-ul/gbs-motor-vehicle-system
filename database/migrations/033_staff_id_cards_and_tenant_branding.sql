-- Migration 033: Organization Staff Digital ID Cards & Custom Tenant Branding (Name + Logo)
BEGIN;

ALTER TABLE tenants
  ADD COLUMN IF NOT EXISTS custom_brand_name VARCHAR(200),
  ADD COLUMN IF NOT EXISTS custom_logo_url TEXT;

CREATE TABLE IF NOT EXISTS staff_id_cards (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id UUID NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  user_id UUID NOT NULL UNIQUE REFERENCES users(id) ON DELETE CASCADE,
  staff_id_number VARCHAR(64) NOT NULL UNIQUE,
  card_title VARCHAR(140) NOT NULL DEFAULT 'AUTHORIZED PERSONNEL',
  department_label VARCHAR(120),
  photo_data_url TEXT,
  qr_verification_hash VARCHAR(64) NOT NULL,
  issued_by_user_id UUID REFERENCES users(id) ON DELETE SET NULL,
  expires_at TIMESTAMPTZ,
  status VARCHAR(24) NOT NULL DEFAULT 'ACTIVE' CHECK (status IN ('ACTIVE', 'REVOKED')),
  issued_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_staff_id_cards_tenant ON staff_id_cards(tenant_id, issued_at DESC);

INSERT INTO rcce_response_catalogue (
  response_code, category, http_status, default_message, severity, is_active
)
VALUES
  (
    'TENANT_BRANDING_UPDATED',
    'WORKFLOW',
    200,
    'Organization name and custom logo updated across user dashboards and official PDF documents.',
    'SUCCESS',
    TRUE
  ),
  (
    'STAFF_ID_CARD_ISSUED',
    'WORKFLOW',
    201,
    'Official staff digital ID card generated and verified.',
    'SUCCESS',
    TRUE
  )
ON CONFLICT (response_code) DO UPDATE SET
  category = EXCLUDED.category,
  http_status = EXCLUDED.http_status,
  default_message = EXCLUDED.default_message,
  severity = EXCLUDED.severity,
  is_active = EXCLUDED.is_active;

COMMIT;
