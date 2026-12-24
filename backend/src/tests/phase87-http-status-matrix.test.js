'use strict';

process.env.NODE_ENV = 'test';

const express = require('express');
const request = require('supertest');
const { createApp } = require('../app');
const { errorHandler } = require('../middleware/error-handler.middleware');
const { requestTimeoutGuard } = require('../middleware/http-reliability.middleware');
const { migrateUp, seedReferenceCatalogs } = require('../../../scripts/run-migrations');
const { closePool } = require('../config/database');
const { closeDemoPool } = require('../config/demo-database');

jest.setTimeout(45000);

describe('Phase 87 — Universal HTTP Status Code Engine (200..504), Method 405, Timeout 408, ETag 304 & SQLSTATE Mapping', () => {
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

  test('1. Stable GET endpoints emit consistent ETag and return 304 Not Modified on matching If-None-Match', async () => {
    const first = await request(app).get('/api/v1/translator/languages');
    expect(first.status).toBe(200);
    expect(first.headers.etag).toMatch(/^W\/"[a-f0-9]+"$/);
    expect(first.headers['x-request-id']).toMatch(/^RCCE-/);

    const second = await request(app)
      .get('/api/v1/translator/languages')
      .set('If-None-Match', first.headers.etag);
    expect(second.status).toBe(304);
  });

  test('2. Wrong HTTP method on real API path returns 405 Method Not Allowed with Allow header (not 404)', async () => {
    const wrongMethod = await request(app).delete('/api/v1/rcce/status');
    expect(wrongMethod.status).toBe(405);
    expect(wrongMethod.body.code).toBe('METHOD_NOT_ALLOWED');
    expect(wrongMethod.headers.allow).toContain('GET');

    const wrongPostAuth = await request(app).get('/api/v1/auth/login');
    expect(wrongPostAuth.status).toBe(405);
    expect(wrongPostAuth.headers.allow).toContain('POST');

    const unknownRoute = await request(app).get('/api/v1/nonexistent-phase87-route');
    expect(unknownRoute.status).toBe(404);
  });

  test('3. Malformed JSON returns 400 and unauthenticated protected request returns 401 without masking failures as 200', async () => {
    const badJson = await request(app)
      .post('/api/v1/auth/login')
      .set('Content-Type', 'application/json')
      .send('{"email": "broken');
    expect(badJson.status).toBe(400);
    expect(badJson.body.code).toBe('MALFORMED_JSON_PAYLOAD');
    expect(badJson.body.success).toBe(false);

    const unauth = await request(app).get('/api/v1/users/online');
    expect(unauth.status).toBe(401);
    expect(unauth.body.success).toBe(false);
  });

  test('4. Centralized errorHandler classifies SQLSTATE (23505->409, 23503/23514->422, 22P02->400) & upstream failures (501/502/503/504) + 408 timeout', async () => {
    const unitApp = express();
    unitApp.use(express.json());
    unitApp.use(requestTimeoutGuard({ defaultTimeoutMs: 5000 }));

    unitApp.get('/err/23505', (_req, _res, next) => next(Object.assign(new Error('dup key'), { code: '23505' })));
    unitApp.get('/err/23503', (_req, _res, next) => next(Object.assign(new Error('fk'), { code: '23503' })));
    unitApp.get('/err/23514', (_req, _res, next) => next(Object.assign(new Error('chk'), { code: '23514' })));
    unitApp.get('/err/22p02', (_req, _res, next) => next(Object.assign(new Error('uuid'), { code: '22P02' })));
    unitApp.get('/err/501', (_req, _res, next) => next(Object.assign(new Error('not impl'), { statusCode: 501, code: 'NOT_IMPLEMENTED' })));
    unitApp.get('/err/502', (_req, _res, next) => next(Object.assign(new Error('bad gw'), { code: 'ENOTFOUND', isBadGateway: true })));
    unitApp.get('/err/503', (_req, _res, next) => next(Object.assign(new Error('db down'), { code: 'ECONNREFUSED' })));
    unitApp.get('/err/504', (_req, _res, next) => next(Object.assign(new Error('timeout'), { code: 'ETIMEDOUT' })));
    unitApp.get('/err/bad200', (_req, _res, next) => next(Object.assign(new Error('corrupt status'), { statusCode: 200 })));
    unitApp.get('/slow', (_req, res) => {
      setTimeout(() => {
        if (!res.headersSent) res.status(200).json({ ok: true });
      }, 300);
    });
    unitApp.use(errorHandler);

    const expected = [
      ['/err/23505', 409, 'DUPLICATE_SUBMISSION'],
      ['/err/23503', 422, 'BUSINESS_RULE_VIOLATION'],
      ['/err/23514', 422, 'BUSINESS_RULE_VIOLATION'],
      ['/err/22p02', 400, 'INVALID_IDENTIFIER'],
      ['/err/501', 501, 'NOT_IMPLEMENTED'],
      ['/err/502', 502, 'BAD_GATEWAY'],
      ['/err/503', 503, 'DATABASE_UNAVAILABLE'],
      ['/err/504', 504, 'NETWORK_TIMEOUT'],
      ['/err/bad200', 500, 'INTERNAL_SERVER_ERROR']
    ];

    for (const [routePath, status, code] of expected) {
      const r = await request(unitApp).get(routePath);
      expect(r.status).toBe(status);
      expect(r.body.success).toBe(false);
      expect(r.body.code).toBe(code);
    }

    const timedOut = await request(unitApp)
      .get('/slow')
      .set('X-GBS-Timeout-Ms', '100');
    expect(timedOut.status).toBe(408);
    expect(timedOut.body.code).toBe('REQUEST_TIMEOUT');
  });
});
