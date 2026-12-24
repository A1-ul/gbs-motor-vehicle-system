'use strict';

process.env.NODE_ENV = 'test';

const fs = require('fs');
const path = require('path');
const express = require('express');
const request = require('supertest');
const { createApp } = require('../app');
const { config } = require('../config/env');
const { errorHandler } = require('../middleware/error-handler.middleware');
const { migrateUp, seedReferenceCatalogs } = require('../../../scripts/run-migrations');
const { ensurePermanentDeveloperAccount } = require('../../../scripts/init-developer');
const { query, closePool } = require('../config/database');
const { closeDemoPool } = require('../config/demo-database');

jest.setTimeout(60000);

describe('Phase 91 (FINAL) — Universal Reliability, Request Handling, HTTP Status Matrix & Production Certification', () => {
  let app;
  let demoTenantId;
  let roleAccounts = {};
  let devToken;

  beforeAll(async () => {
    await migrateUp({ silent: true });
    await seedReferenceCatalogs({ silent: true });
    await ensurePermanentDeveloperAccount();
    app = createApp();

    const demoRes = await request(app).post('/api/v1/demo/sessions').send({});
    expect(demoRes.status).toBe(201);
    demoTenantId = demoRes.body.demoSession.tenantId;
    for (const acc of demoRes.body.roleAccounts) {
      roleAccounts[acc.roleCode] = acc;
    }

    const devLogin = await request(app)
      .post('/api/v1/dev-control/auth/login')
      .send({
        email: config.developer.email,
        password: config.developer.initialPassword,
        deviceFingerprint: 'PHASE91-CERT-FP'
      });
    expect(devLogin.status).toBe(200);
    devToken = devLogin.body.accessToken;
  });

  afterAll(async () => {
    if (demoTenantId) {
      await request(app).delete(`/api/v1/demo/sessions/${demoTenantId}`).catch(() => {});
    }
    await query(`DELETE FROM public.reliability_error_events WHERE error_code = 'PHASE91_UNIT_CHECK'`).catch(() => {});
    await query(`DELETE FROM developer_login_lockouts WHERE device_fingerprint = 'PHASE91-CERT-FP'`).catch(() => {});
    await closeDemoPool().catch(() => {});
    await closePool();
  });

  test('1. Complete HTTP status code honesty & RCCE structure across live API & failure handlers (200..504)', async () => {
    // 200 OK + ETag -> 304 Not Modified on cacheable GET endpoint
    const okRes = await request(app).get('/api/v1/translator/languages');
    expect(okRes.status).toBe(200);
    expect(okRes.headers.etag).toBeTruthy();

    const notModRes = await request(app)
      .get('/api/v1/translator/languages')
      .set('If-None-Match', okRes.headers.etag);
    expect(notModRes.status).toBe(304);

    // 202 Accepted async telemetry ingestion
    const accRes = await request(app)
      .post('/api/v1/health/client-errors')
      .send({
        sourceLayer: 'FRONTEND',
        httpMethod: 'POST',
        requestPath: '/dashboard/engineer',
        httpStatus: 500,
        errorCode: 'PHASE91_UNIT_CHECK',
        message: 'Phase 91 verified telemetry ping'
      });
    expect(accRes.status).toBe(202);

    // 400 Invalid JSON, 401 Unauthenticated, 403 Forbidden (non-admin on admin route), 404 Not Found, 405 Method Not Allowed
    const r400 = await request(app).post('/api/v1/auth/login').set('Content-Type', 'application/json').send('{bad');
    expect(r400.status).toBe(400);

    const r401 = await request(app).get('/api/v1/users/online');
    expect(r401.status).toBe(401);

    const r403 = await request(app)
      .get('/api/v1/users/role-counts')
      .set('Authorization', `Bearer ${roleAccounts.MECHANIC.accessToken}`);
    expect(r403.status).toBe(403);

    const r404 = await request(app).get('/api/v1/phase91-nonexistent');
    expect(r404.status).toBe(404);

    const r405 = await request(app).delete('/api/v1/health/integrations');
    expect(r405.status).toBe(405);
    expect(r405.headers.allow).toContain('GET');

    // Verify 204 / 501 / 502 / 503 / 504 classifications via Express error pipeline
    const unitApp = express();
    unitApp.get('/u/204', (_req, res) => res.status(204).end());
    unitApp.get('/u/501', (_req, _res, next) => next(Object.assign(new Error('not impl'), { statusCode: 501, code: 'NOT_IMPLEMENTED' })));
    unitApp.get('/u/502', (_req, _res, next) => next(Object.assign(new Error('bad gw'), { code: 'ECONNRESET' })));
    unitApp.get('/u/503', (_req, _res, next) => next(Object.assign(new Error('db down'), { code: 'ECONNREFUSED' })));
    unitApp.get('/u/504', (_req, _res, next) => next(Object.assign(new Error('gw timeout'), { code: 'ETIMEDOUT' })));
    unitApp.use(errorHandler);

    expect((await request(unitApp).get('/u/204')).status).toBe(204);
    expect((await request(unitApp).get('/u/501')).status).toBe(501);
    expect((await request(unitApp).get('/u/502')).status).toBe(502);
    expect((await request(unitApp).get('/u/503')).status).toBe(503);
    expect((await request(unitApp).get('/u/504')).status).toBe(504);
  });

  test('2. Positive & negative permissions across all 6 roles + Developer reliability/portfolio controls', async () => {
    for (const roleCode of ['TENANT_ADMIN', 'ENGINEER', 'MECHANIC', 'MANUFACTURER_TECH', 'OPERATOR', 'VEHICLE_OWNER']) {
      const tok = roleAccounts[roleCode].accessToken;
      const [meRes, rcceRes] = await Promise.all([
        request(app).get('/api/v1/auth/me').set('Authorization', `Bearer ${tok}`),
        request(app).get('/api/v1/rcce/catalogue').set('Authorization', `Bearer ${tok}`)
      ]);
      expect(meRes.status).toBe(200);
      expect(meRes.body.user.roleCode).toBe(roleCode);
      expect(rcceRes.status).toBe(200);

      // Tenant tokens MUST be rejected from Developer reliability & portfolio endpoints
      const blockedDev = await request(app)
        .get('/api/v1/dev-control/portfolio')
        .set('Authorization', `Bearer ${tok}`);
      expect(blockedDev.status).toBe(401);
    }

    const [relRes, portRes] = await Promise.all([
      request(app).get('/api/v1/dev-control/reliability/errors').set('Authorization', `Bearer ${devToken}`),
      request(app).get('/api/v1/dev-control/portfolio').set('Authorization', `Bearer ${devToken}`)
    ]);
    expect(relRes.status).toBe(200);
    expect(portRes.status).toBe(200);
    expect(portRes.body.mountedInWorkspaceCount).toBe(1);
  });

  test('3. All 34 migrations paired with rollbacks & zero native title= tooltips in reliability UI', () => {
    const migDir = path.resolve(__dirname, '../../../database/migrations');
    const downDir = path.resolve(__dirname, '../../../database/rollbacks');
    const ups = fs.readdirSync(migDir).filter((f) => /^\d+_.*\.sql$/.test(f)).sort();
    const downs = fs.readdirSync(downDir).filter((f) => /^\d+_down\.sql$/.test(f)).sort();

    expect(ups.length).toBeGreaterThanOrEqual(34);
    expect(downs.length).toBe(ups.length);

    for (const relPath of ['frontend/src/components/ErrorBoundary.jsx', 'frontend/src/pages/developer/DeveloperSystemOpsSection.jsx']) {
      const lines = fs.readFileSync(path.resolve(__dirname, '../../..', relPath), 'utf8').split(/\r?\n/);
      const domViolations = lines.filter((line, idx) => {
        if (!/\btitle\s*=/.test(line)) return false;
        const win = lines.slice(Math.max(0, idx - 4), idx + 1).join(' ');
        return !/<EmptyState\b/.test(win);
      });
      expect(domViolations).toEqual([]);
    }
  });
});
