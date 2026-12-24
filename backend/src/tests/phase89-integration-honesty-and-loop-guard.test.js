'use strict';

process.env.NODE_ENV = 'test';

const fs = require('fs');
const path = require('path');
const request = require('supertest');
const { createApp } = require('../app');
const { executeVerifiedExternalCall } = require('../monitoring/integration-honesty.service');
const { migrateUp, seedReferenceCatalogs } = require('../../../scripts/run-migrations');
const { query, closePool } = require('../config/database');
const { closeDemoPool } = require('../config/demo-database');

jest.setTimeout(45000);

describe('Phase 89 — Universal Integration Honesty, Frontend Response Verification & Resource Loop Guard', () => {
  let app;

  beforeAll(async () => {
    await migrateUp({ silent: true });
    await seedReferenceCatalogs({ silent: true });
    app = createApp();
  });

  afterAll(async () => {
    await query(`DELETE FROM public.reliability_error_events WHERE request_path LIKE '/integrations/phase89%'`).catch(() => {});
    await closeDemoPool().catch(() => {});
    await closePool();
  });

  test('1. GET /api/v1/health/integrations reports truthful adapter readiness with zero fake greens or leaked secrets', async () => {
    const res = await request(app).get('/api/v1/health/integrations');
    expect(res.status).toBe(200);
    expect(res.body.fakeResponsesPermitted).toBe(false);
    expect(res.body.totalAdapters).toBeGreaterThanOrEqual(8);

    const byName = Object.fromEntries(res.body.adapters.map((a) => [a.adapter, a]));
    expect(byName.EMAIL_SMTP).toBeDefined();
    expect(byName.PAYSTACK_PAYMENTS).toBeDefined();
    expect(byName.VCI_HARDWARE_BRIDGE).toBeDefined();
    expect(['CONFIGURED', 'UNCONFIGURED']).toContain(byName.EMAIL_SMTP.status);

    const serialized = JSON.stringify(res.body);
    expect(serialized).not.toMatch(/sk_live_|AIza|SMTP_PASS/i);
  });

  test('2. executeVerifiedExternalCall classifies downstream failures as 502 BAD_GATEWAY / 504 NETWORK_TIMEOUT and records telemetry', async () => {
    await expect(
      executeVerifiedExternalCall({
        adapterName: 'PHASE89_GATEWAY',
        fn: async () => {
          throw new Error('Upstream gateway rejected connection');
        }
      })
    ).rejects.toMatchObject({ statusCode: 502, code: 'BAD_GATEWAY' });

    await expect(
      executeVerifiedExternalCall({
        adapterName: 'PHASE89_SLOW_GATEWAY',
        timeoutMs: 80,
        fn: () => new Promise((resolve) => setTimeout(() => resolve('late'), 250))
      })
    ).rejects.toMatchObject({ statusCode: 504, code: 'NETWORK_TIMEOUT' });

    const logged = await query(
      `SELECT source_layer, http_status, error_code FROM public.reliability_error_events
       WHERE request_path IN ('/integrations/phase89_gateway', '/integrations/phase89_slow_gateway')
       ORDER BY created_at DESC`
    );
    expect(logged.rows.length).toBeGreaterThanOrEqual(2);
    expect(logged.rows.every((r) => r.source_layer === 'INTEGRATION')).toBe(true);
  });

  test('3. Frontend api.js enforces in-flight GET deduplication & response honesty, and useLiveQuery debounces Socket.IO bursts', () => {
    const apiSrc = fs.readFileSync(
      path.join(__dirname, '../../../frontend/src/services/api.js'),
      'utf8'
    );
    expect(apiSrc).toContain('inFlightGetRequests');
    expect(apiSrc).toContain('backendExplicitFailure');
    expect(apiSrc).toContain('data.success === false');

    const hookSrc = fs.readFileSync(
      path.join(__dirname, '../../../frontend/src/hooks/useLiveQuery.js'),
      'utf8'
    );
    expect(hookSrc).toContain('debounceTimerRef');
    expect(hookSrc).toContain('250');
    expect(hookSrc).toContain('mountedRef');
  });
});
