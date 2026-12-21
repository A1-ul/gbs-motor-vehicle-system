'use strict';

const { collectLiveSystemTelemetry } = require('./telemetry.service');
const { MODULE_REGISTRY } = require('../config/constants');
const { getEnvironmentStatus } = require('../config/environment');
const { verifyDatabaseConnection, getAllPoolsMetrics } = require('../config/database');
const { verifyDemoDatabaseConnection } = require('../config/demo-database');

function sanitizeFailureReason(raw) {
  if (!raw) return null;
  return String(raw)
    .replace(/postgres(?:ql)?:\/\/[^\s]+/gi, '[REDACTED_DB_URL]')
    .slice(0, 240);
}

let lastStartupVerificationReport = null;

function setStartupVerificationReport(report) {
  lastStartupVerificationReport = report;
}

function getStartupVerificationReport() {
  return lastStartupVerificationReport;
}

async function getHealth(req, res, next) {
  try {
    const [telemetry, envStatus, demoDb] = await Promise.all([
      collectLiveSystemTelemetry(),
      getEnvironmentStatus(),
      verifyDemoDatabaseConnection()
    ]);
    const dbOk = telemetry.services.database.status === 'CONNECTED';
    const storageOk = telemetry.services.storage.allWritable;
    const overallStatus = dbOk && storageOk && !envStatus.criticalMismatch ? 'HEALTHY' : 'DEGRADED';

    res.status(dbOk ? 200 : 503).json({
      success: dbOk,
      status: overallStatus,
      system: 'GBS UIMDES (GBS_MOTOR_VEHICLE_SYSTEM)',
      company: 'GBS COMPANY OF MANAGEMENT SYSTEMS',
      timestamp: telemetry.timestamp,
      uptimeSeconds: telemetry.uptimeSeconds,
      environment: {
        app: envStatus.appEnvironment,
        database: envStatus.databaseEnvironment,
        matched: envStatus.matched
      },
      services: {
        database: telemetry.services.database.status,
        databaseLatencyMs: telemetry.services.database.latencyMs,
        demoDatabase: demoDb.status,
        demoMode: demoDb.mode,
        redis: telemetry.services.redis.status,
        bullmqReady: telemetry.services.redis.bullmqReady,
        queueEngine: telemetry.services.redis.bullmqReady ? 'BULLMQ_REDIS' : 'POSTGRESQL_DURABLE_QUEUE',
        storage: telemetry.services.storage.status
      },
      modules: {
        totalRegistered: MODULE_REGISTRY.length,
        activeCount: MODULE_REGISTRY.filter((m) => m.status === 'ACTIVE').length
      }
    });
  } catch (err) {
    next(err);
  }
}

async function getStartupReport(req, res, next) {
  try {
    res.status(200).json({
      success: true,
      startupVerification: lastStartupVerificationReport || {
        status: 'NOT_YET_EXECUTED'
      }
    });
  } catch (err) {
    next(err);
  }
}

async function getCentralEngineHealth(req, res) {
  const probeStartedAt = Date.now();
  res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, proxy-revalidate');
  res.setHeader('Pragma', 'no-cache');

  try {
    const db = await verifyDatabaseConnection();
    const pools = getAllPoolsMetrics();
    const dbConnected = db.status === 'CONNECTED';
    const poolCritical = pools.overallAlertLevel === 'CRITICAL';

    const centralEngineStatus = poolCritical ? 'DEGRADED' : 'ONLINE';
    const overallState = dbConnected && !poolCritical ? 'ONLINE' : 'DEGRADED';

    res.status(200).json({
      success: true,
      overallState,
      centralEngineStatus,
      databaseStatus: dbConnected ? 'CONNECTED' : 'DISCONNECTED',
      databaseLatencyMs: db.latencyMs ?? null,
      probeDurationMs: Date.now() - probeStartedAt,
      uptimeSeconds: Math.round(process.uptime()),
      poolAlertLevel: pools.overallAlertLevel || 'HEALTHY',
      failureReason: dbConnected ? null : sanitizeFailureReason(db.error || 'Database unreachable'),
      serverTime: new Date().toISOString()
    });
  } catch (err) {
    res.status(200).json({
      success: false,
      overallState: 'DEGRADED',
      centralEngineStatus: 'DEGRADED',
      databaseStatus: 'DISCONNECTED',
      databaseLatencyMs: null,
      probeDurationMs: Date.now() - probeStartedAt,
      uptimeSeconds: Math.round(process.uptime()),
      poolAlertLevel: 'UNKNOWN',
      failureReason: sanitizeFailureReason(err.message || 'Central engine health probe failed'),
      serverTime: new Date().toISOString()
    });
  }
}

module.exports = {
  setStartupVerificationReport,
  getStartupVerificationReport,
  getHealth,
  getStartupReport,
  getCentralEngineHealth
};
