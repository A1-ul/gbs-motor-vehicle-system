-- =============================================================================
-- Rollback 015: Revert Universal Institutional Onboarding Engine (UIOE) Tables
-- =============================================================================

DROP TABLE IF EXISTS public.notification_records CASCADE;
DROP TABLE IF EXISTS public.administrator_invitations CASCADE;
DROP TABLE IF EXISTS public.provisioning_jobs CASCADE;
DROP TABLE IF EXISTS public.tenant_product_connections CASCADE;
DROP TABLE IF EXISTS public.payment_records CASCADE;
DROP TABLE IF EXISTS public.verification_records CASCADE;
DROP TABLE IF EXISTS public.application_status_history CASCADE;
DROP TABLE IF EXISTS public.application_reviews CASCADE;
DROP TABLE IF EXISTS public.application_documents CASCADE;
DROP TABLE IF EXISTS public.application_responses CASCADE;
DROP TABLE IF EXISTS public.onboarding_applications CASCADE;
DROP TABLE IF EXISTS public.onboarding_conditional_rules CASCADE;
DROP TABLE IF EXISTS public.onboarding_fields CASCADE;
DROP TABLE IF EXISTS public.onboarding_sections CASCADE;
DROP TABLE IF EXISTS public.onboarding_template_versions CASCADE;
DROP TABLE IF EXISTS public.onboarding_templates CASCADE;
DROP TABLE IF EXISTS public.product_institution_compatibility CASCADE;
DROP TABLE IF EXISTS public.product_versions CASCADE;
DROP TABLE IF EXISTS public.gbs_products CASCADE;
DROP TABLE IF EXISTS public.institution_profiles CASCADE;
DROP TABLE IF EXISTS public.institution_categories CASCADE;
DROP TABLE IF EXISTS public.system_settings CASCADE;

ALTER TABLE public.subscriptions
  DROP COLUMN IF EXISTS last_renewal_plan,
  DROP COLUMN IF EXISTS data_preserved_locked_at,
  DROP COLUMN IF EXISTS is_lifetime;

ALTER TABLE public.subscription_plans
  DROP COLUMN IF EXISTS lifetime_price_usd,
  DROP COLUMN IF EXISTS twelve_month_price_usd,
  DROP COLUMN IF EXISTS eight_month_price_usd,
  DROP COLUMN IF EXISTS four_month_price_usd;
