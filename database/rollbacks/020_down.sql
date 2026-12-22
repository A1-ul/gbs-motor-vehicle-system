-- Rollback 020: Remove Phase 11 Central License Issuance & Tenant Branding Governance tables
DROP TABLE IF EXISTS cde_tenant_branding_requests CASCADE;
DROP TABLE IF EXISTS cde_tenant_branding_profiles CASCADE;
DROP TABLE IF EXISTS cde_digital_licenses CASCADE;
