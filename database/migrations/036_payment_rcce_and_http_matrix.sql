-- Migration 036: Payment Command Engine RCCE Catalogue & HTTP Status Matrix Codes
BEGIN;

INSERT INTO rcce_response_catalogue (
  response_code, category, http_status, default_message, severity, is_active
)
VALUES
  ('PAYMENT_INITIATED', 'PAYMENT', 201, 'Payment invoice initialized cleanly.', 'INFO', TRUE),
  ('PAYMENT_CREATED', 'PAYMENT', 201, 'Payment transaction created cleanly.', 'INFO', TRUE),
  ('PAYMENT_PENDING', 'PAYMENT', 202, 'Payment is pending gateway authorization.', 'INFO', TRUE),
  ('PAYMENT_REQUIRES_CUSTOMER_ACTION', 'PAYMENT', 202, 'Customer authorization required via phone prompt, USSD, or checkout page.', 'INFO', TRUE),
  ('PAYMENT_PROCESSING', 'PAYMENT', 202, 'Payment is currently being processed by the provider.', 'INFO', TRUE),
  ('PAYMENT_UNDER_REVIEW', 'PAYMENT', 202, 'Payment submission recorded and under verification review.', 'INFO', TRUE),
  ('BANK_REFERENCE_SUBMITTED', 'PAYMENT', 202, 'Bank payment reference submitted cleanly for finance verification.', 'INFO', TRUE),
  ('PAYMENT_SUCCESSFUL', 'PAYMENT', 200, 'Payment verified by provider and settled cleanly.', 'SUCCESS', TRUE),
  ('PAYMENT_PARTIAL_RECORDED', 'PAYMENT', 200, 'Partial payment verified and remaining balance updated.', 'SUCCESS', TRUE),
  ('PAYMENT_DUPLICATE_IGNORED', 'PAYMENT', 200, 'Duplicate payment notification ignored idempotently without double-crediting.', 'INFO', TRUE),
  ('PAYMENT_CANCELLED', 'PAYMENT', 200, 'Payment transaction was cancelled cleanly.', 'WARNING', TRUE),
  ('PAYMENT_REVERSED', 'PAYMENT', 200, 'Payment transaction was reversed cleanly.', 'WARNING', TRUE),
  ('PAYMENT_REFUNDED', 'PAYMENT', 200, 'Payment transaction was refunded cleanly.', 'INFO', TRUE),
  ('PAYMENT_EXPIRED', 'PAYMENT', 408, 'Payment authorization window expired before confirmation.', 'WARNING', TRUE),
  ('PAYMENT_AMOUNT_MISMATCH', 'PAYMENT', 422, 'Payment amount does not match the authoritative database balance.', 'ERROR', TRUE),
  ('INVALID_WEBHOOK_SIGNATURE', 'PAYMENT', 401, 'Payment webhook signature verification failed.', 'CRITICAL', TRUE),
  ('GATEWAY_UNCONFIGURED', 'PAYMENT', 503, 'Payment gateway credentials are not yet configured in environment.', 'WARNING', TRUE),
  ('PAYSTACK_INITIALIZE_FAILED', 'PAYMENT', 502, 'Upstream Paystack gateway failed to initialize transaction.', 'ERROR', TRUE),
  ('PAYSTACK_PAYMENT_NOT_CONFIRMED', 'PAYMENT', 402, 'Paystack transaction has not been confirmed as paid.', 'WARNING', TRUE),
  ('PAYLOAD_TOO_LARGE', 'VALIDATION', 413, 'Request payload exceeds the maximum permitted limit.', 'WARNING', TRUE),
  ('ACCOUNT_LOCKED', 'AUTH', 423, 'Account or security resource is temporarily locked.', 'CRITICAL', TRUE)
ON CONFLICT (response_code) DO UPDATE SET
  category = EXCLUDED.category,
  http_status = EXCLUDED.http_status,
  default_message = EXCLUDED.default_message,
  severity = EXCLUDED.severity,
  is_active = EXCLUDED.is_active;

COMMIT;
