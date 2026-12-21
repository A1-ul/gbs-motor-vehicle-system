'use strict';

const { query } = require('../config/database');
const { resolveAppEnvironment } = require('../config/environment');
const { createEncryptedDatabaseBackup } = require('./backup.worker');
const { processNextDurableMigrationJob } = require('./migration.worker');
const { logger } = require('../monitoring/logger');

let backupTimer = null;
let durableQueueTimer = null;
let pollerBusy = false;

async function checkAndRunScheduledBackup() {
  if (resolveAppEnvironment() !== 'PRODUCTION') {
    return { skipped: true, reason: 'NON_PRODUCTION_ENVIRONMENT' };
  }

  const lastRes = await query(
    `SELECT id, created_at
     FROM public.backup_records
     WHERE trigger_mode = 'AUTOMATIC'
     ORDER BY created_at DESC
     LIMIT 1`
  );

  const now = Date.now();
  const twentyFourHoursMs = 24 * 60 * 60 * 1000;
  if (lastRes.rows.length > 0) {
    const ageMs = now - new Date(lastRes.rows[0].created_at).getTime();
    if (ageMs < twentyFourHoursMs) {
      return { skipped: true, reason: 'RECENT_AUTOMATIC_BACKUP_EXISTS', lastBackupId: lastRes.rows[0].id };
    }
  }

  const backup = await createEncryptedDatabaseBackup({
    backupType: 'DATABASE',
    triggerMode: 'AUTOMATIC',
    developerId: null
  });
  logger.info('Scheduled automatic encrypted database backup completed.', {
    backupId: backup.id,
    tableCount: backup.table_count,
    totalRowCount: backup.total_row_count
  });
  return { skipped: false, backup };
}

function startBackupScheduler(intervalMs = 60 * 60 * 1000) {
  if (backupTimer) return;
  backupTimer = setInterval(async () => {
    try {
      await checkAndRunScheduledBackup();
    } catch (err) {
      logger.error('Automatic backup scheduler check failed', { error: err.message });
    }
  }, intervalMs);
  if (typeof backupTimer.unref === 'function') {
    backupTimer.unref();
  }
}

function stopBackupScheduler() {
  if (backupTimer) {
    clearInterval(backupTimer);
    backupTimer = null;
  }
}

function startDurableQueuePoller(intervalMs = 5000) {
  if (durableQueueTimer) return;
  durableQueueTimer = setInterval(async () => {
    if (pollerBusy) return;
    pollerBusy = true;
    try {
      await processNextDurableMigrationJob();
    } catch (err) {
      logger.error('Durable job queue poller tick failed', { error: err.message });
    } finally {
      pollerBusy = false;
    }
  }, intervalMs);
  if (typeof durableQueueTimer.unref === 'function') {
    durableQueueTimer.unref();
  }
}

function stopDurableQueuePoller() {
  if (durableQueueTimer) {
    clearInterval(durableQueueTimer);
    durableQueueTimer = null;
  }
}

module.exports = {
  checkAndRunScheduledBackup,
  startBackupScheduler,
  stopBackupScheduler,
  startDurableQueuePoller,
  stopDurableQueuePoller
};
