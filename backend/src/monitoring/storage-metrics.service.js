'use strict';

const { query } = require('../config/database');
const { config } = require('../config/env');

function evaluateStorageAlert(utilizationPercent) {
  if (utilizationPercent >= 90) return 'CRITICAL';
  if (utilizationPercent >= 75) return 'WARNING';
  return 'HEALTHY';
}

async function collectDatabaseStorageAndQueueMetrics(queryFn = query) {
  const quotaMB = Number(config.database.storageQuotaMB || 512);
  const quotaBytes = quotaMB * 1024 * 1024;

  const [sizeRes, topTablesRes, mediaRes, backupRes, queueRes, lastBackupRes] = await Promise.all([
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
    ).catch(() => ({ rows: [] }))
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
  collectDatabaseStorageAndQueueMetrics
};
