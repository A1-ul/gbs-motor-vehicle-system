-- Rollback Migration 016: Drops ONLY Layer A cde_* identity/auth tables (001-015 untouched)
DROP TABLE IF EXISTS cde_managed_secrets_meta CASCADE;
DROP TABLE IF EXISTS cde_dual_approvals CASCADE;
DROP TABLE IF EXISTS cde_recovery_codes CASCADE;
DROP TABLE IF EXISTS cde_google_oauth_connections CASCADE;
DROP TABLE IF EXISTS cde_webauthn_credentials CASCADE;
DROP TABLE IF EXISTS cde_camera_verifications CASCADE;
DROP TABLE IF EXISTS cde_developer_sessions CASCADE;
DROP TABLE IF EXISTS cde_developer_identities CASCADE;
DROP TABLE IF EXISTS cde_developer_roles CASCADE;
