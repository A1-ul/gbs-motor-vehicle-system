-- =============================================================================
-- Rollback 029: Revert GBS Central System Response, Control & Communication Engine
-- =============================================================================

DROP TABLE IF EXISTS rcce_domain_events CASCADE;
DROP TABLE IF EXISTS rcce_idempotency_records CASCADE;
DROP TABLE IF EXISTS rcce_response_catalogue CASCADE;
