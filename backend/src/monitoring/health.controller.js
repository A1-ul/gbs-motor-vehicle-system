'use strict';

const { collectLiveSystemTelemetry } = require('./telemetry.service');
const { MODULE_REGISTRY } = require('../config/constants');
const { getEnvironmentStatus } = require('../config/environment');
const { verifyDemoDatabaseConnection } = require('../config/demo-database');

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

module.exports = {
  setStartupVerificationReport,
  getStartupVerificationReport,
  getHealth,
  getStartupReport
};
