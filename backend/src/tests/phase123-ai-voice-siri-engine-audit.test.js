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
const { signAccessToken } = require('../security/token.service');

describe('Phase 123 — Command 13 (GBS AI Assistant / Siri Engine): Attendance & Payment Live Intelligence, Extended Module Navigation & UI Hygiene', () => {
  let app;
  let tenantId;
  let adminToken;
  let ownerToken;
  let adminUserId;

  async function cleanup() {
    await query("DELETE FROM gbs_ai_voice_audit_logs WHERE tenant_id IN (SELECT id FROM tenants WHERE tenant_code = 'GBS-P123-AI')").catch(() => {});
    await query("DELETE FROM gbs_ai_conversation_turns WHERE tenant_id IN (SELECT id FROM tenants WHERE tenant_code = 'GBS-P123-AI')").catch(() => {});
    await query("DELETE FROM gbs_ai_voice_sessions WHERE tenant_id IN (SELECT id FROM tenants WHERE tenant_code = 'GBS-P123-AI')").catch(() => {});
    await query("DELETE FROM payment_transactions_ledger WHERE tenant_id IN (SELECT id FROM tenants WHERE tenant_code = 'GBS-P123-AI')").catch(() => {});
    await query("DELETE FROM payment_invoices WHERE tenant_id IN (SELECT id FROM tenants WHERE tenant_code = 'GBS-P123-AI')").catch(() => {});
    await query("DELETE FROM staff_attendance_logs WHERE tenant_id IN (SELECT id FROM tenants WHERE tenant_code = 'GBS-P123-AI')").catch(() => {});
    await query("DELETE FROM users WHERE tenant_id IN (SELECT id FROM tenants WHERE tenant_code = 'GBS-P123-AI')").catch(() => {});
    await query("DELETE FROM subscriptions WHERE tenant_id IN (SELECT id FROM tenants WHERE tenant_code = 'GBS-P123-AI')").catch(() => {});
    await query("DELETE FROM tenants WHERE tenant_code = 'GBS-P123-AI'").catch(() => {});
  }

  beforeAll(async () => {
    await migrateUp({ silent: true });
    await seedReferenceCatalogs({ silent: true });
    await cleanup();

    const tRes = await query(
      `INSERT INTO tenants (tenant_uid, tenant_code, institution_uid, subscription_uid, name, status)
       VALUES ('TEN-2026-P123', 'GBS-P123-AI', 'INS-2026-P123', 'SUB-2026-P123', 'Phase 123 Voice Fleet', 'ACTIVE_PAID')
       RETURNING id`
    );
    tenantId = tRes.rows[0].id;
    const passHash = await hashPassword('Phase123Pass#2026');
    const aRes = await query(
      `INSERT INTO users (tenant_id, role_code, full_name, email, password_hash, email_verified, approval_status, account_status)
       VALUES ($1, 'TENANT_ADMIN', 'Voice Admin', 'admin@p123.local', $2, TRUE, 'APPROVED', 'ACTIVE') RETURNING id`,
      [tenantId, passHash]
    );
    const oRes = await query(
      `INSERT INTO users (tenant_id, role_code, full_name, email, password_hash, email_verified, approval_status, account_status)
       VALUES ($1, 'VEHICLE_OWNER', 'Voice Owner', 'owner@p123.local', $2, TRUE, 'APPROVED', 'ACTIVE') RETURNING id`,
      [tenantId, passHash]
    );
    adminUserId = aRes.rows[0].id;
    adminToken = signAccessToken({ userId: adminUserId, tenantId, roleCode: 'TENANT_ADMIN' });
    ownerToken = signAccessToken({ userId: oRes.rows[0].id, tenantId, roleCode: 'VEHICLE_OWNER' });

    // Seed 1 attendance clock-in today + 1 partially paid invoice (GHS 150 paid, GHS 100 outstanding) + 1 pending tx (GHS 100)
    await query(
      `INSERT INTO staff_attendance_logs
        (tenant_id, user_id, action_type, attendance_status, captured_latitude, captured_longitude, distance_meters, within_geofence)
       VALUES ($1, $2, 'CLOCK_IN', 'ON_TIME', 5.6037, -0.187, 12.5, TRUE)`,
      [tenantId, adminUserId]
    );
    const inv = await query(
      `INSERT INTO payment_invoices
        (tenant_id, payer_user_id, channel_type, service_category, description, currency, total_amount, paid_amount, outstanding_balance, invoice_status)
       VALUES ($1, $2, 'WORKSHOP_SERVICE', 'DIAGNOSTIC_SCAN', 'ECM Scan Invoice', 'GHS', 250, 150, 100, 'PARTIALLY_PAID')
       RETURNING id`,
      [tenantId, adminUserId]
    );
    await query(
      `INSERT INTO payment_transactions_ledger
        (payment_reference, tenant_id, payment_invoice_id, payer_user_id, channel_type, provider_code, payment_method, currency, amount, transaction_status, confirmed_at)
       VALUES
         ('P123-PAID-01', $1, $2, $3, 'WORKSHOP_SERVICE', 'MTN_MOMO', 'MTN_MOMO', 'GHS', 150, 'SUCCESSFUL', NOW()),
         ('P123-PEND-02', $1, $2, $3, 'WORKSHOP_SERVICE', 'MTN_MOMO', 'MTN_MOMO', 'GHS', 100, 'PENDING', NULL)`,
      [tenantId, inv.rows[0].id, adminUserId]
    );

    app = createApp();
  });

  afterAll(async () => {
    await cleanup();
    await closeDemoPool().catch(() => {});
    await closePool();
  });

  test('1. Hey GBS retrieves live Attendance & Payment summaries (distinguishing collected vs outstanding vs pending) and resolves all upgraded dashboard routes', async () => {
    // A. Navigation map includes newly upgraded modules (attendance, heavy, cctv, brandingIds, support) and NEVER Developer routes
    const navRes = await request(app)
      .get('/api/v1/ai-voice/registry/navigation-map')
      .set('Authorization', `Bearer ${adminToken}`);
    expect(navRes.statusCode).toBe(200);
    const modIds = navRes.body.navigationMap.modules.map((m) => m.moduleId);
    expect(modIds).toEqual(expect.arrayContaining(['attendance', 'heavy', 'cctv', 'brandingIds', 'support', 'migration', 'billing']));
    expect(JSON.stringify(navRes.body)).not.toContain('/gbs-dev-portal');

    // B. Voice conversational query: today's attendance -> verified count + attendance route
    const attVoice = await request(app)
      .post('/api/v1/ai-voice/converse')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ utterance: "Show me today's attendance summary" });
    expect(attVoice.statusCode).toBe(200);
    expect(attVoice.body.verified).toBe(true);
    expect(attVoice.body.data.todayClockIns).toBe(1);
    expect(attVoice.body.navigationTarget).toBe('/dashboard/admin/attendance');

    // Vehicle Owner asking for staff attendance must be denied (403 PERMISSION_DENIED)
    const ownerAttDenied = await request(app)
      .post('/api/v1/ai-voice/converse')
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({ utterance: "Show me today's attendance summary" });
    expect(ownerAttDenied.statusCode).toBe(403);

    // C. Voice payment summary distinguishes GHS 150.00 collected vs GHS 100.00 outstanding vs GHS 100.00 pending!
    const payVoice = await request(app)
      .post('/api/v1/ai-voice/converse')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ utterance: 'How much payments collected and outstanding balance?' });
    expect(payVoice.statusCode).toBe(200);
    expect(payVoice.body.data.verifiedCollectedGhs).toBe(150);
    expect(payVoice.body.data.outstandingBalanceGhs).toBe(100);
    expect(payVoice.body.data.pendingInitiatedGhs).toBe(100);
    expect(payVoice.body.spokenSummary).toContain('150.00');
    expect(payVoice.body.spokenSummary).toContain('100.00');
    expect(payVoice.body.navigationTarget).toBe('/dashboard/admin/billing');

    // D. Natural conversational greeting ("how are you") responds rationally
    const greetVoice = await request(app)
      .post('/api/v1/ai-voice/converse')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ utterance: 'How are you today?' });
    expect(greetVoice.statusCode).toBe(200);
    expect(greetVoice.body.spokenSummary).toMatch(/doing great|ready to assist/i);
  });

  test('2. HeyGbsVoiceAssistant & GuideAndVoiceDrawer maintain zero native HTML title= tooltips', () => {
    const root = path.resolve(__dirname, '../../..');
    for (const rel of [
      'frontend/src/components/ai_voice/HeyGbsVoiceAssistant.jsx',
      'frontend/src/components/GuideAndVoiceDrawer.jsx'
    ]) {
      const src = fs.readFileSync(path.join(root, rel), 'utf8');
      expect(src).not.toMatch(/<[a-z][^>]*\stitle=/);
    }
  });
});
