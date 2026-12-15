'use strict';

const os = require('os');
const { verifyDatabaseConnection } = require('../config/database');
const { verifyRedisConnection } = require('../config/redis');
const { verifyStorageSubsystems } = require('../../../storage/storage-manager');
const { getSafeConfigSummary } = require('../config/env');

async function collectLiveSystemTelemetry() {
  const [database, redis] = await Promise.all([
    verifyDatabaseConnection(),
    verifyRedisConnection()
  ]);
  const storage = verifyStorageSubsystems();
  const mem = process.memoryUsage();
  const totalMem = os.totalmem();
  const freeMem = os.freemem();

  return {
    timestamp: new Date().toISOString(),
    uptimeSeconds: Math.round(process.uptime()),
    process: {
      pid: process.pid,
      nodeVersion: process.version,
      platform: process.platform,
      arch: process.arch,
      rssMB: Number((mem.rss / (1024 * 1024)).toFixed(2)),
      heapUsedMB: Number((mem.heapUsed / (1024 * 1024)).toFixed(2)),
      heapTotalMB: Number((mem.heapTotal / (1024 * 1024)).toFixed(2))
    },
    host: {
      cpus: os.cpus().length,
      loadAvg: os.loadavg(),
      totalMemoryMB: Math.round(totalMem / (1024 * 1024)),
      freeMemoryMB: Math.round(freeMem / (1024 * 1024)),
      memoryUsagePercent: Number((((totalMem - freeMem) / totalMem) * 100).toFixed(2))
    },
    services: {
      database,
      redis,
      storage
    },
    configuration: getSafeConfigSummary()
  };
}

module.exports = {
  collectLiveSystemTelemetry
};
