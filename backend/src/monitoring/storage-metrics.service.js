'use strict';

const { query } = require('../config/database');
const { config } = require('../config/env');

function evaluateStorageAlert(utilizationPercent) {
  if (utilizationPercent >= 90) return 'CRITICAL';
  if (utilizationPercent >= 75) return 'WARNING';
  return 'HEALTHY';
}

async function collectPostgresServerMetrics(queryFn = query) {
  const [activityRes, dbStatsRes, settingsRes] = await Promise.all([
    queryFn(
      `SELECT
         COUNT(*)::int AS total_backends,
         COUNT(*) FILTER (WHERE state = 'active')::int AS active_backends,
         COUNT(*) FILTER (WHERE state = 'idle')::int AS idle_backends,
         COUNT(*) FILTER (WHERE state = 'idle in transaction')::int AS idle_in_tx_backends,
         COUNT(*) FILTER (WHERE wait_event_type = 'Lock')::int AS lock_waiting_backends
       FROM pg_stat_activity
       WHERE datname = current_database()`
    ).catch(() => ({ rows: [{}] })),
    queryFn(
      `SELECT
         numbackends::int AS num_backends,
         xact_commit::bigint AS xact_commit,
         xact_rollback::bigint AS xact_rollback,
         blks_read::bigint AS blks_read,
         blks_hit::bigint AS blks_hit,
         deadlocks::bigint AS deadlocks,
         temp_bytes::bigint AS temp_bytes
       FROM pg_stat_database
       WHERE datname = current_database()`
    ).catch(() => ({ rows: [{}] })),
    queryFn(
      `SELECT name, setting, unit
       FROM pg_settings
       WHERE name IN ('max_connections', 'shared_buffers', 'work_mem', 'effective_cache_size')`
    ).catch(() => ({ rows: [] }))
  ]);

  const act = activityRes.rows[0] || {};
  const stats = dbStatsRes.rows[0] || {};
  const settingsMap = {};
  for (const row of settingsRes.rows || []) {
    settingsMap[row.name] = row.unit ? `${row.setting} (${row.unit})` : String(row.setting);
  }

  const maxConnections = Number(settingsRes.rows?.find((r) => r.name === 'max_connections')?.setting || 100);
  const totalBackends = Number(act.total_backends || stats.num_backends || 0);
  const serverConnectionUtilizationPercent = maxConnections > 0
    ? Number(((totalBackends / maxConnections) * 100).toFixed(2))
    : 0;

  const blksRead = Number(stats.blks_read || 0);
  const blksHit = Number(stats.blks_hit || 0);
  const totalBlks = blksRead + blksHit;
  const cacheHitRatioPercent = totalBlks > 0
    ? Number(((blksHit / totalBlks) * 100).toFixed(2))
    : 100;

  const serverAlertLevel = serverConnectionUtilizationPercent >= 95
    ? 'CRITICAL'
    : (serverConnectionUtilizationPercent >= 80 ? 'WARNING' : 'HEALTHY');

  return {
    capturedAt: new Date().toISOString(),
    maxConnections,
    totalBackends,
    activeBackends: Number(act.active_backends || 0),
    idleBackends: Number(act.idle_backends || 0),
    idleInTransactionBackends: Number(act.idle_in_tx_backends || 0),
    lockWaitingBackends: Number(act.lock_waiting_backends || 0),
    serverConnectionUtilizationPercent,
    serverAlertLevel,
    cacheHitRatioPercent,
    transactionsCommitted: Number(stats.xact_commit || 0),
    transactionsRolledBack: Number(stats.xact_rollback || 0),
    deadlocks: Number(stats.deadlocks || 0),
    tempMB: Number((Number(stats.temp_bytes || 0) / (1024 * 1024)).toFixed(2)),
    memoryConfiguration: {
      sharedBuffers: settingsMap.shared_buffers || 'managed',
      workMem: settingsMap.work_mem || 'managed',
      effectiveCacheSize: settingsMap.effective_cache_size || 'managed'
    }
  };
}

