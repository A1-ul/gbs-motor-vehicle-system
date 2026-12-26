'use strict';

process.env.NODE_ENV = 'test';

const request = require('supertest');
const { createApp } = require('../app');
const { closePool } = require('../config/database');
const { closeDemoPool } = require('../config/demo-database');
const { migrateUp, seedReferenceCatalogs } = require('../../../scripts/run-migrations');

jest.setTimeout(60000);

describe('Phase 126 (Command 16 Audit) — Working System Engine Live HTTP Counters & Step 4 15-Question Completeness Verification', () => {
  let app;

  beforeAll(async () => {
    await migrateUp({ silent: true });
    await seedReferenceCatalogs({ silent: true });
    app = createApp();
  });

  afterAll(async () => {
    await closeDemoPool().catch(() => {});
    await closePool();
  });

  test('1. GET /api/v1/health/working-system returns accurate live HTTP 2xx/3xx/4xx/5xx counters, p95 latency, 73 RCCE codes & 15/15 Step 4 completeness answers', async () => {
    // Generate at least one 2xx request before checking live counters
    await request(app).get('/api/v1/rcce/status');

    const res = await request(app).get('/api/v1/health/working-system');
    expect(res.status).toBe(200);
    expect(res.body.overallWorkingStatus).toBe('VERIFIED_WORKING_MANAGEMENT_SYSTEM');
    expect(res.body.twelvePhasesVerified).toBe(12);
    expect(res.body.twelvePhasesTotal).toBe(12);
    expect(res.body.layersCount).toBe(20);
    expect(res.body.supportedResponseConditions).toHaveLength(13);

    // Step 4 15-Question GBS Completeness Test
    expect(res.body.finalCompleteness15Total).toBe(15);
    expect(res.body.finalCompleteness15Verified).toBe(15);
    expect(Array.isArray(res.body.finalCompleteness15Questions)).toBe(true);
    expect(res.body.finalCompleteness15Questions).toHaveLength(15);
    expect(res.body.finalCompleteness15Questions.every((q) => q.verified === true)).toBe(true);

    // Live HTTP counters must be real numeric values (no longer undefined)
    const lt = res.body.liveTelemetry;
    expect(lt.migrationsApplied).toBeGreaterThanOrEqual(40);
    expect(lt.activeModules).toBeGreaterThanOrEqual(43);
    expect(lt.catalogueCodesCount).toBeGreaterThanOrEqual(73);
    expect(lt.integrationsInventoried).toBeGreaterThanOrEqual(14);
    expect(typeof lt.http2xx).toBe('number');
    expect(typeof lt.http3xx).toBe('number');
    expect(typeof lt.http4xx).toBe('number');
    expect(typeof lt.http5xx).toBe('number');
    expect(typeof lt.httpLatencyP95Ms).toBe('number');
    expect(lt.http2xx).toBeGreaterThanOrEqual(1);
  });
});
