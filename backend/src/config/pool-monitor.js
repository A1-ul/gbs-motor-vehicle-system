'use strict';

const { logger } = require('../monitoring/logger');

const TRANSIENT_PG_CODES = new Set([
  '57P01', // admin_shutdown
  '57P02', // crash_shutdown
  '57P03', // cannot_connect_now
  '08001', // sqlclient_unable_to_establish_sqlconnection
  '08003', // connection_does_not_exist
  '08006', // connection_failure
  '53300', // too_many_connections
  '40001'  // serialization_failure
]);

const TRANSIENT_NODE_CODES = new Set([
  'ECONNRESET',
  'ETIMEDOUT',
  'EPIPE',
  'ENOTFOUND',
  'EAI_AGAIN',
  'ECONNREFUSED'
]);

const registeredPools = new Map();

function detectPgBouncer(rawUrl = '') {
  const s = String(rawUrl || '');
  if (!s) return { detected: false, mode: 'UNCONFIGURED', providerHint: 'NONE' };
  const isNeonPooler = /-pooler\.[^/]*neon\.tech/i.test(s);
  const isPort6432 = /:6432(?:\/|\?|$)/.test(s);
  const hasParam = /pgbouncer=true/i.test(s);
  const isGenericPooler = /pooler\./i.test(s);
  const detected = isNeonPooler || isPort6432 || hasParam || isGenericPooler;
  let providerHint = 'DIRECT_POSTGRESQL';
  if (isNeonPooler) providerHint = 'NEON_PGBOUNCER_TRANSACTION_POOLER';
  else if (isPort6432 || hasParam) providerHint = 'PGBOUNCER_EXTERNAL';
  else if (isGenericPooler) providerHint = 'CLOUD_POOLER';
  return {
    detected,
    mode: detected ? 'TRANSACTION_POOLED' : 'DIRECT_SESSION',
    providerHint
  };
}

function isTransientDbError(err) {
  if (!err) return false;
  if (err.code && (TRANSIENT_PG_CODES.has(String(err.code)) || TRANSIENT_NODE_CODES.has(String(err.code)))) {
    return true;
  }
  const msg = String(err.message || '');
  return /Connection terminated unexpectedly|timeout exceeded when trying to connect|Client has encountered a connection error|terminating connection due to administrator command/i.test(msg);
}

function isIdempotentReadQuery(sqlText) {
  const s = String(sqlText || '').trim();
  if (!s) return false;
  if (/^\s*(SELECT|SHOW)\b/i.test(s) && !/\b(INSERT|UPDATE|DELETE|TRUNCATE|DROP|ALTER|CREATE)\b/i.test(s)) {
    return true;
  }
  return false;
}

function evaluatePoolThresholds({ utilizationPercent, waitingRequests = 0, totalConnections = null, maxConnections = null, warnPct = 80, critPct = 95 }) {
  const poolAtCapacity = totalConnections !== null && maxConnections !== null
    ? totalConnections >= maxConnections
    : true;
  if (utilizationPercent >= critPct || (utilizationPercent >= warnPct && waitingRequests >= 5)) {
    return 'CRITICAL';
  }
  if (utilizationPercent >= warnPct || (waitingRequests > 0 && poolAtCapacity)) {
    return 'WARNING';
  }
  return 'HEALTHY';
}

function computeSafeApplicationPoolMax(serverMaxConnections, instanceCount = 1, reserveRatio = 0.30) {
  const maxConn = Math.max(10, Number(serverMaxConnections) || 100);
  const instances = Math.max(1, Number(instanceCount) || 1);
  const usable = Math.floor(maxConn * (1 - reserveRatio));
  return Math.max(2, Math.floor(usable / instances));
}

