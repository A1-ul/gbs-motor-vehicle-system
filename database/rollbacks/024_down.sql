-- Rollback 024: Remove Phase 15 Company Policy Centre & Central Notification Centre tables
DROP TABLE IF EXISTS cde_central_notifications CASCADE;
DROP TABLE IF EXISTS cde_policy_deliveries CASCADE;
DROP TABLE IF EXISTS cde_company_policies CASCADE;
