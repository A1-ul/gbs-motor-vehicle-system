-- =============================================================================
-- Migration 013: Real External Integrations — Institution Onboarding Email/Phone
-- Verification OTPs (REQ-075) & Paystack Payment Receipts (REQ-076).
-- Additive, non-destructive migration (preserves all existing records intact).
-- =============================================================================

-- 1. Cryptographically Hashed Contact Verification OTP Tokens (Email & Phone)
CREATE TABLE IF NOT EXISTS public.contact_verification_tokens (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id UUID NOT NULL REFERENCES public.tenants(id) ON DELETE CASCADE,
  channel VARCHAR(16) NOT NULL CHECK (channel IN ('EMAIL', 'PHONE')),
  target_contact VARCHAR(180) NOT NULL,
  code_hash VARCHAR(64) NOT NULL,
  delivery_status VARCHAR(24) NOT NULL CHECK (delivery_status IN ('DELIVERED', 'UNCONFIGURED', 'FAILED')),
  provider_response TEXT,
  attempts SMALLINT NOT NULL DEFAULT 0,
  max_attempts SMALLINT NOT NULL DEFAULT 5,
  expires_at TIMESTAMPTZ NOT NULL,
  verified_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_contact_verif_tenant_channel ON public.contact_verification_tokens(tenant_id, channel, created_at DESC);

-- 2. Add Official Receipt Number & Payment Provider Metadata to Invoices
ALTER TABLE public.invoices
  ADD COLUMN IF NOT EXISTS receipt_number VARCHAR(64),
  ADD COLUMN IF NOT EXISTS payment_provider VARCHAR(32);

-- 3. Ensure all newly added foreign keys are DEFERRABLE INITIALLY IMMEDIATE for atomic backup restores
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
