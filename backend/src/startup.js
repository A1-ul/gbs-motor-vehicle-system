'use strict';

const http = require('http');
const { config } = require('./config/env');
const { createApp } = require('./app');
const { initSocketServer, closeSocketServer } = require('./realtime/socket.server');
const { closePool } = require('./config/database');
const { closeRedis } = require('./config/redis');
const { setStartupVerificationReport } = require('./monitoring/health.controller');
const { logger } = require('./monitoring/logger');
const { runStartupVerification, formatStartupBanner } = require('../../scripts/startup-verifier');
const { resolveAppEnvironment } = require('./config/environment');
const { startCountdownScheduler, stopCountdownScheduler } = require('./queues/countdown.scheduler');
const {
  startBackupScheduler,
  stopBackupScheduler,
  startDurableQueuePoller,
  stopDurableQueuePoller
} = require('./queues/backup.scheduler');
const { startDemoPurgeScheduler, stopDemoPurgeScheduler } = require('./demo/demo-purge.scheduler');
const { closeMigrationQueue } = require('./queues/migration.worker');

async function startServer(options = {}) {
  const port = options.port !== undefined ? options.port : config.port;
  const host = options.host || config.host;

  const app = createApp();
  const httpServer = http.createServer(app);
  const socketInfo = initSocketServer(httpServer);

  const verificationReport = await runStartupVerification({ socketInfo });
  setStartupVerificationReport(verificationReport);

  if (!verificationReport.overallReady) {
    const banner = formatStartupBanner(verificationReport);
    console.error(banner);
    logger.error('Server startup aborted due to critical verification failure.', {
      criticalFailureCount: verificationReport.criticalFailureCount
    });
    await closeSocketServer();
    await closePool();
    await closeRedis();
    throw new Error('GBS UIMDES Server Startup Verification FAILED.');
  }

  await new Promise((resolve, reject) => {
    httpServer.once('error', (err) => {
      if (err && err.code === 'EADDRINUSE') {
        const friendly = new Error(
          `Port ${port} is already in use (${host}:${port}). Another GBS UIMDES server may already be running at http://localhost:${port}, or restart with a different PORT.`
        );
        friendly.code = 'EADDRINUSE';
        return reject(friendly);
      }
      return reject(err);
    });
    httpServer.listen(port, host, () => resolve());
  });

  if (!options.disableSchedulers) {
    startCountdownScheduler(options.countdownIntervalMs || 60000);
    startBackupScheduler(options.backupIntervalMs || 60 * 60 * 1000);
    startDurableQueuePoller(options.durableQueueIntervalMs || 5000);
    startDemoPurgeScheduler(options.demoPurgeIntervalMs || 15 * 60 * 1000);
  }

  const address = httpServer.address();
  const actualPort = typeof address === 'object' && address ? address.port : port;
  const listenInfo = { host, port: actualPort };

  const banner = formatStartupBanner(verificationReport, listenInfo);
  if (!options.silent) {
    console.log(banner);
  }
  logger.info('GBS UIMDES Server started and verified cleanly.', {
    host,
    port: actualPort,
    environment: resolveAppEnvironment(),
    overallStatus: verificationReport.overallStatus
  });

  async function shutdown() {
    logger.info('Shutting down GBS UIMDES Server cleanly...');
    stopCountdownScheduler();
    stopBackupScheduler();
    stopDurableQueuePoller();
    stopDemoPurgeScheduler();
    await closeMigrationQueue();
    await closeSocketServer();
    if (httpServer.listening) {
      await new Promise((resolve) => httpServer.close(() => resolve()));
    }
    await closePool();
    await closeRedis();
  }

  return {
    app,
    httpServer,
    port: actualPort,
    verificationReport,
    shutdown
  };
}

module.exports = {
  startServer
};