async function collectDatabaseStorageAndQueueMetrics(queryFn = query) {
  const quotaMB = Number(config.database.storageQuotaMB || 512);
  const quotaBytes = quotaMB * 1024 * 1024;

  const [sizeRes, topTablesRes, mediaRes, backupRes, queueRes, lastBackupRes, postgresServer] = await Promise.all([
    queryFn('SELECT pg_database_size(current_database())::bigint AS db_bytes'),
    queryFn(
      `SELECT c.relname AS table_name,
              pg_total_relation_size(c.oid)::bigint AS total_bytes,
              COALESCE(s.n_live_tup, 0)::bigint AS estimated_rows
       FROM pg_class c
       JOIN pg_namespace n ON n.oid = c.relnamespace
       LEFT JOIN pg_stat_user_tables s ON s.relid = c.oid
       WHERE n.nspname = 'public' AND c.relkind = 'r'
       ORDER BY pg_total_relation_size(c.oid) DESC
       LIMIT 10`
    ).catch(() => ({ rows: [] })),
    queryFn(
      `SELECT COUNT(*)::int AS file_count, COALESCE(SUM(file_size_bytes), 0)::bigint AS total_bytes
       FROM public.media_assets`
    ).catch(() => ({ rows: [{ file_count: 0, total_bytes: 0 }] })),
    queryFn(
      `SELECT COUNT(*)::int AS archive_count, COALESCE(SUM(octet_length(encrypted_payload)), 0)::bigint AS total_bytes
       FROM public.backup_archives`
    ).catch(() => ({ rows: [{ archive_count: 0, total_bytes: 0 }] })),
    queryFn(
      `SELECT
         COUNT(*) FILTER (WHERE status = 'QUEUED')::int AS queued,
         COUNT(*) FILTER (WHERE status = 'PROCESSING')::int AS processing,
         COUNT(*) FILTER (WHERE status = 'COMPLETED')::int AS completed,
         COUNT(*) FILTER (WHERE status = 'FAILED')::int AS failed
       FROM public.durable_job_queue`
    ).catch(() => ({ rows: [{ queued: 0, processing: 0, completed: 0, failed: 0 }] })),
    queryFn(
      `SELECT id, backup_type, trigger_mode, verification_status, file_size_bytes, created_at
       FROM public.backup_records
       ORDER BY created_at DESC
       LIMIT 1`
    ).catch(() => ({ rows: [] })),
    collectPostgresServerMetrics(queryFn).catch(() => null)
  ]);

  const dbBytes = Number(sizeRes.rows[0]?.db_bytes || 0);
  const dbMB = Number((dbBytes / (1024 * 1024)).toFixed(2));
  const remainingMB = Number(Math.max(0, quotaMB - dbMB).toFixed(2));
  const utilizationPercent = quotaBytes > 0 ? Number(((dbBytes / quotaBytes) * 100).toFixed(2)) : 0;
  const alertLevel = evaluateStorageAlert(utilizationPercent);

  const mediaRow = mediaRes.rows[0] || { file_count: 0, total_bytes: 0 };
  const archiveRow = backupRes.rows[0] || { archive_count: 0, total_bytes: 0 };
  const queueRow = queueRes.rows[0] || { queued: 0, processing: 0, completed: 0, failed: 0 };

  return {
    capturedAt: new Date().toISOString(),
    databaseStorage: {
      usedBytes: dbBytes,
      usedMB: dbMB,
      quotaMB,
      remainingMB,
      utilizationPercent,
      alertLevel,
      thresholds: { warningPercent: 75, criticalPercent: 90 },
      topTables: topTablesRes.rows.map((r) => ({
        tableName: r.table_name,
        totalMB: Number((Number(r.total_bytes || 0) / (1024 * 1024)).toFixed(3)),
        estimatedRows: Number(r.estimated_rows || 0)
      }))
    },
    postgresServer,
    mediaStorage: {
      backend: config.integrations.mediaStorage.backend,
      persistentAcrossRedeploys: true,
      fileCount: Number(mediaRow.file_count || 0),
      totalMB: Number((Number(mediaRow.total_bytes || 0) / (1024 * 1024)).toFixed(3))
    },
    backupHealth: {
      persistentArchiveCount: Number(archiveRow.archive_count || 0),
      archivesTotalMB: Number((Number(archiveRow.total_bytes || 0) / (1024 * 1024)).toFixed(3)),
      latestBackup: lastBackupRes.rows[0] || null
    },
    backgroundJobs: {
      queued: Number(queueRow.queued || 0),
      processing: Number(queueRow.processing || 0),
      completed: Number(queueRow.completed || 0),
      failed: Number(queueRow.failed || 0)
    }
  };
}

module.exports = {
  evaluateStorageAlert,
  collectPostgresServerMetrics,
  collectDatabaseStorageAndQueueMetrics
};
