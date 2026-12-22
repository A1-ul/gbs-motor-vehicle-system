-- Rollback 026: Remove Phase 17 Encrypted Backup Governance, Restore Drills & Controlled Deployments tables
DROP TABLE IF EXISTS cde_controlled_deployments CASCADE;
DROP TABLE IF EXISTS cde_restore_drills CASCADE;
DROP TABLE IF EXISTS cde_backup_governance_records CASCADE;
DROP TABLE IF EXISTS cde_dr_policies CASCADE;
