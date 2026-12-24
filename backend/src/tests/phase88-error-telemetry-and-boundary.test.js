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

jest.setTimeout(45000);

describe('Phase 88 — Persistent Root-Cause Error Telemetry, React ErrorBoundary & Developer Reliability Inspector', () => {
  let app;
  let devToken;

  beforeAll(async () => {
    await migrateUp({ silent: true });
    await seedReferenceCatalogs({ silent: true });
    await ensurePermanentDeveloperAccount();
    app = createApp();

    const devLogin = await request(app)
      .post('/api/v1/dev-control/auth/login')
      .send({
        email: config.developer.email,
        password: config.developer.initialPassword,
        deviceFingerprint: 'PHASE88-RELIABILITY-FP'
      });
    expect(devLogin.status).toBe(200);
    devToken = devLogin.body.accessToken;
  });

  afterAll(async () => {
    await query(`DELETE FROM public.reliability_error_events WHERE error_code IN ('PHASE88_CLIENT_CRASH', 'PHASE88_BACKEND_ERR')`).catch(() => {});
    await query(`DELETE FROM developer_login_lockouts WHERE device_fingerprint = 'PHASE88-RELIABILITY-FP'`).catch(() => {});
    await closeDemoPool().catch(() => {});
    await closePool();
  });

  test('1. Frontend error ingestion persists sanitized events (scrubbing secrets) & Developer inspects and resolves them', async () => {
    const postClientErr = await request(app)
      .post('/api/v1/health/client-errors')
      .send({
        sourceLayer: 'FRONTEND',
        httpMethod: 'RENDER',
        requestPath: '/dashboard/mechanic',
        httpStatus: 500,
        errorCode: 'PHASE88_CLIENT_CRASH',
        message: 'Simulated React render boundary exception for verification',
        clientContext: {
          password: 'ShouldNeverBeStoredPlaintext',
          api_key: 'secret-value-123',
          viewTab: 'cables'
        }
      });
    expect(postClientErr.status).toBe(202);
    expect(postClientErr.body.code).toBe('ACCEPTED_ASYNC');
    expect(postClientErr.body.recordedId).toBeTruthy();

    const errId = postClientErr.body.recordedId;

    // Unauthorized caller cannot read Developer reliability telemetry
    const unauth = await request(app).get('/api/v1/dev-control/reliability/errors');
    expect(unauth.status).toBe(401);

    const listRes = await request(app)
      .get('/api/v1/dev-control/reliability/errors?limit=20')
      .set('Authorization', `Bearer ${devToken}`);
    expect(listRes.status).toBe(200);
    const ev = listRes.body.events.find((e) => e.id === errId);
    expect(ev).toBeDefined();
    expect(ev.source_layer).toBe('FRONTEND');
    expect(ev.client_context.password).toBe('[REDACTED]');
    expect(ev.client_context.api_key).toBe('[REDACTED]');
    expect(ev.client_context.viewTab).toBe('cables');
    expect(ev.resolved).toBe(false);

    const resolveRes = await request(app)
      .patch(`/api/v1/dev-control/reliability/errors/${errId}/resolve`)
      .set('Authorization', `Bearer ${devToken}`)
      .send({});
    expect(resolveRes.status).toBe(200);
    expect(resolveRes.body.errorEvent.resolved).toBe(true);
  });

  test('2. Backend 5xx errorHandler automatically records persistent root-cause telemetry in PostgreSQL', async () => {
    const unitApp = express();
    unitApp.use(express.json());
    unitApp.get('/boom', (_req, _res, next) => {
      const err = new Error('Simulated backend fault');
      err.statusCode = 500;
      err.code = 'PHASE88_BACKEND_ERR';
      next(err);
    });
    unitApp.use(errorHandler);

    const boomRes = await request(unitApp).get('/boom');
    expect(boomRes.status).toBe(500);

    // Give async non-blocking DB write brief tick to commit
    await new Promise((r) => setTimeout(r, 150));

    const dbRes = await query(
      `SELECT error_code, http_status, root_cause_hint FROM public.reliability_error_events WHERE error_code = 'PHASE88_BACKEND_ERR' ORDER BY created_at DESC LIMIT 1`
    );
    expect(dbRes.rows.length).toBe(1);
    expect(dbRes.rows[0].http_status).toBe(500);
    expect(dbRes.rows[0].root_cause_hint).toBeTruthy();

    // Verify ErrorBoundary.jsx has zero title= tooltips and App.jsx mounts it
    const boundarySrc = fs.readFileSync(
      path.join(__dirname, '../../../frontend/src/components/ErrorBoundary.jsx'),
      'utf8'
    );
    expect(boundarySrc).not.toMatch(/\btitle\s*=/);
    expect(boundarySrc).toContain('/api/v1/health/client-errors');

    const appSrc = fs.readFileSync(
      path.join(__dirname, '../../../frontend/src/App.jsx'),
      'utf8'
    );
    expect(appSrc).toContain('<ErrorBoundary>');
  });
});
