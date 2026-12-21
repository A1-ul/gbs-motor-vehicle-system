-- =============================================================================
-- Rollback 012: Blueprint Expansion II — Media Assets & AI Visual/Audio Diagnostics
-- =============================================================================

ALTER TABLE public.consultation_artifacts
  DROP COLUMN IF EXISTS media_asset_id;

DROP TABLE IF EXISTS public.ai_media_diagnostics;
DROP TABLE IF EXISTS public.media_assets;