function instrumentPool(pool, options = {}) {
  const name = options.name || 'primary';
  const max = Number(options.max) || 15;
  const warnPct = Number(options.warnPct) || 80;
  const critPct = Number(options.critPct) || 95;
  const slowQueryMs = Number(options.slowQueryMs) || 500;
  const leakThresholdMs = Number(options.leakThresholdMs) || 15000;
  const pgBouncer = detectPgBouncer(options.url || '');

  const state = {
    name,
    pool,
    max,
    warnPct,
    critPct,
    slowQueryMs,
    leakThresholdMs,
    idleTimeoutMillis: Number(options.idleTimeoutMillis) || 30000,
    connectionTimeoutMillis: Number(options.connectionTimeoutMillis) || 10000,
    statementTimeoutMs: Number(options.statementTimeoutMs) || 30000,
    pgBouncer,
    createdAt: new Date().toISOString(),
    totalQueries: 0,
    failedQueries: 0,
    retriedQueries: 0,
    connectionErrors: 0,
    connectionTimeouts: 0,
    slowQueriesCount: 0,
    peakActiveConnections: 0,
    peakUtilizationPercent: 0,
    alertLevel: 'HEALTHY',
    warningAlertsCount: 0,
    criticalAlertsCount: 0,
    lastAlertLoggedAt: 0,
    recentAlerts: [],
    recentSlowQueries: [],
    checkedOutClients: new Map(),
    maxCheckedOutDurationMs: 0
  };

  function recordAlert(level, message, details = {}) {
    const now = Date.now();
    const entry = {
      timestamp: new Date(now).toISOString(),
      pool: name,
      level,
      message,
      ...details
    };
    state.recentAlerts.unshift(entry);
    if (state.recentAlerts.length > 25) state.recentAlerts.pop();

    const logMeta = { pool: name, level, ...details };
    if (level === 'CRITICAL') {
      state.criticalAlertsCount += 1;
      if (now - state.lastAlertLoggedAt >= 5000) {
        state.lastAlertLoggedAt = now;
        logger.error(`[DB_POOL_CRITICAL] ${message}`, logMeta);
      }
    } else if (level === 'WARNING') {
      state.warningAlertsCount += 1;
      if (now - state.lastAlertLoggedAt >= 5000) {
        state.lastAlertLoggedAt = now;
        logger.warn(`[DB_POOL_WARNING] ${message}`, logMeta);
      }
    }
  }

  function evaluateNow() {
    const total = Number(pool.totalCount || 0);
    const idle = Number(pool.idleCount || 0);
    const waiting = Number(pool.waitingCount || 0);
    const active = Math.max(0, total - idle);
    const utilPct = max > 0 ? Number(((active / max) * 100).toFixed(2)) : 0;

    if (active > state.peakActiveConnections) state.peakActiveConnections = active;
    if (utilPct > state.peakUtilizationPercent) state.peakUtilizationPercent = utilPct;

    const nextLevel = evaluatePoolThresholds({
      utilizationPercent: utilPct,
      waitingRequests: waiting,
      totalConnections: total,
      maxConnections: max,
      warnPct,
      critPct
    });

    if (nextLevel !== state.alertLevel) {
      state.alertLevel = nextLevel;
      if (nextLevel === 'CRITICAL') {
        recordAlert('CRITICAL', `Pool "${name}" reached CRITICAL utilization (${active}/${max} = ${utilPct}%, waiting=${waiting}).`, {
          activeConnections: active,
          maxConnections: max,
          waitingRequests: waiting,
          utilizationPercent: utilPct
        });
      } else if (nextLevel === 'WARNING') {
        recordAlert('WARNING', `Pool "${name}" approached WARNING utilization (${active}/${max} = ${utilPct}%, waiting=${waiting}).`, {
          activeConnections: active,
          maxConnections: max,
          waitingRequests: waiting,
          utilizationPercent: utilPct
        });
      }
    }
    return { active, idle, total, waiting, utilPct };
  }

  // Non-crashing idle client error listener (Neon/PgBouncer disconnects must NEVER crash Node)
  pool.on('error', (err) => {
    state.connectionErrors += 1;
    if (/timeout/i.test(String(err?.message || ''))) {
      state.connectionTimeouts += 1;
    }
    recordAlert('WARNING', `Idle PostgreSQL client error on pool "${name}": ${err?.message || 'unknown error'}`, {
      code: err?.code || null
    });
  });

  pool.on('acquire', () => {
    evaluateNow();
  });

  pool.on('release', () => {
    evaluateNow();
  });

  // Wrap pool.connect() cleanly to detect long-held / potentially leaked clients without changing pg API
  const originalConnect = pool.connect.bind(pool);
  let clientSeq = 0;

  pool.connect = async function trackedConnect(...args) {
    // Callback form pass-through if ever used internally
    if (typeof args[0] === 'function') {
      return originalConnect(...args);
    }
    try {
      const client = await originalConnect(...args);
      const token = `${name}-${++clientSeq}`;
      const acquiredAt = Date.now();
      state.checkedOutClients.set(token, { acquiredAt });
      evaluateNow();

      const originalRelease = client.release.bind(client);
      let released = false;
      client.release = function trackedRelease(...relArgs) {
        if (!released) {
          released = true;
          const heldMs = Date.now() - acquiredAt;
          if (heldMs > state.maxCheckedOutDurationMs) state.maxCheckedOutDurationMs = heldMs;
          state.checkedOutClients.delete(token);
          if (heldMs >= leakThresholdMs) {
            recordAlert('WARNING', `Client held on pool "${name}" for ${heldMs}ms (exceeded leak threshold ${leakThresholdMs}ms).`, {
              heldMs
            });
          }
        }
        return originalRelease(...relArgs);
      };
      return client;
    } catch (err) {
      state.connectionErrors += 1;
      if (/timeout/i.test(String(err?.message || ''))) {
        state.connectionTimeouts += 1;
      }
      throw err;
    }
  };

  state.recordQueryResult = ({ sql, durationMs, error, retried = false }) => {
    state.totalQueries += 1;
    if (retried) state.retriedQueries += 1;
    if (error) {
      state.failedQueries += 1;
      if (/timeout/i.test(String(error.message || ''))) {
        state.connectionTimeouts += 1;
      }
    } else if (durationMs >= slowQueryMs) {
      state.slowQueriesCount += 1;
      const preview = String(sql || '').replace(/\s+/g, ' ').trim().slice(0, 140);
      state.recentSlowQueries.unshift({
        timestamp: new Date().toISOString(),
        durationMs,
        queryPreview: preview
      });
      if (state.recentSlowQueries.length > 10) state.recentSlowQueries.pop();
      logger.warn(`[DB_SLOW_QUERY] Pool "${name}" query took ${durationMs}ms`, { durationMs, queryPreview: preview });
    }
    evaluateNow();
  };

  state.getSnapshot = () => {
    const { active, idle, total, waiting, utilPct } = evaluateNow();
    const now = Date.now();
    let suspectedLeaksCount = 0;
    for (const info of state.checkedOutClients.values()) {
      if (now - info.acquiredAt >= leakThresholdMs) {
        suspectedLeaksCount += 1;
      }
    }

    return {
      name: state.name,
      activeConnections: active,
      idleConnections: idle,
      totalConnections: total,
      maxConnections: state.max,
      waitingRequests: waiting,
      utilizationPercent: utilPct,
      peakActiveConnections: state.peakActiveConnections,
      peakUtilizationPercent: state.peakUtilizationPercent,
      alertLevel: state.alertLevel,
      thresholds: { warningPercent: state.warnPct, criticalPercent: state.critPct },
      warningAlertsCount: state.warningAlertsCount,
      criticalAlertsCount: state.criticalAlertsCount,
      totalQueries: state.totalQueries,
      failedQueries: state.failedQueries,
      retriedQueries: state.retriedQueries,
      connectionErrors: state.connectionErrors,
      connectionTimeouts: state.connectionTimeouts,
      slowQueriesCount: state.slowQueriesCount,
      checkedOutClientsCount: state.checkedOutClients.size,
      suspectedLeaksCount,
      maxCheckedOutDurationMs: state.maxCheckedOutDurationMs,
      timeouts: {
        idleTimeoutMillis: state.idleTimeoutMillis,
        connectionTimeoutMillis: state.connectionTimeoutMillis,
        statementTimeoutMs: state.statementTimeoutMs
      },
      pgBouncer: state.pgBouncer,
      recentAlerts: state.recentAlerts.slice(0, 10),
      recentSlowQueries: state.recentSlowQueries.slice(0, 5)
    };
  };

  registeredPools.set(name, state);
  return state;
}

