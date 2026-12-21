'use strict';

const crypto = require('crypto');
const { config } = require('./env');
const { query } = require('./database');

const VALID_ENVIRONMENTS = Object.freeze(['PRODUCTION', 'DEVELOPMENT', 'TEST', 'DEMO']);

function resolveAppEnvironment() {
  const explicit = String(process.env.APP_ENV || '').trim().toUpperCase();
  if (VALID_ENVIRONMENTS.includes(explicit)) {
    return explicit;
  }
  const nodeEnv = String(process.env.NODE_ENV || config.nodeEnv || 'development').trim().toLowerCase();
  if (nodeEnv === 'production') return 'PRODUCTION';
  if (nodeEnv === 'test') return 'TEST';
  return 'DEVELOPMENT';
}

function getHostFingerprint(rawUrl = config.database.url) {
  if (!rawUrl) return 'unconfigured';
  try {
    const parsed = new URL(rawUrl);
    return crypto.createHash('sha256').update(parsed.hostname.toLowerCase()).digest('hex').slice(0, 12);
  } catch (_) {
    return 'invalid-url';
  }
}

async function getDatabaseIdentity(queryFn = query) {
  const res = await queryFn('SELECT current_database() AS database_name, version() AS server_version');
  const row = res.rows[0] || {};
  return {
    databaseName: row.database_name || 'unknown',
    hostFingerprint: getHostFingerprint(config.database.url),
    serverVersion: row.server_version ? String(row.server_version).split(',')[0] : 'unknown'
  };
}

function evaluateEnvironmentMatch(appEnvironment, databaseEnvironment) {
  if (!databaseEnvironment || databaseEnvironment === 'UNSTAMPED') {
    return {
      matched: false,
      criticalMismatch: false,
      compatible: true,
      note: 'Database has not been stamped with system_environment yet.'
    };
  }
  if (databaseEnvironment === appEnvironment) {
    return { matched: true, criticalMismatch: false, compatible: true, note: null };
  }
  if (databaseEnvironment === 'PRODUCTION' && appEnvironment !== 'PRODUCTION') {
    return {
      matched: false,
      criticalMismatch: true,
      compatible: false,
      note: `ENVIRONMENT_MISMATCH: Database is stamped PRODUCTION, refusing access from ${appEnvironment}.`
    };
  }
  if ((databaseEnvironment === 'DEVELOPMENT' || databaseEnvironment === 'TEST' || databaseEnvironment === 'DEMO') && appEnvironment === 'PRODUCTION') {
    return {
      matched: false,
      criticalMismatch: true,
      compatible: false,
      note: `ENVIRONMENT_MISMATCH: PRODUCTION runtime cannot connect to database stamped ${databaseEnvironment}.`
    };
  }
  return {
    matched: false,
    criticalMismatch: false,
    compatible: true,
    note: `Cross-environment non-production boot: app=${appEnvironment}, database=${databaseEnvironment} (stamp preserved).`
  };
}

async function stampDatabaseEnvironment(queryFn = query, options = {}) {
  const appEnv = options.forceEnvironment || resolveAppEnvironment();
  const identity = await getDatabaseIdentity(queryFn);

  const existingRes = await queryFn('SELECT * FROM public.system_environment WHERE id = 1');
  if (existingRes.rows.length === 0) {
    const ins = await queryFn(
      `INSERT INTO public.system_environment (id, environment, database_name, stamped_at, last_boot_at, last_boot_environment)
       VALUES (1, $1, $2, NOW(), NOW(), $1)
       RETURNING *`,
      [appEnv, identity.databaseName]
    );
    const row = ins.rows[0];
    return {
      appEnvironment: appEnv,
      databaseEnvironment: row.environment,
      databaseName: identity.databaseName,
      hostFingerprint: identity.hostFingerprint,
      serverVersion: identity.serverVersion,
      stampedAt: row.stamped_at,
      lastBootAt: row.last_boot_at,
      matched: true,
      criticalMismatch: false,
      newlyStamped: true
    };
  }

  const existing = existingRes.rows[0];
  const check = evaluateEnvironmentMatch(appEnv, existing.environment);

  if (check.criticalMismatch && process.env.ALLOW_CROSS_ENVIRONMENT_ACCESS !== 'true') {
    const err = new Error(check.note);
    err.code = 'ENVIRONMENT_MISMATCH';
    err.statusCode = 500;
    err.appEnvironment = appEnv;
    err.databaseEnvironment = existing.environment;
    throw err;
  }

  if (check.note && !check.criticalMismatch) {
    console.warn(`[ENV WARNING] ${check.note}`);
  }

  const upd = await queryFn(
    `UPDATE public.system_environment
     SET last_boot_at = NOW(), last_boot_environment = $1
     WHERE id = 1
     RETURNING *`,
    [appEnv]
  );
  const row = upd.rows[0];

  return {
    appEnvironment: appEnv,
    databaseEnvironment: row.environment,
    databaseName: identity.databaseName,
    hostFingerprint: identity.hostFingerprint,
    serverVersion: identity.serverVersion,
    stampedAt: row.stamped_at,
    lastBootAt: row.last_boot_at,
    matched: check.matched,
    criticalMismatch: check.criticalMismatch,
    newlyStamped: false
  };
}

async function getEnvironmentStatus(queryFn = query) {
  const appEnv = resolveAppEnvironment();
  let identity;
  try {
    identity = await getDatabaseIdentity(queryFn);
  } catch (err) {
    return {
      appEnvironment: appEnv,
      databaseEnvironment: 'DISCONNECTED',
      databaseName: 'unknown',
      hostFingerprint: getHostFingerprint(config.database.url),
      serverVersion: 'unknown',
      stampedAt: null,
      lastBootAt: null,
      matched: false,
      criticalMismatch: false,
      error: err.message
    };
  }

  let stampRow = null;
  try {
    const res = await queryFn('SELECT * FROM public.system_environment WHERE id = 1');
    stampRow = res.rows[0] || null;
  } catch (err) {
    if (err.code !== '42P01') {
      throw err;
    }
  }

  const dbEnv = stampRow ? stampRow.environment : 'UNSTAMPED';
  const check = evaluateEnvironmentMatch(appEnv, dbEnv);

  return {
    appEnvironment: appEnv,
    databaseEnvironment: dbEnv,
    databaseName: identity.databaseName,
    hostFingerprint: identity.hostFingerprint,
    serverVersion: identity.serverVersion,
    stampedAt: stampRow ? stampRow.stamped_at : null,
    lastBootAt: stampRow ? stampRow.last_boot_at : null,
    lastBootEnvironment: stampRow ? stampRow.last_boot_environment : null,
    matched: check.matched,
    criticalMismatch: check.criticalMismatch,
    compatible: check.compatible,
    note: check.note
  };
}

module.exports = {
  VALID_ENVIRONMENTS,
  resolveAppEnvironment,
  getHostFingerprint,
  getDatabaseIdentity,
  evaluateEnvironmentMatch,
  stampDatabaseEnvironment,
  getEnvironmentStatus
};
