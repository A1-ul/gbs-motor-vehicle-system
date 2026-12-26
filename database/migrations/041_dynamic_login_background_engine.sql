-- =============================================================================
-- Migration 041: Universal Dynamic Personalised Login Background System (Command 11)
-- Multi-User | Multi-Institution | Multi-Tenant | Secure | Scalable
-- =============================================================================

-- 1. Normalized per-user profile photograph storage (PostgreSQL BYTEA — survives redeploys)
CREATE TABLE IF NOT EXISTS public.user_profile_images (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id UUID NOT NULL REFERENCES public.tenants(id) ON DELETE CASCADE,
  user_id UUID NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  product_code VARCHAR(64) NOT NULL DEFAULT 'GBS_UIMDES',
  image_version INTEGER NOT NULL DEFAULT 1 CHECK (image_version >= 1),
  mime_type VARCHAR(40) NOT NULL CHECK (mime_type IN ('image/jpeg', 'image/png', 'image/webp')),
  byte_size INTEGER NOT NULL CHECK (byte_size > 0 AND byte_size <= 5242880),
  sha256_hash CHAR(64) NOT NULL,
  image_bytes BYTEA NOT NULL,
  capture_source VARCHAR(32) NOT NULL DEFAULT 'FILE_UPLOAD'
    CHECK (capture_source IN ('FILE_UPLOAD', 'LIVE_CAMERA', 'STAFF_ID_SYNC')),
  approval_status VARCHAR(24) NOT NULL DEFAULT 'APPROVED'
    CHECK (approval_status IN ('APPROVED', 'PENDING_REVIEW', 'REJECTED', 'REMOVED')),
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  uploaded_by_user_id UUID NULL REFERENCES public.users(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 2. Additive per-user personalisation columns on public.users (reuse existing identity table)
ALTER TABLE public.users
  ADD COLUMN IF NOT EXISTS profile_image_id UUID NULL REFERENCES public.user_profile_images(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS personalised_login_background_enabled BOOLEAN NOT NULL DEFAULT TRUE,
  ADD COLUMN IF NOT EXISTS profile_image_version INTEGER NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS profile_image_updated_at TIMESTAMPTZ NULL;

-- 3. Additive organisation-level policy columns on public.tenants
ALTER TABLE public.tenants
  ADD COLUMN IF NOT EXISTS personalised_login_bg_policy_enabled BOOLEAN NOT NULL DEFAULT TRUE,
  ADD COLUMN IF NOT EXISTS require_profile_photo_for_staff BOOLEAN NOT NULL DEFAULT FALSE;

-- 4. Privacy-safe audit & monitoring events table (zero raw image bytes or sensitive pre-auth PII)
CREATE TABLE IF NOT EXISTS public.login_background_events (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id UUID NULL REFERENCES public.tenants(id) ON DELETE CASCADE,
  user_id UUID NULL REFERENCES public.users(id) ON DELETE SET NULL,
  product_code VARCHAR(64) NOT NULL DEFAULT 'GBS_UIMDES',
  event_type VARCHAR(48) NOT NULL CHECK (event_type IN (
    'PROFILE_IMAGE_UPLOADED',
    'PROFILE_IMAGE_REPLACED',
    'PROFILE_IMAGE_REMOVED',
    'PREFERENCE_UPDATED',
    'TENANT_POLICY_UPDATED',
    'IMAGE_RETRIEVAL_FAILED',
    'UNAUTHORIZED_ACCESS_ATTEMPT',
    'TENANT_ISOLATION_VIOLATION',
    'IMAGE_SERVICE_ERROR'
  )),
  outcome VARCHAR(24) NOT NULL DEFAULT 'SUCCESS',
  image_version INTEGER NULL,
  ip_address VARCHAR(64) NULL,
  details JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 5. High-concurrency multi-tenant indexes (10,000+ user scale)
CREATE INDEX IF NOT EXISTS idx_user_profile_images_user_active
  ON public.user_profile_images (user_id, tenant_id, product_code)
  WHERE is_active = TRUE;

CREATE INDEX IF NOT EXISTS idx_user_profile_images_tenant_created
  ON public.user_profile_images (tenant_id, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_users_email_lower_tenant
  ON public.users (LOWER(email), tenant_id);

CREATE INDEX IF NOT EXISTS idx_login_background_events_tenant_created
  ON public.login_background_events (tenant_id, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_login_background_events_type_created
  ON public.login_background_events (event_type, created_at DESC);

-- 6. Register authoritative RCCE response codes for Dynamic Login Background System
INSERT INTO public.rcce_response_catalogue (response_code, category, http_status, default_message, severity, is_active)
VALUES
  ('LOGIN_BG_UPLOADED', 'RECORD_CRUD', 201, 'Profile photograph saved and synchronized as your personalised login background.', 'INFO', TRUE),
  ('LOGIN_BG_REMOVED', 'RECORD_CRUD', 200, 'Profile photograph removed. Login background reverted to the standard GBS background.', 'INFO', TRUE),
  ('LOGIN_BG_INVALID_IMAGE', 'VALIDATION', 400, 'Uploaded file is not a valid JPEG, PNG, or WebP photograph within the 5 MB limit.', 'WARNING', TRUE),
  ('LOGIN_BG_POLICY_UPDATED', 'WORKFLOW', 200, 'Organization personalised login background policy updated successfully.', 'INFO', TRUE)
ON CONFLICT (response_code) DO UPDATE SET
  category = EXCLUDED.category,
  http_status = EXCLUDED.http_status,
  default_message = EXCLUDED.default_message,
  severity = EXCLUDED.severity,
  is_active = TRUE;
