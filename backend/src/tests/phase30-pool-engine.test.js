'use strict';

process.env.NODE_ENV = 'test';

const { EventEmitter } = require('events');
const {
  getPrimaryPool,
  query,
  verifyDatabaseConnection,
  getAllPoolsMetrics
} = require('../config/database');
const {
  detectPgBouncer,
  isTransientDbError,
  isIdempotentReadQuery,
  evaluatePoolThresholds,
  computeSafeApplicationPoolMax,
  instrumentPool,
  unregisterPool
} = require('../config/pool-monitor');

describe('Phase 30 — PostgreSQL Connection Pool Engine, Leak Guard, Transient Retry & 80%/95% Alerting', () => {
  test('PgBouncer detector accurately distinguishes Neon pooler, port 6432 & direct PostgreSQL URLs', () => {
    const neon = detectPgBouncer('postgresql://user:pass@ep-cool-pooler.us-west-2.aws.neon.tech/neondb');
    expect(neon.detected).toBe(true);
    expect(neon.providerHint).toBe('NEON_PGBOUNCER_TRANSACTION_POOLER');

    const p6432 = detectPgBouncer('postgresql://user:pass@db.internal:6432/gbs');
    expect(p6432.detected).toBe(true);
    expect(p6432.providerHint).toBe('PGBOUNCER_EXTERNAL');

    const direct = detectPgBouncer('postgresql://postgres:pass@127.0.0.1:5432/gbs_uimdes_test');
    expect(direct.detected).toBe(false);
    expect(direct.mode).toBe('DIRECT_SESSION');
  });

  test('Safe multi-instance pool ceiling never exceeds PostgreSQL max_connections', () => {
    expect(computeSafeApplicationPoolMax(100, 1)).toBe(70);
    expect(computeSafeApplicationPoolMax(100, 4)).toBe(17);
    expect(computeSafeApplicationPoolMax(20, 2)).toBe(7);
    expect(computeSafeApplicationPoolMax(10, 10)).toBe(2);
  });

  test('Threshold evaluator triggers HEALTHY (<80%), WARNING (>=80%) and CRITICAL (>=95%) alerts cleanly', () => {
    expect(evaluatePoolThresholds({ utilizationPercent: 40, waitingRequests: 0 })).toBe('HEALTHY');
    expect(evaluatePoolThresholds({ utilizationPercent: 80, waitingRequests: 0 })).toBe('WARNING');
    expect(evaluatePoolThresholds({ utilizationPercent: 94.9, waitingRequests: 1 })).toBe('WARNING');
    expect(evaluatePoolThresholds({ utilizationPercent: 95, waitingRequests: 0 })).toBe('CRITICAL');
    expect(evaluatePoolThresholds({ utilizationPercent: 82, waitingRequests: 6 })).toBe('CRITICAL');
  });

  test('Transient error & idempotent read-only query classifier protects mutations from duplicate retries', () => {
    expect(isTransientDbError({ code: 'ECONNRESET' })).toBe(true);
    expect(isTransientDbError({ code: '57P01' })).toBe(true);
    expect(isTransientDbError({ message: 'Connection terminated unexpectedly' })).toBe(true);
    expect(isTransientDbError({ code: '23505', message: 'duplicate key value' })).toBe(false);

    expect(isIdempotentReadQuery('SELECT id, name FROM tenants LIMIT 10')).toBe(true);
    expect(isIdempotentReadQuery('SHOW max_connections')).toBe(true);
    expect(isIdempotentReadQuery('INSERT INTO tenants (name) VALUES ($1)')).toBe(false);
    expect(isIdempotentReadQuery('UPDATE tenants SET status = $1')).toBe(false);
    expect(isIdempotentReadQuery('DELETE FROM tenants WHERE id = $1')).toBe(false);
  });

  test('Simulated synthetic pool emits WARNING at 80%, CRITICAL at 95%, and survives idle error events without crashing', async () => {
    const fakePool = new EventEmitter();
    fakePool.totalCount = 0;
    fakePool.idleCount = 0;
    fakePool.waitingCount = 0;
    fakePool.connect = async () => ({ release: () => {} });

    const mon = instrumentPool(fakePool, {
      name: 'phase30_synthetic',
      max: 10,
      warnPct: 80,
      critPct: 95,
      leakThresholdMs: 5000
    });

    try {
      // Simulate 8/10 active -> 80% WARNING
      fakePool.totalCount = 10;
      fakePool.idleCount = 2;
      fakePool.emit('acquire');
      let snap = mon.getSnapshot();
      expect(snap.alertLevel).toBe('WARNING');
      expect(snap.utilizationPercent).toBe(80);
      expect(snap.warningAlertsCount).toBeGreaterThanOrEqual(1);

      // Simulate 10/10 active -> 100% CRITICAL
      fakePool.idleCount = 0;
      fakePool.waitingCount = 2;
      fakePool.emit('acquire');
      snap = mon.getSnapshot();
      expect(snap.alertLevel).toBe('CRITICAL');
      expect(snap.utilizationPercent).toBe(100);
      expect(snap.criticalAlertsCount).toBeGreaterThanOrEqual(1);

      // Simulate idle disconnect error — must NEVER throw unhandled error
      fakePool.emit('error', new Error('Connection terminated unexpectedly'));
      snap = mon.getSnapshot();
      expect(snap.connectionErrors).toBe(1);

      // Simulate recovery back to 1/10 active -> HEALTHY
      fakePool.idleCount = 9;
      fakePool.waitingCount = 0;
      fakePool.emit('release');
      snap = mon.getSnapshot();
      expect(snap.alertLevel).toBe('HEALTHY');
      expect(snap.utilizationPercent).toBe(10);
    } finally {
      unregisterPool('phase30_synthetic');
    }
  });

  test('Live PostgreSQL primary pool executes concurrent queries, tracks zero client leaks & reports server capacity', async () => {
    const verification = await verifyDatabaseConnection();
    expect(verification.status).toBe('CONNECTED');
    expect(verification.serverMaxConnections).toBeGreaterThanOrEqual(20);
    expect(verification.safeAppMaxConnections).toBeGreaterThanOrEqual(2);
    expect(verification.poolMax).toBeLessThanOrEqual(verification.safeAppMaxConnections);
    expect(verification.databaseSizeBytes).toBeGreaterThan(0);

    // Run 12 simultaneous queries + explicit connect/release checkouts
    const pool = getPrimaryPool();
    await Promise.all([
      ...Array.from({ length: 12 }, (_, i) => query('SELECT $1::int AS n', [i + 1])),
      (async () => {
        const c = await pool.connect();
        try {
          await c.query('SELECT 1');
        } finally {
          c.release();
        }
      })()
    ]);

    const metrics = getAllPoolsMetrics();
    expect(metrics.pools.primary).toBeTruthy();
    expect(metrics.pools.primary.checkedOutClientsCount).toBe(0);
    expect(metrics.pools.primary.suspectedLeaksCount).toBe(0);
    expect(metrics.pools.primary.waitingRequests).toBe(0);
    expect(metrics.pools.primary.totalQueries).toBeGreaterThanOrEqual(12);
    expect(metrics.pools.primary.alertLevel).toBe('HEALTHY');
  });
});
