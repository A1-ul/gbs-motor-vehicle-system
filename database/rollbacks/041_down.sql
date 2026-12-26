-- =============================================================================
-- Rollback 041: Universal Dynamic Personalised Login Background System
-- =============================================================================

DELETE FROM public.rcce_response_catalogue
WHERE response_code IN (
  'LOGIN_BG_UPLOADED',
  'LOGIN_BG_REMOVED',
  'LOGIN_BG_INVALID_IMAGE',
  'LOGIN_BG_POLICY_UPDATED'
);

DROP INDEX IF EXISTS public.idx_login_background_events_type_created;
DROP INDEX IF EXISTS public.idx_login_background_events_tenant_created;
DROP INDEX IF EXISTS public.idx_users_email_lower_tenant;
DROP INDEX IF EXISTS public.idx_user_profile_images_tenant_created;
DROP INDEX IF EXISTS public.idx_user_profile_images_user_active;

DROP TABLE IF EXISTS public.login_background_events;

ALTER TABLE public.tenants
  DROP COLUMN IF EXISTS require_profile_photo_for_staff,
  DROP COLUMN IF EXISTS personalised_login_bg_policy_enabled;

ALTER TABLE public.users
  DROP COLUMN IF EXISTS profile_image_updated_at,
  DROP COLUMN IF EXISTS profile_image_version,
  DROP COLUMN IF EXISTS personalised_login_background_enabled,
  DROP COLUMN IF EXISTS profile_image_id;

DROP TABLE IF EXISTS public.user_profile_images;
