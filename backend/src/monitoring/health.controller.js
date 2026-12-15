'use strict';

const { collectLiveSystemTelemetry } = require('./telemetry.service');
const { MODULE_REGISTRY } = require('../config/constants');

let lastStartupVerificationReport = null;

function setStartupVerificationReport(report) {
  lastStartupVerificationReport = report;
}

function getStartupVerificationReport() {
  return lastStartupVerificationReport;
}

async function getHealth(req, res, next) {
  try {
    const telemetry = await collectLiveSystemTelemetry();
    const dbOk = telemetry.services.database.status === 'CONNECTED';
    const storageOk = telemetry.services.storage.allWritable;
    const overallStatus = dbOk && storageOk ? 'HEALTHY' : 'DEGRADED';

    res.status(dbOk ? 200 : 503).json({
      success: dbOk,
      status: overallStatus,
      system: 'GBS UIMDES (GBS_MOTOR_VEHICLE_SYSTEM)',
      company: 'GBS COMPANY OF MANAGEMENT SYSTEMS',
      timestamp: telemetry.timestamp,
      uptimeSeconds: telemetry.uptimeSeconds,
      services: {
        database: telemetry.services.database.status,
        databaseLatencyMs: telemetry.services.database.latencyMs,
        redis: telemetry.services.redis.status,
        bullmqReady: telemetry.services.redis.bullmqReady,
        queueEngine: telemetry.services.redis.queueBackend || 'UNCONFIGURED',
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
