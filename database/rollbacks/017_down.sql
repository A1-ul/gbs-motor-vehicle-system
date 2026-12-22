-- Rollback Migration 017: Drops ONLY Layer A registry/tenants/commands tables (001-016 untouched)
DROP TABLE IF EXISTS cde_command_nonces CASCADE;
DROP TABLE IF EXISTS cde_signed_commands CASCADE;
DROP TABLE IF EXISTS cde_global_tenants CASCADE;
DROP TABLE IF EXISTS cde_system_credentials CASCADE;
DROP TABLE IF EXISTS cde_registered_systems CASCADE;
