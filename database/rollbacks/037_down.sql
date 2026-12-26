-- Rollback Migration 037: Multi-Gateway Payment Engine
BEGIN;

DELETE FROM rcce_response_catalogue
WHERE response_code IN (
  'INVALID_GHANA_MOMO_NUMBER',
  'INVALID_PAYMENT_METHOD',
  'PAYMENT_SENSITIVE_FIELD_FORBIDDEN'
);

DROP TABLE IF EXISTS payment_webhook_deliveries CASCADE;
DROP TABLE IF EXISTS bank_payment_submissions CASCADE;
DROP TABLE IF EXISTS payment_transactions_ledger CASCADE;
DROP TABLE IF EXISTS payment_invoices CASCADE;
DROP TABLE IF EXISTS payment_gateway_configs CASCADE;

COMMIT;