function unregisterPool(name) {
  registeredPools.delete(name);
}

function getPoolMonitor(name) {
  return registeredPools.get(name) || null;
}

function getAllPoolsMetrics() {
  const pools = {};
  const activeAlerts = [];
  for (const [name, state] of registeredPools.entries()) {
    const snap = state.getSnapshot();
    pools[name] = snap;
    if (snap.alertLevel !== 'HEALTHY') {
      activeAlerts.push({
        pool: name,
        level: snap.alertLevel,
        utilizationPercent: snap.utilizationPercent,
        activeConnections: snap.activeConnections,
        maxConnections: snap.maxConnections,
        waitingRequests: snap.waitingRequests
      });
    }
  }
  return {
    capturedAt: new Date().toISOString(),
    poolCount: Object.keys(pools).length,
    overallAlertLevel: activeAlerts.some((a) => a.level === 'CRITICAL')
      ? 'CRITICAL'
      : (activeAlerts.some((a) => a.level === 'WARNING') ? 'WARNING' : 'HEALTHY'),
    activeAlerts,
    pools
  };
}

module.exports = {
  detectPgBouncer,
  isTransientDbError,
  isIdempotentReadQuery,
  evaluatePoolThresholds,
  computeSafeApplicationPoolMax,
  instrumentPool,
  unregisterPool,
  getPoolMonitor,
  getAllPoolsMetrics
};
