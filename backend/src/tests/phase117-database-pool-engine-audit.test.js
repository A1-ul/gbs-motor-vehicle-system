'use strict';

process.env.NODE_ENV = 'test';

const fs = require('fs');
const path = require('path');
const { query, closePool } = require('../config/database');
const { migrateUp } = require('../../../scripts/run-migrations');
const { collectPostgresServerMetrics } = require('../monitoring/storage-metrics.service');
const { collectLiveSystemTelemetry, buildInfrastructureAlerts } = require('../monitoring/telemetry.service');

describe('Phase 117 — Command 5 (Database Pool Engine 5): Final Audit, PostgreSQL Server Telemetry & High-Concurrency Composite Indexes', () => {
  beforeAll(async () => {
    await migrateUp({ silent: true });
  });

  afterAll(async () => {
    await closePool();
  });

  test('Migration 040 additive high-concurrency multi-tenant composite indexes exist in PostgreSQL', async () => {
    const expectedIndexes = [
      'idx_p40_attendance_tenant_user_action_time',
      'idx_p40_attendance_sec_tenant_time',
      'idx_p40_payment_ledger_tenant_status_time',
      'idx_p40_payment_ledger_invoice_status',
      'idx_p40_migration_row_logs_job_status',
      'idx_p40_reliability_unresolved',
      'idx_p40_call_sessions_tenant_status',
      'idx_p40_user_sessions_tenant_active'
    ];
    const res = await query(
      `SELECT indexname FROM pg_indexes WHERE schemaname = 'public' AND indexname = ANY($1::text[])`,
      [expectedIndexes]
    );
    const found = res.rows.map((r) => r.indexname);
    for (const idx of expectedIndexes) {
      expect(found).toContain(idx);
    }
  });

  test('Live PostgreSQL server telemetry (pg_stat_activity, pg_stat_database, pg_settings) & 80%/95% server connection alerts work cleanly', async () => {
    const pgStats = await collectPostgresServerMetrics();
    expect(pgStats.maxConnections).toBeGreaterThanOrEqual(10);
    expect(pgStats.totalBackends).toBeGreaterThanOrEqual(1);
    expect(pgStats.cacheHitRatioPercent).toBeGreaterThanOrEqual(0);
    expect(pgStats.cacheHitRatioPercent).toBeLessThanOrEqual(100);
    expect(pgStats.memoryConfiguration).toHaveProperty('sharedBuffers');
    expect(pgStats.memoryConfiguration).toHaveProperty('workMem');
    expect(pgStats.memoryConfiguration).toHaveProperty('effectiveCacheSize');

    const telemetry = await collectLiveSystemTelemetry();
    expect(telemetry.postgresServer).toBeTruthy();
    expect(telemetry.postgresServer.maxConnections).toBeGreaterThanOrEqual(10);
    expect(telemetry.pools.pools.primary).toBeTruthy();

    // Ensure no credentials leak into telemetry payload
    const serialized = JSON.stringify(telemetry);
    expect(serialized).not.toMatch(/postgres(ql)?:\/\/[^:]+:[^@]+@/i);

    // Threshold alerting for server backend saturation + deadlocks
    const warnOut = buildInfrastructureAlerts({
      hostMemPct: 45,
      pools: { activeAlerts: [] },
      storageAndQueue: {
        databaseStorage: { alertLevel: 'HEALTHY' },
        postgresServer: {
          serverAlertLevel: 'WARNING',
          serverConnectionUtilizationPercent: 84,
          totalBackends: 84,
          maxConnections: 100,
          deadlocks: 1
        },
        backgroundJobs: { failed: 0 }
      },
      http: { totalRequests: 10, serverErrorRatePercent: 0 }
    });
    expect(warnOut.overallStatus).toBe('WARNING');
    expect(warnOut.alerts.some((a) => a.component === 'POSTGRES_SERVER_CONNECTIONS')).toBe(true);
    expect(warnOut.alerts.some((a) => a.component === 'POSTGRES_DEADLOCKS')).toBe(true);

    const critOut = buildInfrastructureAlerts({
      hostMemPct: 45,
      pools: { activeAlerts: [] },
      storageAndQueue: {
        databaseStorage: { alertLevel: 'HEALTHY' },
        postgresServer: {
          serverAlertLevel: 'CRITICAL',
          serverConnectionUtilizationPercent: 96,
          totalBackends: 96,
          maxConnections: 100,
          deadlocks: 0
        },
        backgroundJobs: { failed: 0 }
      },
      http: { totalRequests: 10, serverErrorRatePercent: 0 }
    });
    expect(critOut.overallStatus).toBe('CRITICAL');
    expect(critOut.alerts.some((a) => a.component === 'POSTGRES_SERVER_CONNECTIONS' && a.level === 'CRITICAL')).toBe(true);
  });

  test('DeveloperSystemOpsSection surfaces PostgreSQL server metrics with zero native title= tooltips & 11-point report is current', () => {
    const opsSrc = fs.readFileSync(
      path.resolve(__dirname, '../../../frontend/src/pages/developer/DeveloperSystemOpsSection.jsx'),
      'utf8'
    );
    expect(opsSrc).toContain('PostgreSQL Server Backends');
    expect(opsSrc).toContain('cacheHitRatioPercent');
    expect(opsSrc).not.toMatch(/<[a-z][^>]*\stitle=/);

    const report = fs.readFileSync(
      path.resolve(__dirname, '../../../docs/INFRASTRUCTURE_OPTIMIZATION_REPORT.md'),
      'utf8'
    );
    expect(report).toContain('40 / 40');
    expect(report).toContain('040_enterprise_pool_and_query_indexes.sql');
    expect(report).toContain('pg_stat_activity');
  });
});
