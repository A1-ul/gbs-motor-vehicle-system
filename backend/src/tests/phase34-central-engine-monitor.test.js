'use strict';

process.env.NODE_ENV = 'test';

const fs = require('fs');
const path = require('path');
const request = require('supertest');
const { startServer } = require('../startup');
const dbConfig = require('../config/database');

const ROOT_DIR = path.resolve(__dirname, '../../..');

describe('Phase 34 — Truthful Central Engine Health API, Request Timeouts & Intelligent Connection Monitor', () => {
  let srv;

  beforeAll(async () => {
    srv = await startServer({ port: 0, silent: true, disableSchedulers: true });
  });

  afterAll(async () => {
    if (srv) {
      await srv.shutdown();
    }
  });

  test('GET /api/v1/health/central-engine independently reports ONLINE Central Engine, CONNECTED Database, latency, uptime & no-store headers without secrets', async () => {
    const res = await request(srv.app).get('/api/v1/health/central-engine');
    expect(res.status).toBe(200);
    expect(res.headers['cache-control']).toContain('no-store');
    expect(res.body.success).toBe(true);
    expect(res.body.overallState).toBe('ONLINE');
    expect(res.body.centralEngineStatus).toBe('ONLINE');
    expect(res.body.databaseStatus).toBe('CONNECTED');
    expect(typeof res.body.databaseLatencyMs).toBe('number');
    expect(typeof res.body.uptimeSeconds).toBe('number');
    expect(res.body.failureReason).toBeNull();

    const serialized = JSON.stringify(res.body);
    expect(serialized).not.toMatch(/postgres(?:ql)?:\/\/[^:\s]+:[^@\s]+@/i);
  });

  test('GET /api/v1/health/central-engine truthfully distinguishes Central Engine ONLINE vs Database DISCONNECTED (DEGRADED) with sanitized error', async () => {
    const pool = dbConfig.getPrimaryPool();
    const originalQuery = pool.query.bind(pool);
    pool.query = async () => {
      throw new Error('connect ECONNREFUSED postgresql://secretuser:secretpass@10.0.0.1:5432/neondb');
    };

    try {
      const res = await request(srv.app).get('/api/v1/health/central-engine');
      expect(res.status).toBe(200);
      expect(res.body.overallState).toBe('DEGRADED');
      expect(res.body.centralEngineStatus).toBe('ONLINE');
      expect(res.body.databaseStatus).toBe('DISCONNECTED');
      expect(res.body.failureReason).toContain('[REDACTED_DB_URL]');
      expect(res.body.failureReason).not.toContain('secretpass');
    } finally {
      pool.query = originalQuery;
    }
  });

  test('Frontend api.js timeouts, connectionMonitor.js debouncing/backoff & Service Worker health exclusion are wired cleanly', () => {
    const apiJs = fs.readFileSync(path.join(ROOT_DIR, 'frontend', 'src', 'services', 'api.js'), 'utf8');
    const monJs = fs.readFileSync(path.join(ROOT_DIR, 'frontend', 'src', 'services', 'connectionMonitor.js'), 'utf8');
    const swJs = fs.readFileSync(path.join(ROOT_DIR, 'frontend', 'public', 'sw.js'), 'utf8');

    expect(apiJs).toContain('AbortController');
    expect(apiJs).toContain('REQUEST_TIMEOUT');
    expect(apiJs).toContain('NETWORK_UNREACHABLE');

    expect(monJs).toContain('/api/v1/health/central-engine');
    expect(monJs).toContain('BACKOFF_SCHEDULE_MS');
    expect(monJs).toContain('consecutiveFailures === 1');
    expect(monJs).toContain('gbs-central-engine-recovered');

    expect(swJs).toContain('/api/v1/health');
  });
});
