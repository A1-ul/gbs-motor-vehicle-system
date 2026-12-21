-- =============================================================================
-- Rollback 013: Onboarding Contact Verification & Paystack Receipts
-- =============================================================================

ALTER TABLE public.invoices
  DROP COLUMN IF EXISTS payment_provider,
  DROP COLUMN IF EXISTS receipt_number;

DROP TABLE IF EXISTS public.contact_verification_tokens;
