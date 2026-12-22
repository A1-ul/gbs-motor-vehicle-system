-- Rollback 019: Remove Phase 10 Global Configurable Pricing Engine & Backend Payment Verification tables
DROP TABLE IF EXISTS cde_payment_receipts CASCADE;
DROP TABLE IF EXISTS cde_payment_transactions CASCADE;
DROP TABLE IF EXISTS cde_global_invoices CASCADE;
DROP TABLE IF EXISTS cde_tenant_pricing_agreements CASCADE;
DROP TABLE IF EXISTS cde_pricing_plans CASCADE;
