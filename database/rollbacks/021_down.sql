-- Rollback 021: Remove Phase 12 Global Currency Management & Multilingual tables
DROP TABLE IF EXISTS cde_tenant_locale_preferences CASCADE;
DROP TABLE IF EXISTS cde_translations CASCADE;
DROP TABLE IF EXISTS cde_language_packs CASCADE;
DROP TABLE IF EXISTS cde_exchange_rates CASCADE;
DROP TABLE IF EXISTS cde_currencies CASCADE;
