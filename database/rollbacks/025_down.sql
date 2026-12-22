-- Rollback 025: Remove Phase 16 Tamper-Evident Audit Ledger & Central Live Multi-System Monitoring tables
DROP TABLE IF EXISTS cde_monitoring_alerts CASCADE;
DROP TABLE IF EXISTS cde_system_health_snapshots CASCADE;
DROP TRIGGER IF EXISTS trg_cde_immutable_audit_no_modify ON cde_immutable_audit_ledger;
DROP TABLE IF EXISTS cde_immutable_audit_ledger CASCADE;
DROP FUNCTION IF EXISTS cde_prevent_audit_tampering();
