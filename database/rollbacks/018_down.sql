-- Rollback 018: Remove Phase 9 Intrusion Detection, Fraud Monitoring & SOC tables
DROP TABLE IF EXISTS cde_soc_lockdowns CASCADE;
DROP TABLE IF EXISTS cde_failed_login_tracker CASCADE;
DROP TABLE IF EXISTS cde_security_incidents CASCADE;
DROP TABLE IF EXISTS cde_soc_risk_policies CASCADE;
