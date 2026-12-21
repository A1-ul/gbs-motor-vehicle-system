'use strict';

const { AsyncLocalStorage } = require('async_hooks');
const { Pool } = require('pg');
const { config } = require('./env');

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
    demoPoolInstance = new Pool({
      connectionString: normalizeUrlForSsl(getDemoDatabaseUrl(), useSsl),
      max: Math.min(config.database.poolMax || 20, 10),
      idleTimeoutMillis: 30000,
      connectionTimeoutMillis: 10000,
      ssl: useSsl ? { rejectUnauthorized: false } : false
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

    return {
      status: 'CONNECTED',
      isolated: true,
      mode: 'SEPARATE_DEMO_DATABASE',
      database: row.database_name,
      version: row.server_version ? row.server_version.split(',')[0] : 'unknown',
      latencyMs: Date.now() - startedAt,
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
