'use strict';

process.env.NODE_ENV = 'test';

const fs = require('fs');
const path = require('path');
const { config } = require('../config/env');
const { query, closePool } = require('../config/database');
const { closeDemoPool } = require('../config/demo-database');
const { migrateUp, seedReferenceCatalogs } = require('../../../scripts/run-migrations');
const {
  GBS_COMPANY_AGENT_MOMO,
  PAYMENT_STATES_11,
  assertNoForbiddenSecretFields,
  validateAndNormalizeGhanaMomoNumber,
  getProviderReadinessMatrix,
  resolveAuthorizationFallback,
  initiateWithProviderAdapter
} = require('../payments/payment-providers.service');

jest.setTimeout(45000);

describe('Phase 102 (Payment Command Engine Phase 2) — Migration 037 Schema, Agent MoMo 0554594193 & Provider Adapters', () => {
  beforeAll(async () => {
    await migrateUp({ silent: true });
    await seedReferenceCatalogs({ silent: true });
  });

  afterAll(async () => {
    await closeDemoPool().catch(() => {});
    await closePool();
  });

  test('1. Migration 037 + 037_down.sql exist paired and create multi-gateway tables & Company Agent MoMo 0554594193 configs', async () => {
    const migDir = path.resolve(__dirname, '../../../database/migrations');
    const downDir = path.resolve(__dirname, '../../../database/rollbacks');
    const ups = fs.readdirSync(migDir).filter((f) => /^\d+_.*\.sql$/.test(f)).sort();
    const downs = fs.readdirSync(downDir).filter((f) => /^\d+_down\.sql$/.test(f)).sort();
    expect(ups.length).toBeGreaterThanOrEqual(37);
    expect(downs.length).toBe(ups.length);

    const gwRes = await query(`SELECT provider_code, company_agent_momo_number, company_agent_momo_name FROM payment_gateway_configs ORDER BY provider_code ASC`);
    expect(gwRes.rows.length).toBe(9);
    const mtnRow = gwRes.rows.find((r) => r.provider_code === 'MTN_MOMO');
    expect(mtnRow.company_agent_momo_number).toBe('0554594193');
    expect(mtnRow.company_agent_momo_name).toBe('Gabriel Kubi Osei-Appiah');

    for (const tbl of ['payment_gateway_configs', 'payment_invoices', 'payment_transactions_ledger', 'bank_payment_submissions', 'payment_webhook_deliveries']) {
      const check = await query(`SELECT to_regclass($1) AS t`, [`public.${tbl}`]);
      expect(check.rows[0].t).toBe(tbl);
    }
  });

  test('2. Provider adapters validate Ghana MoMo numbers, reject PIN/CVV/PAN fields, expose 11 states & report truthful fallback without fake payment confirmation', async () => {
    expect(GBS_COMPANY_AGENT_MOMO.number).toBe('0554594193');
    expect(GBS_COMPANY_AGENT_MOMO.accountName).toBe('Gabriel Kubi Osei-Appiah');
    expect(PAYMENT_STATES_11).toHaveLength(11);

    // Valid MTN, Telecel, AT Money Ghana formats normalize cleanly
    expect(validateAndNormalizeGhanaMomoNumber('+233 55 459 4193', 'MTN_MOMO').local).toBe('0554594193');
    expect(validateAndNormalizeGhanaMomoNumber('0201234567', 'TELECEL_CASH').e164).toBe('+233201234567');
    expect(validateAndNormalizeGhanaMomoNumber('0271234567', 'AT_MONEY').masked).toBe('027****567');

    // Mismatched network prefix or malformed number rejected cleanly with 400 INVALID_GHANA_MOMO_NUMBER
    expect(() => validateAndNormalizeGhanaMomoNumber('0201234567', 'MTN_MOMO')).toThrow(/does not belong to MTN_MOMO/i);
    expect(() => validateAndNormalizeGhanaMomoNumber('12345', 'MTN_MOMO')).toThrow(/10-digit Ghanaian/i);

    // Strictly blocks PIN / CVV / Card Number / OTP storage
    expect(() => assertNoForbiddenSecretFields({ momoPin: '1234' })).toThrow(/never be collected/i);
    expect(() => assertNoForbiddenSecretFields({ cvv: '999' })).toThrow(/never be collected/i);
    expect(() => assertNoForbiddenSecretFields({ cardNumber: '4111' })).toThrow(/never be collected/i);

    // Truthful readiness & intelligent fallback when gateway secrets are unconfigured
    const matrix = getProviderReadinessMatrix();
    expect(matrix.companyAgentMomo.number).toBe('0554594193');
    expect(matrix.providers.length).toBe(9);

    const bankFallback = resolveAuthorizationFallback({ providerCode: 'BANK_DEPOSIT', paymentMethod: 'BANK_DEPOSIT', gatewayConfigured: true });
    expect(bankFallback.authorizationMode).toBe('REFERENCE_SUBMISSION');

    // Adapter NEVER returns SUCCESSFUL on unconfigured gateway initiation
    const prevKey = config.integrations.payments.paystackSecretKey;
    const prevConf = config.integrations.payments.paystackConfigured;
    config.integrations.payments.paystackSecretKey = '';
    config.integrations.payments.paystackConfigured = false;
    try {
      const initOut = await initiateWithProviderAdapter({
        paymentReference: 'GBS-TEST-UNCONF-001',
        providerCode: 'MTN_MOMO',
        paymentMethod: 'MTN_MOMO',
        amount: 150,
        currency: 'GHS',
        momoPhoneLocal: '0554594193',
        appUnavailable: true
      });
      expect(initOut.transactionStatus).toBe('REQUIRES_CUSTOMER_ACTION');
      expect(initOut.transactionStatus).not.toBe('SUCCESSFUL');
      expect(initOut.authorizationInstruction).toContain('0554594193');
      expect(initOut.authorizationInstruction).toContain('Gabriel Kubi Osei-Appiah');
    } finally {
      config.integrations.payments.paystackSecretKey = prevKey;
      config.integrations.payments.paystackConfigured = prevConf;
    }
  });
});
