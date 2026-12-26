-- Migration 037: Multi-Gateway Payment Engine Schema, Channels, 11-State Ledger, Bank Submissions & Webhook Retries
BEGIN;

CREATE TABLE IF NOT EXISTS payment_gateway_configs (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  provider_code VARCHAR(40) NOT NULL UNIQUE CHECK (
    provider_code IN (
      'PAYSTACK', 'HUBTEL', 'MTN_MOMO', 'TELECEL_CASH', 'AT_MONEY',
      'VISA', 'MASTERCARD', 'BANK_TRANSFER', 'BANK_DEPOSIT'
    )
  ),
  display_name VARCHAR(160) NOT NULL,
  is_enabled BOOLEAN NOT NULL DEFAULT TRUE,
  supported_methods JSONB NOT NULL DEFAULT '[]'::jsonb,
  supported_currencies JSONB NOT NULL DEFAULT '["GHS","USD"]'::jsonb,
  supports_phone_prompt BOOLEAN NOT NULL DEFAULT FALSE,
  supports_hosted_checkout BOOLEAN NOT NULL DEFAULT FALSE,
  supports_ussd_fallback BOOLEAN NOT NULL DEFAULT FALSE,
  supports_manual_reference BOOLEAN NOT NULL DEFAULT FALSE,
  required_env_vars JSONB NOT NULL DEFAULT '[]'::jsonb,
  company_agent_momo_number VARCHAR(32),
  company_agent_momo_name VARCHAR(160),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

INSERT INTO payment_gateway_configs (
  provider_code, display_name, is_enabled, supported_methods, supported_currencies,
  supports_phone_prompt, supports_hosted_checkout, supports_ussd_fallback, supports_manual_reference,
  required_env_vars, company_agent_momo_number, company_agent_momo_name
)
VALUES
  ('PAYSTACK', 'Paystack (Cards & Ghana MoMo)', TRUE, '["MTN_MOMO","TELECEL_CASH","AT_MONEY","VISA","MASTERCARD","BANK_TRANSFER"]'::jsonb, '["GHS","USD"]'::jsonb, TRUE, TRUE, TRUE, FALSE, '["PAYSTACK_SECRET_KEY","PAYSTACK_PUBLIC_KEY"]'::jsonb, '0554594193', 'Gabriel Kubi Osei-Appiah'),
  ('HUBTEL', 'Hubtel Payment Gateway', TRUE, '["MTN_MOMO","TELECEL_CASH","AT_MONEY","VISA","MASTERCARD"]'::jsonb, '["GHS"]'::jsonb, TRUE, TRUE, TRUE, FALSE, '["HUBTEL_CLIENT_ID","HUBTEL_CLIENT_SECRET","HUBTEL_MERCHANT_ACCOUNT"]'::jsonb, '0554594193', 'Gabriel Kubi Osei-Appiah'),
  ('MTN_MOMO', 'MTN Mobile Money (Agent 0554594193)', TRUE, '["MTN_MOMO"]'::jsonb, '["GHS"]'::jsonb, TRUE, FALSE, TRUE, TRUE, '["MTN_MOMO_SUBSCRIPTION_KEY","MTN_MOMO_API_USER"]'::jsonb, '0554594193', 'Gabriel Kubi Osei-Appiah'),
  ('TELECEL_CASH', 'Telecel Cash', TRUE, '["TELECEL_CASH"]'::jsonb, '["GHS"]'::jsonb, TRUE, FALSE, TRUE, TRUE, '["PAYSTACK_SECRET_KEY"]'::jsonb, '0554594193', 'Gabriel Kubi Osei-Appiah'),
  ('AT_MONEY', 'AT Money (AirtelTigo)', TRUE, '["AT_MONEY"]'::jsonb, '["GHS"]'::jsonb, TRUE, FALSE, TRUE, TRUE, '["PAYSTACK_SECRET_KEY"]'::jsonb, '0554594193', 'Gabriel Kubi Osei-Appiah'),
  ('VISA', 'Visa Card Checkout (Tokenized)', TRUE, '["VISA"]'::jsonb, '["GHS","USD"]'::jsonb, FALSE, TRUE, FALSE, FALSE, '["PAYSTACK_SECRET_KEY"]'::jsonb, NULL, NULL),
  ('MASTERCARD', 'Mastercard Checkout (Tokenized)', TRUE, '["MASTERCARD"]'::jsonb, '["GHS","USD"]'::jsonb, FALSE, TRUE, FALSE, FALSE, '["PAYSTACK_SECRET_KEY"]'::jsonb, NULL, NULL),
  ('BANK_TRANSFER', 'Bank Transfer Verification', TRUE, '["BANK_TRANSFER"]'::jsonb, '["GHS","USD"]'::jsonb, FALSE, FALSE, FALSE, TRUE, '[]'::jsonb, NULL, NULL),
  ('BANK_DEPOSIT', 'Bank Branch Deposit Slip Verification', TRUE, '["BANK_DEPOSIT"]'::jsonb, '["GHS","USD"]'::jsonb, FALSE, FALSE, FALSE, TRUE, '[]'::jsonb, NULL, NULL)
ON CONFLICT (provider_code) DO UPDATE SET
  display_name = EXCLUDED.display_name,
  supported_methods = EXCLUDED.supported_methods,
  company_agent_momo_number = COALESCE(EXCLUDED.company_agent_momo_number, payment_gateway_configs.company_agent_momo_number),
  company_agent_momo_name = COALESCE(EXCLUDED.company_agent_momo_name, payment_gateway_configs.company_agent_momo_name),
  updated_at = NOW();

CREATE TABLE IF NOT EXISTS payment_invoices (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  invoice_uid VARCHAR(64) NOT NULL UNIQUE DEFAULT ('PINV-' || UPPER(SUBSTRING(REPLACE(gen_random_uuid()::text, '-', ''), 1, 12))),
  tenant_id UUID NOT NULL REFERENCES tenants(id) ON DELETE RESTRICT,
  subscription_invoice_id UUID REFERENCES invoices(id) ON DELETE SET NULL,
  machine_id UUID REFERENCES registered_machines(id) ON DELETE SET NULL,
  payer_user_id UUID REFERENCES users(id) ON DELETE SET NULL,
  channel_type VARCHAR(32) NOT NULL CHECK (channel_type IN ('WORKSHOP_SERVICE', 'GBS_SUBSCRIPTION', 'BANK_SETTLEMENT')),
  service_category VARCHAR(48) NOT NULL DEFAULT 'DIAGNOSTIC_SCAN' CHECK (
    service_category IN (
      'DIAGNOSTIC_SCAN', 'REPAIR_SERVICE', 'SPARE_PARTS', 'HEAVY_DUTY_INSPECTION',
      'MONTHLY_SUBSCRIPTION', 'RENEWAL_PLAN', 'SYSTEM_ACTIVATION', 'OTHER_SERVICE'
    )
  ),
  description TEXT NOT NULL,
  currency VARCHAR(8) NOT NULL DEFAULT 'GHS',
  total_amount NUMERIC(12, 2) NOT NULL CHECK (total_amount > 0),
  paid_amount NUMERIC(12, 2) NOT NULL DEFAULT 0 CHECK (paid_amount >= 0),
  outstanding_balance NUMERIC(12, 2) NOT NULL CHECK (outstanding_balance >= 0),
  allow_partial_payment BOOLEAN NOT NULL DEFAULT TRUE,
  invoice_status VARCHAR(24) NOT NULL DEFAULT 'UNPAID' CHECK (
    invoice_status IN ('UNPAID', 'PARTIALLY_PAID', 'PAID', 'VOID', 'REFUNDED', 'OVERDUE')
  ),
  destination_account VARCHAR(64),
  destination_name VARCHAR(160),
  due_at TIMESTAMPTZ,
  paid_at TIMESTAMPTZ,
  record_source VARCHAR(32) NOT NULL DEFAULT 'APPLICATION',
  app_environment VARCHAR(24) NOT NULL DEFAULT 'PRODUCTION',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_payment_invoices_tenant ON payment_invoices(tenant_id, invoice_status, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_payment_invoices_payer ON payment_invoices(tenant_id, payer_user_id, created_at DESC);

CREATE TABLE IF NOT EXISTS payment_transactions_ledger (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  transaction_uid VARCHAR(64) NOT NULL UNIQUE DEFAULT ('PTX-' || UPPER(SUBSTRING(REPLACE(gen_random_uuid()::text, '-', ''), 1, 12))),
  payment_reference VARCHAR(96) NOT NULL UNIQUE,
  idempotency_key VARCHAR(120) UNIQUE,
  tenant_id UUID NOT NULL REFERENCES tenants(id) ON DELETE RESTRICT,
  payment_invoice_id UUID NOT NULL REFERENCES payment_invoices(id) ON DELETE RESTRICT,
  payer_user_id UUID REFERENCES users(id) ON DELETE SET NULL,
  channel_type VARCHAR(32) NOT NULL CHECK (channel_type IN ('WORKSHOP_SERVICE', 'GBS_SUBSCRIPTION', 'BANK_SETTLEMENT')),
  provider_code VARCHAR(40) NOT NULL,
  payment_method VARCHAR(40) NOT NULL,
  customer_momo_number VARCHAR(24),
  currency VARCHAR(8) NOT NULL DEFAULT 'GHS',
  amount NUMERIC(12, 2) NOT NULL CHECK (amount > 0),
  transaction_status VARCHAR(32) NOT NULL DEFAULT 'CREATED' CHECK (
    transaction_status IN (
      'CREATED', 'PENDING', 'REQUIRES_CUSTOMER_ACTION', 'PROCESSING',
      'SUCCESSFUL', 'FAILED', 'CANCELLED', 'EXPIRED', 'REVERSED', 'REFUNDED', 'UNDER_REVIEW'
    )
  ),
  authorization_mode VARCHAR(40),
  authorization_instruction TEXT,
  checkout_url TEXT,
  provider_tx_ref VARCHAR(160),
  destination_account VARCHAR(64),
  destination_name VARCHAR(160),
  receipt_number VARCHAR(64) UNIQUE,
  gateway_response_json JSONB NOT NULL DEFAULT '{}'::jsonb,
  failure_reason TEXT,
  confirmed_at TIMESTAMPTZ,
  refunded_at TIMESTAMPTZ,
  refund_reason TEXT,
  record_source VARCHAR(32) NOT NULL DEFAULT 'APPLICATION',
  app_environment VARCHAR(24) NOT NULL DEFAULT 'PRODUCTION',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_pay_tx_tenant_status ON payment_transactions_ledger(tenant_id, transaction_status, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_pay_tx_invoice ON payment_transactions_ledger(payment_invoice_id, created_at DESC);

CREATE TABLE IF NOT EXISTS bank_payment_submissions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  submission_uid VARCHAR(64) NOT NULL UNIQUE DEFAULT ('BNK-' || UPPER(SUBSTRING(REPLACE(gen_random_uuid()::text, '-', ''), 1, 10))),
  tenant_id UUID NOT NULL REFERENCES tenants(id) ON DELETE RESTRICT,
  payment_invoice_id UUID NOT NULL REFERENCES payment_invoices(id) ON DELETE RESTRICT,
  transaction_id UUID NOT NULL REFERENCES payment_transactions_ledger(id) ON DELETE RESTRICT,
  submitted_by_user_id UUID REFERENCES users(id) ON DELETE SET NULL,
  channel_kind VARCHAR(32) NOT NULL CHECK (channel_kind IN ('BANK_TRANSFER', 'BANK_DEPOSIT', 'MOMO_AGENT_TRANSFER')),
  institution_or_network VARCHAR(120) NOT NULL,
  payer_reference VARCHAR(120) NOT NULL,
  submitted_amount NUMERIC(12, 2) NOT NULL CHECK (submitted_amount > 0),
  currency VARCHAR(8) NOT NULL DEFAULT 'GHS',
  proof_notes TEXT,
  proof_attachment_name VARCHAR(180),
  verification_status VARCHAR(24) NOT NULL DEFAULT 'UNDER_REVIEW' CHECK (
    verification_status IN ('UNDER_REVIEW', 'VERIFIED', 'REJECTED')
  ),
  verified_by_actor_type VARCHAR(24),
  verified_by_id UUID,
  review_notes TEXT,
  verified_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_bank_sub_tenant_status ON bank_payment_submissions(tenant_id, verification_status, created_at DESC);

CREATE TABLE IF NOT EXISTS payment_webhook_deliveries (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  provider_code VARCHAR(40) NOT NULL,
  external_event_id VARCHAR(160),
  payment_reference VARCHAR(96),
  signature_valid BOOLEAN NOT NULL DEFAULT FALSE,
  delivery_status VARCHAR(32) NOT NULL CHECK (
    delivery_status IN ('VERIFIED', 'REJECTED_SIGNATURE', 'DUPLICATE_IGNORED', 'FAILED_RETRY_SCHEDULED', 'RECONCILED')
  ),
  retry_count INTEGER NOT NULL DEFAULT 0,
  next_retry_at TIMESTAMPTZ,
  error_message TEXT,
  payload_json JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_pay_webhooks_ref ON payment_webhook_deliveries(payment_reference, created_at DESC);

INSERT INTO rcce_response_catalogue (
  response_code, category, http_status, default_message, severity, is_active
)
VALUES
  ('INVALID_GHANA_MOMO_NUMBER', 'PAYMENT', 400, 'Please enter a valid 10-digit Ghanaian mobile money phone number matching the selected network.', 'WARNING', TRUE),
  ('INVALID_PAYMENT_METHOD', 'PAYMENT', 400, 'Selected payment method is not enabled or supported by this provider.', 'WARNING', TRUE),
  ('PAYMENT_SENSITIVE_FIELD_FORBIDDEN', 'AUTHORIZATION', 400, 'Never submit MoMo PINs, card numbers, CVVs, or OTP banking credentials inside GBS.', 'CRITICAL', TRUE)
ON CONFLICT (response_code) DO UPDATE SET
  category = EXCLUDED.category,
  http_status = EXCLUDED.http_status,
  default_message = EXCLUDED.default_message,
  severity = EXCLUDED.severity,
  is_active = EXCLUDED.is_active;

COMMIT;
