-- =============================================================================
-- Migration 012: Blueprint Expansion II — Persistent Media Storage (REQ-088)
-- & AI Visual / Audio Diagnostics (REQ-087).
-- Additive, non-destructive migration (preserves all existing records intact).
-- =============================================================================

-- 1. Persistent Media Assets (Stored in PostgreSQL BYTEA so files survive ephemeral Render container redeploys)
CREATE TABLE IF NOT EXISTS public.media_assets (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id UUID NOT NULL REFERENCES public.tenants(id) ON DELETE CASCADE,
  machine_id UUID REFERENCES public.registered_machines(id) ON DELETE SET NULL,
  uploaded_by_user_id UUID NOT NULL REFERENCES public.users(id) ON DELETE RESTRICT,
  media_kind VARCHAR(24) NOT NULL CHECK (media_kind IN ('PHOTO', 'VIDEO', 'AUDIO', 'DOCUMENT')),
  original_filename VARCHAR(255) NOT NULL,
  mime_type VARCHAR(120) NOT NULL,
  size_bytes BIGINT NOT NULL CHECK (size_bytes > 0),
  sha256_checksum VARCHAR(64) NOT NULL,
  storage_backend VARCHAR(32) NOT NULL DEFAULT 'POSTGRESQL_PERSISTENT_BLOB' CHECK (storage_backend IN (
    'POSTGRESQL_PERSISTENT_BLOB',
    'S3_COMPATIBLE_OBJECT_STORE'
  )),
  external_object_key TEXT,
  binary_payload BYTEA,
  caption TEXT,
  record_source VARCHAR(40) NOT NULL DEFAULT 'APPLICATION',
  app_environment VARCHAR(20) NOT NULL DEFAULT gbs_current_environment(),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_media_assets_tenant_machine ON public.media_assets(tenant_id, machine_id, created_at DESC);

-- 2. AI Visual & Audio Diagnostics (Photo / Video / Audio Upload -> Findings -> Suggested Physical Tests -> Follow-up Verification)
CREATE TABLE IF NOT EXISTS public.ai_media_diagnostics (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id UUID NOT NULL REFERENCES public.tenants(id) ON DELETE CASCADE,
  machine_id UUID NOT NULL REFERENCES public.registered_machines(id) ON DELETE CASCADE,
  media_asset_id UUID NOT NULL REFERENCES public.media_assets(id) ON DELETE CASCADE,
  fault_id UUID REFERENCES public.detected_faults(id) ON DELETE SET NULL,
  requested_by_user_id UUID NOT NULL REFERENCES public.users(id) ON DELETE RESTRICT,
  analysis_type VARCHAR(24) NOT NULL CHECK (analysis_type IN ('VISUAL_PHOTO', 'VISUAL_VIDEO', 'ACOUSTIC_AUDIO')),
  ai_provider VARCHAR(64) NOT NULL,
  ai_model VARCHAR(80),
  symptom_notes TEXT,
  findings JSONB NOT NULL DEFAULT '[]'::jsonb,
  suggested_physical_tests JSONB NOT NULL DEFAULT '[]'::jsonb,
  bypass_and_recovery_options JSONB NOT NULL DEFAULT '[]'::jsonb,
  follow_up_verification_status VARCHAR(32) NOT NULL DEFAULT 'PENDING_PHYSICAL_VERIFICATION' CHECK (follow_up_verification_status IN (
    'PENDING_PHYSICAL_VERIFICATION',
    'VERIFIED_CONFIRMED',
    'VERIFIED_REFUTED',
    'RESOLVED_AFTER_REPAIR'
  )),
  follow_up_notes TEXT,
  verified_by_user_id UUID REFERENCES public.users(id) ON DELETE SET NULL,
  verified_at TIMESTAMPTZ,
  record_source VARCHAR(40) NOT NULL DEFAULT 'APPLICATION',
  app_environment VARCHAR(20) NOT NULL DEFAULT gbs_current_environment(),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_ai_media_diag_tenant_machine ON public.ai_media_diagnostics(tenant_id, machine_id, created_at DESC);

-- 3. Link consultation_artifacts optionally to persistent media_assets so consultation uploads also survive redeploys
ALTER TABLE public.consultation_artifacts
  ADD COLUMN IF NOT EXISTS media_asset_id UUID REFERENCES public.media_assets(id) ON DELETE SET NULL;

-- 4. Ensure all newly added foreign keys are DEFERRABLE INITIALLY IMMEDIATE for atomic backup restores
DO $$
DECLARE
  r RECORD;
BEGIN
  FOR r IN
    SELECT c.conname, cl.relname AS table_name
    FROM pg_constraint c
    JOIN pg_class cl ON cl.oid = c.conrelid
    JOIN pg_namespace n ON n.oid = cl.relnamespace
    WHERE n.nspname = 'public'
      AND c.contype = 'f'
      AND NOT c.condeferrable
  LOOP
    EXECUTE format(
      'ALTER TABLE public.%I ALTER CONSTRAINT %I DEFERRABLE INITIALLY IMMEDIATE',
      r.table_name, r.conname
    );
  END LOOP;
END $$;
