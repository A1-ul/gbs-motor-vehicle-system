'use strict';

const { AsyncLocalStorage } = require('async_hooks');
const { Pool } = require('pg');
const { config } = require('./env');
const { instrumentPool, unregisterPool, getPoolMonitor } = require('./pool-monitor');

const dbContextStorage = new AsyncLocalStorage();
let demoPoolInstance = null;

function normalizeUrlForSsl(rawUrl, useSsl) {
  if (!rawUrl || !useSsl) return rawUrl;
  try {
    const parsed = new URL(rawUrl);
    parsed.searchParams.delete('sslmode');
    parsed.searchParams.delete('channel_binding');
    return parsed.toString();
  } catch (_) {
    return rawUrl;
  }
}

function getDemoDatabaseUrl() {
  return config.database.demoUrl || '';
}

function isSeparateDemoDatabaseConfigured() {
  const demoUrl = getDemoDatabaseUrl();
  return Boolean(demoUrl && demoUrl !== config.database.url);
}

function getDemoPool() {
  if (!isSeparateDemoDatabaseConfigured()) {
    return null;
  }
  if (!demoPoolInstance) {
    const useSsl = Boolean(config.database.demoSsl);
    const maxDemo = Math.max(
      1,
      Math.min(config.database.demoPoolMax || 6, config.database.poolMax || 15)
    );
    demoPoolInstance = new Pool({
      connectionString: normalizeUrlForSsl(getDemoDatabaseUrl(), useSsl),
      max: maxDemo,
      min: 0,
      idleTimeoutMillis: config.database.idleTimeoutMillis,
      connectionTimeoutMillis: config.database.connectionTimeoutMillis,
      statement_timeout: config.database.statementTimeoutMs,
      maxUses: config.database.maxUses,
      allowExitOnIdle: config.isTest,
      ssl: useSsl ? { rejectUnauthorized: false } : false
    });
    instrumentPool(demoPoolInstance, {
      name: 'demo',
      max: maxDemo,
      url: getDemoDatabaseUrl(),
      idleTimeoutMillis: config.database.idleTimeoutMillis,
      connectionTimeoutMillis: config.database.connectionTimeoutMillis,
      statementTimeoutMs: config.database.statementTimeoutMs,
      warnPct: config.database.poolWarnPercent,
      critPct: config.database.poolCritPercent,
      slowQueryMs: config.database.slowQueryMs,
      leakThresholdMs: config.database.leakThresholdMs
    });
  }
  return demoPoolInstance;
}

function isInDemoDatabaseContext() {
  const store = dbContextStorage.getStore();
  return Boolean(store && store.useDemoDb === true);
}

function runWithDemoDatabase(fn) {
  return dbContextStorage.run({ useDemoDb: true }, fn);
}

function runWithPrimaryDatabase(fn) {
  return dbContextStorage.run({ useDemoDb: false }, fn);
}

async function verifyDemoDatabaseConnection() {
  if (!isSeparateDemoDatabaseConfigured()) {
    return {
      status: 'UNCONFIGURED',
      isolated: false,
      mode: 'SHARED_TAGGED_FALLBACK',
      note: 'DEMO_DATABASE_URL not configured; isolated demo sessions will use is_demo_sandbox=TRUE fallback.'
    };
  }

  const startedAt = Date.now();
  try {
    const pool = getDemoPool();
    const res = await pool.query('SELECT current_database() AS database_name, version() AS server_version');
    const row = res.rows[0] || {};

    let migrationsApplied = 0;
    try {
      const migRes = await pool.query('SELECT COUNT(*)::int AS cnt FROM public.schema_migrations');
      migrationsApplied = migRes.rows[0].cnt;
    } catch (_) {
      migrationsApplied = 0;
    }

    const monitor = getPoolMonitor('demo');
    return {
      status: 'CONNECTED',
      isolated: true,
      mode: 'SEPARATE_DEMO_DATABASE',
      database: row.database_name,
      version: row.server_version ? row.server_version.split(',')[0] : 'unknown',
      latencyMs: Date.now() - startedAt,
      poolMetrics: monitor ? monitor.getSnapshot() : null,
      migrationsApplied
    };
  } catch (err) {
    return {
      status: 'DISCONNECTED',
      isolated: true,
      mode: 'SEPARATE_DEMO_DATABASE',
      error: err.message,
      latencyMs: Date.now() - startedAt
    };
  }
}

async function closeDemoPool() {
  if (demoPoolInstance) {
    await demoPoolInstance.end();
    demoPoolInstance = null;
    unregisterPool('demo');
  }
}

module.exports = {
  isSeparateDemoDatabaseConfigured,
  getDemoPool,
  isInDemoDatabaseContext,
  runWithDemoDatabase,
  runWithPrimaryDatabase,
  verifyDemoDatabaseConnection,
  closeDemoPool
};
