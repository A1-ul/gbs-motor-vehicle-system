'use strict';

const { Pool } = require('pg');
const { config } = require('./env');
const {
  isInDemoDatabaseContext,
  isSeparateDemoDatabaseConfigured,
  getDemoPool,
  closeDemoPool
} = require('./demo-database');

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
  return {
    connectionString: normalizeDatabaseUrl(config.database.url, config.database.ssl),
    max: config.database.poolMax,
    idleTimeoutMillis: 30000,
    connectionTimeoutMillis: 10000,
    ssl: config.database.ssl ? { rejectUnauthorized: false } : false
  };
}

function getPrimaryPool() {
  if (!poolInstance) {
    poolInstance = new Pool(buildPoolConfig());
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

async function query(text, params = []) {
  return getPool().query(text, params);
}

async function verifyDatabaseConnection() {
  const startedAt = Date.now();
  try {
    const pool = getPool();
    const result = await pool.query(
      'SELECT current_database() AS database_name, current_user AS db_user, version() AS server_version, NOW() AS server_time'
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

    return {
      status: 'CONNECTED',
      database: row.database_name,
      user: row.db_user,
      version: row.server_version.split(',')[0],
      serverTime: row.server_time,
      latencyMs: Date.now() - startedAt,
      ssl: config.database.ssl,
      poolMax: config.database.poolMax,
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
  }
  await closeDemoPool();
}

module.exports = {
  getPrimaryPool,
  getPool,
  query,
  verifyDatabaseConnection,
  closePool,
  normalizeDatabaseUrl
};
