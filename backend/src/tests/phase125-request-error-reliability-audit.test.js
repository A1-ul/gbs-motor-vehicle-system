'use strict';

process.env.NODE_ENV = 'test';

const request = require('supertest');
const { createApp } = require('../app');
const { query, closePool } = require('../config/database');
const { migrateUp, seedReferenceCatalogs } = require('../../../scripts/run-migrations');

jest.setTimeout(60000);

describe('Phase 125 (Command 15 Audit) — Complete Integration Inventory, Sensitive Payment Scrubbing & 405 Reliability Telemetry', () => {
  let app;

  beforeAll(async () => {
    await migrateUp({ silent: true });
    await seedReferenceCatalogs({ silent: true });
    app = createApp();
  });

  afterAll(async () => {
    await query(
      `DELETE FROM public.reliability_error_events
       WHERE error_code IN ('PHASE125_SENSITIVE_SCRUB_TEST', 'METHOD_NOT_ALLOWED')
         AND request_path IN ('/phase125-scrub-test', '/api/v1/rcce/status')`
    ).catch(() => {});
    await closePool();
  });

  test('1. GET /api/v1/health/integrations truthfully inventories all 14 active/external adapters including Ghana MoMo, Flutterwave & Bank/Agent verification without secrets', async () => {
    const res = await request(app).get('/api/v1/health/integrations');
    expect(res.status).toBe(200);
    expect(res.body.fakeResponsesPermitted).toBe(false);
    expect(res.body.totalAdapters).toBeGreaterThanOrEqual(14);

    const names = res.body.adapters.map((a) => a.adapter);
    expect(names).toEqual(
      expect.arrayContaining([
        'EMAIL_SMTP',
        'SMS_GATEWAY',
        'PAYSTACK_PAYMENTS',
        'HUBTEL_MOMO_PAYMENTS',
        'MTN_MOMO_DIRECT',
        'FLUTTERWAVE_PAYMENTS',
        'STRIPE_PAYMENTS',
        'BANK_AGENT_MOMO_VERIFICATION',
        'AI_VISION_AUDIO_GEMINI',
        'MAPPING_GEOLOCATION',
        'VCI_HARDWARE_BRIDGE',
        'WHATSAPP_SUPPORT',
        'WEBRTC_TURN_RELAY',
        'REDIS_QUEUE_CACHE'
      ])
    );

    const raw = JSON.stringify(res.body);
    expect(raw).not.toMatch(/sk_live_|pk_live_|whsec_|AIzaSy/i);
  });

  test('2. Client error telemetry scrubs payment PIN/CVV/cardNumber/OTP fields alongside passwords/tokens, and non-probe 405 records telemetry cleanly', async () => {
    const errRes = await request(app)
      .post('/api/v1/health/client-errors')
      .send({
        sourceLayer: 'FRONTEND',
        httpMethod: 'POST',
        requestPath: '/phase125-scrub-test',
        httpStatus: 400,
        errorCode: 'PHASE125_SENSITIVE_SCRUB_TEST',
        message: 'Testing sensitive payment credential scrubbing',
        clientContext: {
          momoPin: '1234',
          cvv: '999',
          cardNumber: '4111-1111-1111-1111',
          otp: '654321',
          safeField: 'kept'
        }
      });
    expect(errRes.status).toBe(202);

    const rowRes = await query(
      `SELECT client_context FROM public.reliability_error_events
       WHERE error_code = 'PHASE125_SENSITIVE_SCRUB_TEST'
       ORDER BY created_at DESC LIMIT 1`
    );
    expect(rowRes.rows.length).toBe(1);
    const ctx = rowRes.rows[0].client_context;
    expect(ctx.momoPin).toBe('[REDACTED]');
    expect(ctx.cvv).toBe('[REDACTED]');
    expect(ctx.cardNumber).toBe('[REDACTED]');
    expect(ctx.otp).toBe('[REDACTED]');
    expect(ctx.safeField).toBe('kept');

    // Non-probe 405 Method Not Allowed returns 405 + Allow header and persists reliability telemetry
    const m405 = await request(app).delete('/api/v1/rcce/status');
    expect(m405.status).toBe(405);
    expect(m405.headers.allow).toContain('GET');

    // Brief yield for async non-blocking insert
    await new Promise((r) => setTimeout(r, 150));
    const m405Row = await query(
      `SELECT http_status, error_code, request_path
       FROM public.reliability_error_events
       WHERE error_code = 'METHOD_NOT_ALLOWED' AND request_path = '/api/v1/rcce/status'
       ORDER BY created_at DESC LIMIT 1`
    );
    expect(m405Row.rows.length).toBe(1);
    expect(m405Row.rows[0].http_status).toBe(405);
  });

  test('3. GET /api/v1/health/http-matrix passes all 22 HTTP status codes (200-504)', async () => {
    const res = await request(app).get('/api/v1/health/http-matrix');
    expect(res.status).toBe(200);
    expect(res.body.totalChecks).toBe(22);
    expect(res.body.passedChecks).toBe(22);
    expect(res.body.failedChecks).toBe(0);
    expect(res.body.allPassed).toBe(true);
  });
});
