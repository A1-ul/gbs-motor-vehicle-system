'use strict';

const { Pool } = require('pg');
const { config } = require('./env');
const {
  isInDemoDatabaseContext,
  isSeparateDemoDatabaseConfigured,
  getDemoPool,
  closeDemoPool
} = require('./demo-database');
const {
  instrumentPool,
  unregisterPool,
  getPoolMonitor,
  getAllPoolsMetrics,
  isTransientDbError,
  isIdempotentReadQuery,
  computeSafeApplicationPoolMax,
  detectPgBouncer
} = require('./pool-monitor');

let poolInstance = null;

function normalizeDatabaseUrl(rawUrl, useSsl) {
  if (!rawUrl || !useSsl) return rawUrl;
  try {
    const parsed = new URL(rawUrl);
    parsed.searchParams.delete('sslmode');
    parsed.searchParams.delete('channel_binding');
    return parsed.toString();
  } catch {
    return rawUrl;
  }
}

function buildPoolConfig() {
  const effectiveMax = Math.max(
    2,
    Math.floor(config.database.poolMax / Math.max(1, config.database.appInstanceCount))
  );
  return {
    connectionString: normalizeDatabaseUrl(config.database.url, config.database.ssl),
    max: effectiveMax,
    min: config.database.poolMin,
    idleTimeoutMillis: config.database.idleTimeoutMillis,
    connectionTimeoutMillis: config.database.connectionTimeoutMillis,
    statement_timeout: config.database.statementTimeoutMs,
    maxUses: config.database.maxUses,
    allowExitOnIdle: config.isTest,
    ssl: config.database.ssl ? { rejectUnauthorized: false } : false
  };
}

function getPrimaryPool() {
  if (!poolInstance) {
    const cfg = buildPoolConfig();
    poolInstance = new Pool(cfg);
    instrumentPool(poolInstance, {
      name: 'primary',
      max: cfg.max,
      url: config.database.url,
      idleTimeoutMillis: cfg.idleTimeoutMillis,
      connectionTimeoutMillis: cfg.connectionTimeoutMillis,
      statementTimeoutMs: cfg.statement_timeout,
      warnPct: config.database.poolWarnPercent,
      critPct: config.database.poolCritPercent,
      slowQueryMs: config.database.slowQueryMs,
      leakThresholdMs: config.database.leakThresholdMs
    });
  }
  return poolInstance;
}

function getPool() {
  if (isInDemoDatabaseContext() && isSeparateDemoDatabaseConfigured()) {
    const demoPool = getDemoPool();
    if (demoPool) return demoPool;
  }
  return getPrimaryPool();
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function query(text, params = []) {
  const useDemo = isInDemoDatabaseContext() && isSeparateDemoDatabaseConfigured();
  const pool = getPool();
  const monitor = getPoolMonitor(useDemo ? 'demo' : 'primary');
  const canRetry = isIdempotentReadQuery(text);
  const maxAttempts = canRetry ? 3 : 1;
  const startedAt = Date.now();

  let lastErr = null;
  for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
    try {
      const result = await pool.query(text, params);
      if (monitor) {
        monitor.recordQueryResult({
          sql: text,
          durationMs: Date.now() - startedAt,
          error: null,
          retried: attempt > 1
        });
      }
      return result;
    } catch (err) {
      lastErr = err;
      if (attempt < maxAttempts && isTransientDbError(err)) {
        await sleep(attempt * 120);
        continue;
      }
      if (monitor) {
        monitor.recordQueryResult({
          sql: text,
          durationMs: Date.now() - startedAt,
          error: err,
          retried: attempt > 1
        });
      }
      throw err;
    }
  }
  throw lastErr;
}

async function verifyDatabaseConnection() {
  const startedAt = Date.now();
  try {
    const pool = getPool();
    const result = await pool.query(
      `SELECT current_database() AS database_name,
              current_user AS db_user,
              version() AS server_version,
              NOW() AS server_time,
              current_setting('max_connections')::int AS server_max_connections,
              pg_database_size(current_database())::bigint AS database_size_bytes`
    );
    const row = result.rows[0];

    let migrationsApplied = 0;
    let migrationsTableExists = false;
    try {
      const migRes = await pool.query(
        "SELECT to_regclass('public.schema_migrations') AS reg"
      );
      migrationsTableExists = Boolean(migRes.rows[0] && migRes.rows[0].reg);
      if (migrationsTableExists) {
        const countRes = await pool.query('SELECT COUNT(*)::int AS cnt FROM public.schema_migrations');
        migrationsApplied = countRes.rows[0].cnt;
      }
    } catch (_) {
      migrationsTableExists = false;
    }

    const serverMaxConnections = Number(row.server_max_connections || 100);
    const safeAppMaxConnections = computeSafeApplicationPoolMax(
      serverMaxConnections,
      config.database.appInstanceCount
    );
    const monitor = getPoolMonitor('primary');
    const poolSnapshot = monitor ? monitor.getSnapshot() : null;
    const pgBouncer = detectPgBouncer(config.database.url);

    return {
      status: 'CONNECTED',
      database: row.database_name,
      user: row.db_user,
      version: row.server_version.split(',')[0],
      serverTime: row.server_time,
      latencyMs: Date.now() - startedAt,
      ssl: config.database.ssl,
      poolMax: poolSnapshot ? poolSnapshot.maxConnections : config.database.poolMax,
      serverMaxConnections,
      safeAppMaxConnections,
      pgBouncer,
      databaseSizeBytes: Number(row.database_size_bytes || 0),
      databaseSizeMB: Number((Number(row.database_size_bytes || 0) / (1024 * 1024)).toFixed(2)),
      poolMetrics: poolSnapshot,
      migrationsTableExists,
      migrationsApplied
    };
  } catch (err) {
    return {
      status: 'DISCONNECTED',
      error: err.message,
      latencyMs: Date.now() - startedAt
    };
  }
}

async function closePool() {
  if (poolInstance) {
    await poolInstance.end();
    poolInstance = null;
    unregisterPool('primary');
  }
  await closeDemoPool();
}

module.exports = {
  getPrimaryPool,
  getPool,
  query,
  verifyDatabaseConnection,
  closePool,
  normalizeDatabaseUrl,
  getAllPoolsMetrics
};
