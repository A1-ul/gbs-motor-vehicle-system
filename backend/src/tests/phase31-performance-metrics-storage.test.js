'use strict';

process.env.NODE_ENV = 'test';

const request = require('supertest');
const { startServer } = require('../startup');
const { query } = require('../config/database');
const { migrateUp } = require('../../../scripts/run-migrations');
const { getHttpMetricsSnapshot, resetHttpMetrics } = require('../monitoring/http-metrics.middleware');
const { evaluateStorageAlert, collectDatabaseStorageAndQueueMetrics } = require('../monitoring/storage-metrics.service');

describe('Phase 31 — Composite Tenant Performance Indexes (Migration 014), HTTP Latency Metrics & Storage Quota Guard', () => {
  let srv;

  beforeAll(async () => {
    await migrateUp({ silent: true });
    resetHttpMetrics();
    srv = await startServer({ port: 0, silent: true, disableSchedulers: true });
  });

  afterAll(async () => {
    if (srv) {
      await srv.shutdown();
    }
  });

  test('Migration 014 creates all 11 composite multi-tenant performance indexes cleanly', async () => {
    const res = await query(
      `SELECT indexname FROM pg_indexes WHERE schemaname = 'public' AND indexname LIKE 'idx_p14_%' ORDER BY indexname`
    );
    const names = res.rows.map((r) => r.indexname);
    expect(names.length).toBe(11);
    expect(names).toContain('idx_p14_users_tenant_role_status');
    expect(names).toContain('idx_p14_scans_tenant_machine_started');
    expect(names).toContain('idx_p14_faults_tenant_status_detected');
    expect(names).toContain('idx_p14_invoices_tenant_status_created');
    expect(names).toContain('idx_p14_durable_queue_status_run');
  });

  test('HTTP metrics middleware tracks total requests, status breakdown, p50/p95 latency & zero active leaks', async () => {
    await Promise.all([
      request(srv.app).get('/api/v1/health'),
      request(srv.app).get('/api/v1'),
      request(srv.app).get('/api/v1/nonexistent-phase31-route')
    ]);

    const snap = getHttpMetricsSnapshot();
    expect(snap.totalRequests).toBeGreaterThanOrEqual(3);
    expect(snap.statusBreakdown['2xx']).toBeGreaterThanOrEqual(2);
    expect(snap.statusBreakdown['4xx']).toBeGreaterThanOrEqual(1);
    expect(snap.activeInFlight).toBe(0);
    expect(snap.latencyMs.sampleCount).toBeGreaterThanOrEqual(3);
    expect(snap.latencyMs.avg).toBeGreaterThanOrEqual(0);
    expect(snap.latencyMs.p95).toBeGreaterThanOrEqual(snap.latencyMs.p50);
  });

  test('Storage quota monitor reports DB size, top tables, media blobs, backup archives, queue counts & 75%/90% alert levels', async () => {
    expect(evaluateStorageAlert(30)).toBe('HEALTHY');
    expect(evaluateStorageAlert(75)).toBe('WARNING');
    expect(evaluateStorageAlert(90)).toBe('CRITICAL');

    const metrics = await collectDatabaseStorageAndQueueMetrics();
    expect(metrics.databaseStorage.usedBytes).toBeGreaterThan(0);
    expect(metrics.databaseStorage.quotaMB).toBeGreaterThanOrEqual(50);
    expect(metrics.databaseStorage.alertLevel).toBe('HEALTHY');
    expect(Array.isArray(metrics.databaseStorage.topTables)).toBe(true);
    expect(metrics.databaseStorage.topTables.length).toBeGreaterThan(0);
    expect(metrics.mediaStorage.persistentAcrossRedeploys).toBe(true);
    expect(typeof metrics.backgroundJobs.failed).toBe('number');
  });
});
