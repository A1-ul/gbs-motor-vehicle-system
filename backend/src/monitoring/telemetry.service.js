'use strict';

const os = require('os');
const { verifyDatabaseConnection, getAllPoolsMetrics } = require('../config/database');
const { verifyDemoDatabaseConnection } = require('../config/demo-database');
const { verifyRedisConnection } = require('../config/redis');
const { verifyStorageSubsystems } = require('../../../storage/storage-manager');
const { getSafeConfigSummary } = require('../config/env');
const { getHttpMetricsSnapshot } = require('./http-metrics.middleware');
const { collectDatabaseStorageAndQueueMetrics } = require('./storage-metrics.service');

let lastCpuUsage = process.cpuUsage();
let lastCpuAt = Date.now();

function sampleProcessCpuPercent() {
  const now = Date.now();
  const elapsedMs = Math.max(1, now - lastCpuAt);
  const diff = process.cpuUsage(lastCpuUsage);
  lastCpuUsage = process.cpuUsage();
  lastCpuAt = now;
  const totalCpuMs = (diff.user + diff.system) / 1000;
  const pct = (totalCpuMs / elapsedMs) * 100;
  return Number(Math.min(100 * os.cpus().length, Math.max(0, pct)).toFixed(2));
}

function buildInfrastructureAlerts({ hostMemPct, pools, storageAndQueue, http }) {
  const alerts = [];

  if (hostMemPct >= 92) {
    alerts.push({ component: 'BACKEND_RAM', level: 'CRITICAL', message: `Host memory utilization critical (${hostMemPct}%).` });
  } else if (hostMemPct >= 80) {
    alerts.push({ component: 'BACKEND_RAM', level: 'WARNING', message: `Host memory utilization elevated (${hostMemPct}%).` });
  }

  for (const a of (pools?.activeAlerts || [])) {
    alerts.push({
      component: `DB_POOL_${String(a.pool || 'PRIMARY').toUpperCase()}`,
      level: a.level,
      message: `Pool "${a.pool}" at ${a.utilizationPercent}% (${a.activeConnections}/${a.maxConnections}, waiting=${a.waitingRequests}).`
    });
  }

  const dbStorage = storageAndQueue?.databaseStorage;
  if (dbStorage && dbStorage.alertLevel !== 'HEALTHY') {
    alerts.push({
      component: 'DATABASE_STORAGE',
      level: dbStorage.alertLevel,
      message: `PostgreSQL storage at ${dbStorage.utilizationPercent}% (${dbStorage.usedMB} MB / ${dbStorage.quotaMB} MB).`
    });
  }

  const pgServer = storageAndQueue?.postgresServer;
  if (pgServer && pgServer.serverAlertLevel !== 'HEALTHY') {
    alerts.push({
      component: 'POSTGRES_SERVER_CONNECTIONS',
      level: pgServer.serverAlertLevel,
      message: `PostgreSQL server backends at ${pgServer.serverConnectionUtilizationPercent}% (${pgServer.totalBackends}/${pgServer.maxConnections}).`
    });
  }
  if (pgServer && pgServer.deadlocks > 0) {
    alerts.push({
      component: 'POSTGRES_DEADLOCKS',
      level: 'WARNING',
      message: `PostgreSQL reported ${pgServer.deadlocks} deadlock(s) since last stats reset.`
    });
  }

  const failedJobs = storageAndQueue?.backgroundJobs?.failed || 0;
  if (failedJobs > 0) {
    alerts.push({
      component: 'BACKGROUND_JOBS',
      level: failedJobs >= 5 ? 'CRITICAL' : 'WARNING',
      message: `${failedJobs} failed background job(s) recorded in durable_job_queue.`
    });
  }

  if ((http?.totalRequests || 0) >= 20 && (http?.serverErrorRatePercent || 0) >= 5) {
    alerts.push({
      component: 'API_ERROR_RATE',
      level: http.serverErrorRatePercent >= 15 ? 'CRITICAL' : 'WARNING',
      message: `HTTP 5xx server error rate elevated (${http.serverErrorRatePercent}%).`
    });
  }

  const overallStatus = alerts.some((a) => a.level === 'CRITICAL')
    ? 'CRITICAL'
    : (alerts.some((a) => a.level === 'WARNING') ? 'WARNING' : 'HEALTHY');

  return { overallStatus, alerts };
}

async function collectLiveSystemTelemetry() {
  const [database, demoDatabase, redis, storageAndQueue] = await Promise.all([
    verifyDatabaseConnection(),
    verifyDemoDatabaseConnection(),
    verifyRedisConnection(),
    collectDatabaseStorageAndQueueMetrics().catch(() => null)
  ]);
  const storage = verifyStorageSubsystems();
  const pools = getAllPoolsMetrics();
  const http = getHttpMetricsSnapshot();

  const mem = process.memoryUsage();
  const totalMem = os.totalmem();
  const freeMem = os.freemem();
  const hostMemPct = Number((((totalMem - freeMem) / totalMem) * 100).toFixed(2));
  const cpuPercent = sampleProcessCpuPercent();
  const { overallStatus, alerts } = buildInfrastructureAlerts({ hostMemPct, pools, storageAndQueue, http });

  return {
    timestamp: new Date().toISOString(),
    overallStatus,
    uptimeSeconds: Math.round(process.uptime()),
    alerts,
    process: {
      pid: process.pid,
      nodeVersion: process.version,
      platform: process.platform,
      arch: process.arch,
      cpuPercent,
      rssMB: Number((mem.rss / (1024 * 1024)).toFixed(2)),
      heapUsedMB: Number((mem.heapUsed / (1024 * 1024)).toFixed(2)),
      heapTotalMB: Number((mem.heapTotal / (1024 * 1024)).toFixed(2))
    },
    host: {
      cpus: os.cpus().length,
      loadAvg: os.loadavg().map((v) => Number(v.toFixed(2))),
      totalMemoryMB: Math.round(totalMem / (1024 * 1024)),
      freeMemoryMB: Math.round(freeMem / (1024 * 1024)),
      memoryUsagePercent: hostMemPct
    },
    pools,
    storageAndQueue,
    postgresServer: storageAndQueue?.postgresServer || null,
    http,
    services: {
      database,
      demoDatabase,
      redis,
      storage
    },
    configuration: getSafeConfigSummary()
  };
}

module.exports = {
  collectLiveSystemTelemetry,
  buildInfrastructureAlerts
};
