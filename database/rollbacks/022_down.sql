-- Rollback 022: Remove Phase 13 Tenant Location Registration & Mapping tables
DROP TABLE IF EXISTS cde_tenant_location_history CASCADE;
DROP TABLE IF EXISTS cde_tenant_registered_locations CASCADE;
