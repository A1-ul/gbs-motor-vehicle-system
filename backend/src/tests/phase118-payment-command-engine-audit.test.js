'use strict';

process.env.NODE_ENV = 'test';

const fs = require('fs');
const path = require('path');
const request = require('supertest');
const { createApp } = require('../app');
const { query, closePool } = require('../config/database');
const { closeDemoPool } = require('../config/demo-database');
const { migrateUp, seedReferenceCatalogs } = require('../../../scripts/run-migrations');
const { hashPassword } = require('../security/password.service');
const { signAccessToken, signDeveloperToken } = require('../security/token.service');

describe('Phase 118 — Command 6 (Payment Command Engine 6): Automatic Billing Access Recalculation, Daily/Weekly/Monthly Reports & Webhook Retry/Reconciliation', () => {
  let app;
  let expiredTenantId;
  let suspendedTenantId;
  let expiredAdminToken;
  let suspendedAdminToken;
  let devToken;
  let devAccountId;
  let devDeviceId;
  let devSessionId;

  async function cleanup() {
    for (const code of ['GBS-P118-EXP', 'GBS-P118-SUS']) {
      await query('DELETE FROM payment_webhook_deliveries WHERE payment_reference IN (SELECT payment_reference FROM payment_transactions_ledger WHERE tenant_id IN (SELECT id FROM tenants WHERE tenant_code = $1))', [code]);
      await query('DELETE FROM bank_payment_submissions WHERE tenant_id IN (SELECT id FROM tenants WHERE tenant_code = $1)', [code]);
      await query('DELETE FROM payment_transactions_ledger WHERE tenant_id IN (SELECT id FROM tenants WHERE tenant_code = $1)', [code]);
      await query('DELETE FROM payment_invoices WHERE tenant_id IN (SELECT id FROM tenants WHERE tenant_code = $1)', [code]);
      await query('DELETE FROM subscriptions WHERE tenant_id IN (SELECT id FROM tenants WHERE tenant_code = $1)', [code]);
      await query('DELETE FROM audit_logs WHERE tenant_id IN (SELECT id FROM tenants WHERE tenant_code = $1)', [code]);
      await query('DELETE FROM notifications WHERE tenant_id IN (SELECT id FROM tenants WHERE tenant_code = $1)', [code]);
      await query('DELETE FROM users WHERE tenant_id IN (SELECT id FROM tenants WHERE tenant_code = $1)', [code]);
      await query('DELETE FROM tenants WHERE tenant_code = $1', [code]);
    }
  }

  beforeAll(async () => {
    await migrateUp({ silent: true });
    await seedReferenceCatalogs({ silent: true });
    await cleanup();

    const planId = (await query('SELECT id FROM subscription_plans WHERE is_active = TRUE LIMIT 1')).rows[0].id;
    const passHash = await hashPassword('Phase118Pass#2026');

    const tExp = await query(
      `INSERT INTO tenants (tenant_uid, tenant_code, institution_uid, subscription_uid, name, status, is_locked, lock_reason)
       VALUES ('TEN-2026-P118E', 'GBS-P118-EXP', 'INS-2026-P118E', 'SUB-2026-P118E', 'Expired Fleet P118', 'TRIAL_EXPIRED', TRUE, 'Trial window elapsed')
       RETURNING id`
    );
    const tSus = await query(
      `INSERT INTO tenants (tenant_uid, tenant_code, institution_uid, subscription_uid, name, status)
       VALUES ('TEN-2026-P118S', 'GBS-P118-SUS', 'INS-2026-P118S', 'SUB-2026-P118S', 'Suspended Fleet P118', 'ACTIVE_PAID')
       RETURNING id`
    );
    expiredTenantId = tExp.rows[0].id;
    suspendedTenantId = tSus.rows[0].id;

    await query(
      `INSERT INTO subscriptions (tenant_id, subscription_uid, plan_id, status, billing_cycle, subscription_end_at, data_preserved_locked_at)
       VALUES
         ($1, 'SUB-2026-P118E', $2, 'TRIAL_EXPIRED', 'MONTHLY', NOW() - INTERVAL '5 days', NOW() - INTERVAL '5 days'),
         ($3, 'SUB-2026-P118S', $2, 'ACTIVE_PAID', 'MONTHLY', NOW() - INTERVAL '5 days', NULL)`,
      [expiredTenantId, planId, suspendedTenantId]
    );

    const uExp = await query(
      `INSERT INTO users (tenant_id, role_code, full_name, email, password_hash, email_verified, approval_status, account_status)
       VALUES ($1, 'TENANT_ADMIN', 'Expired Admin', 'exp@p118.local', $2, TRUE, 'APPROVED', 'ACTIVE') RETURNING id`,
      [expiredTenantId, passHash]
    );
    const uSus = await query(
      `INSERT INTO users (tenant_id, role_code, full_name, email, password_hash, email_verified, approval_status, account_status)
       VALUES ($1, 'TENANT_ADMIN', 'Suspended Admin', 'sus@p118.local', $2, TRUE, 'APPROVED', 'ACTIVE') RETURNING id`,
      [suspendedTenantId, passHash]
    );

    expiredAdminToken = signAccessToken({ userId: uExp.rows[0].id, tenantId: expiredTenantId, roleCode: 'TENANT_ADMIN' });
    suspendedAdminToken = signAccessToken({ userId: uSus.rows[0].id, tenantId: suspendedTenantId, roleCode: 'TENANT_ADMIN' });

    const devRes = await query(
      `INSERT INTO developer_accounts (email, full_name, password_hash, totp_secret_encrypted, mfa_enabled, account_status)
       VALUES ('dev-p118@gbs.local', 'Phase 118 Developer', $1, 'enc_p118_secret', TRUE, 'ACTIVE')
       ON CONFLICT (email) DO UPDATE SET account_status = 'ACTIVE'
       RETURNING id`,
      [passHash]
    );
    devAccountId = devRes.rows[0].id;
    const ddRes = await query(
      `INSERT INTO developer_devices (developer_id, device_fingerprint, device_label, is_verified)
       VALUES ($1, 'P118-DEV-FP', 'Test Dev Box', TRUE)
       ON CONFLICT (developer_id, device_fingerprint) DO UPDATE SET is_verified = TRUE
       RETURNING id`,
      [devAccountId]
    );
    devDeviceId = ddRes.rows[0].id;
    const dsRes = await query(
      `INSERT INTO developer_sessions (developer_id, device_id, token_hash, mfa_verified, expires_at)
       VALUES ($1, $2, $3, TRUE, NOW() + INTERVAL '2 hours') RETURNING id`,
      [devAccountId, devDeviceId, `p118_tok_${Date.now()}`]
    );
    devSessionId = dsRes.rows[0].id;
    devToken = signDeveloperToken({ developerId: devAccountId, sessionId: devSessionId, deviceId: devDeviceId, mfaVerified: true });

    app = createApp();
  });

  afterAll(async () => {
    await cleanup();
    if (devSessionId) await query('DELETE FROM developer_sessions WHERE id = $1', [devSessionId]).catch(() => {});
    if (devDeviceId) await query('DELETE FROM developer_devices WHERE id = $1', [devDeviceId]).catch(() => {});
    if (devAccountId) await query('DELETE FROM developer_accounts WHERE id = $1', [devAccountId]).catch(() => {});
    await closeDemoPool().catch(() => {});
    await closePool();
  });

  test('1. Verified GBS_SUBSCRIPTION settlement automatically unlocks EXPIRED tenant, preserves SUSPENDED administrative lock, and populates Daily/Weekly/Monthly reports', async () => {
    // A. EXPIRED tenant creates GBS_SUBSCRIPTION invoice & submits Agent MoMo 0554594193 reference
    const invRes = await request(app)
      .post('/api/v1/payments/invoices')
      .set('Authorization', `Bearer ${expiredAdminToken}`)
      .send({
        channelType: 'GBS_SUBSCRIPTION',
        serviceCategory: 'MONTHLY_SUBSCRIPTION',
        description: 'Monthly GBS Renewal',
        totalAmount: 450,
        currency: 'GHS'
      });
    expect(invRes.statusCode).toBe(201);

    const initRes = await request(app)
      .post('/api/v1/payments/initiate')
      .set('Authorization', `Bearer ${expiredAdminToken}`)
      .send({
        invoiceId: invRes.body.invoice.id,
        providerCode: 'MTN_MOMO',
        paymentMethod: 'MTN_MOMO',
        amount: 450,
        customerMomoNumber: '0554594193'
      });
    expect(initRes.statusCode).toBe(201);

    const subRes = await request(app)
      .post('/api/v1/payments/bank-submissions')
      .set('Authorization', `Bearer ${expiredAdminToken}`)
      .send({
        transactionId: initRes.body.transaction.id,
        channelKind: 'MOMO_AGENT_TRANSFER',
        institutionOrNetwork: 'MTN MoMo',
        payerReference: 'MOMO-EXP-991122',
        submittedAmount: 450
      });
    expect(subRes.statusCode).toBe(202);

    // Developer verifies -> EXPIRED tenant automatically restored to ACTIVE_PAID!
    const devApprove = await request(app)
      .post(`/api/v1/payments/developer/bank-submissions/${subRes.body.submission.id}/review`)
      .set('Authorization', `Bearer ${devToken}`)
      .send({ decision: 'VERIFIED', reviewNotes: 'Confirmed on 0554594193' });
    expect(devApprove.statusCode).toBe(200);

    const expTenantNow = (await query('SELECT status, is_locked FROM tenants WHERE id = $1', [expiredTenantId])).rows[0];
    expect(expTenantNow.status).toBe('ACTIVE_PAID');
    expect(expTenantNow.is_locked).toBe(false);
    const expSubNow = (await query('SELECT status, subscription_end_at, data_preserved_locked_at FROM subscriptions WHERE tenant_id = $1', [expiredTenantId])).rows[0];
    expect(expSubNow.status).toBe('ACTIVE_PAID');
    expect(expSubNow.data_preserved_locked_at).toBeNull();
    expect(new Date(expSubNow.subscription_end_at).getTime()).toBeGreaterThan(Date.now());

    // Daily / Weekly / Monthly financial breakdown reflects GHS 450
    const repRes = await request(app)
      .get('/api/v1/payments/reports/summary')
      .set('Authorization', `Bearer ${expiredAdminToken}`);
    expect(repRes.statusCode).toBe(200);
    expect(repRes.body.report.periodBreakdown.daily.amount).toBe(450);
    expect(repRes.body.report.periodBreakdown.weekly.amount).toBe(450);
    expect(repRes.body.report.periodBreakdown.monthly.amount).toBe(450);

    // B. Administratively SUSPENDED tenant whose pending payment settles MUST NOT have suspension auto-removed!
    const invSus = await request(app)
      .post('/api/v1/payments/invoices')
      .set('Authorization', `Bearer ${suspendedAdminToken}`)
      .send({
        channelType: 'GBS_SUBSCRIPTION',
        serviceCategory: 'MONTHLY_SUBSCRIPTION',
        description: 'Monthly Renewal Before Administrative Suspension',
        totalAmount: 300,
        currency: 'GHS'
      });
    const initSus = await request(app)
      .post('/api/v1/payments/initiate')
      .set('Authorization', `Bearer ${suspendedAdminToken}`)
      .send({
        invoiceId: invSus.body.invoice.id,
        providerCode: 'BANK_TRANSFER',
        paymentMethod: 'BANK_TRANSFER',
        amount: 300
      });
    const subSus = await request(app)
      .post('/api/v1/payments/bank-submissions')
      .set('Authorization', `Bearer ${suspendedAdminToken}`)
      .send({
        transactionId: initSus.body.transaction.id,
        channelKind: 'BANK_TRANSFER',
        institutionOrNetwork: 'GCB Bank',
        payerReference: 'GCB-SUS-7788',
        submittedAmount: 300
      });
    // Now administratively suspend the tenant before settlement completes
    await query(`UPDATE tenants SET status = 'SUSPENDED', is_locked = TRUE, lock_reason = 'Administrative compliance hold' WHERE id = $1`, [suspendedTenantId]);
    const devApproveSus = await request(app)
      .post(`/api/v1/payments/developer/bank-submissions/${subSus.body.submission.id}/review`)
      .set('Authorization', `Bearer ${devToken}`)
      .send({ decision: 'VERIFIED', reviewNotes: 'Bank slip verified' });
    expect(devApproveSus.statusCode).toBe(200);

    const susTenantNow = (await query('SELECT status, is_locked FROM tenants WHERE id = $1', [suspendedTenantId])).rows[0];
    expect(susTenantNow.status).toBe('SUSPENDED');
    expect(susTenantNow.is_locked).toBe(true);
  });

  test('2. Developer transaction reconciliation & failed signed webhook retry work cleanly while blocking unsigned webhook replay', async () => {
    const inv = await request(app)
      .post('/api/v1/payments/invoices')
      .set('Authorization', `Bearer ${expiredAdminToken}`)
      .send({
        channelType: 'WORKSHOP_SERVICE',
        serviceCategory: 'DIAGNOSTIC_SCAN',
        description: 'Heavy Duty ECM Calibration',
        totalAmount: 200,
        currency: 'GHS'
      });
    const init = await request(app)
      .post('/api/v1/payments/initiate')
      .set('Authorization', `Bearer ${expiredAdminToken}`)
      .send({
        invoiceId: inv.body.invoice.id,
        providerCode: 'PAYSTACK',
        paymentMethod: 'MTN_MOMO',
        amount: 200,
        customerMomoNumber: '0241112233'
      });
    const txRef = init.body.transaction.payment_reference;

    // Developer reconcile check on pending transaction never fakes success
    const recRes = await request(app)
      .post(`/api/v1/payments/developer/transactions/${txRef}/reconcile`)
      .set('Authorization', `Bearer ${devToken}`)
      .send({});
    expect(recRes.statusCode).toBe(200);
    expect(recRes.body.verified).toBe(false);

    // Insert 1 unsigned failed webhook (must be blocked 403) and 1 signed failed webhook (must reconcile!)
    const badWh = await query(
      `INSERT INTO payment_webhook_deliveries (provider_code, external_event_id, payment_reference, signature_valid, delivery_status, error_message)
       VALUES ('PAYSTACK', 'evt_bad_118', $1, FALSE, 'FAILED_RETRY_SCHEDULED', 'Invalid sig') RETURNING id`,
      [txRef]
    );
    const blockedRetry = await request(app)
      .post(`/api/v1/payments/developer/webhooks/${badWh.rows[0].id}/retry`)
      .set('Authorization', `Bearer ${devToken}`)
      .send({});
    expect(blockedRetry.statusCode).toBe(403);

    const goodWh = await query(
      `INSERT INTO payment_webhook_deliveries (provider_code, external_event_id, payment_reference, signature_valid, delivery_status, error_message, payload_json)
       VALUES ('PAYSTACK', 'evt_good_118', $1, TRUE, 'FAILED_RETRY_SCHEDULED', 'Transient DB timeout', '{"status":"success"}'::jsonb) RETURNING id`,
      [txRef]
    );
    const retryRes = await request(app)
      .post(`/api/v1/payments/developer/webhooks/${goodWh.rows[0].id}/retry`)
      .set('Authorization', `Bearer ${devToken}`)
      .send({});
    expect(retryRes.statusCode).toBe(200);
    expect(retryRes.body.webhook.delivery_status).toBe('RECONCILED');
    expect(retryRes.body.webhook.retry_count).toBe(1);
    expect(retryRes.body.transaction.transaction_status).toBe('SUCCESSFUL');
  });

  test('3. Upgraded Payment UI panels contain zero native HTML title= tooltips', () => {
    const files = [
      path.resolve(__dirname, '../../../frontend/src/components/PaymentCommandHubPanel.jsx'),
      path.resolve(__dirname, '../../../frontend/src/pages/developer/DeveloperPaymentsConsoleSection.jsx')
    ];
    for (const f of files) {
      const src = fs.readFileSync(f, 'utf8');
      expect(src).not.toMatch(/<[a-z][^>]*\stitle=/);
    }
  });
});
