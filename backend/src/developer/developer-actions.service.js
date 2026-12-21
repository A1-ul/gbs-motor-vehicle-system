'use strict';

const { query } = require('../config/database');
const { MODULE_REGISTRY } = require('../config/constants');
const { getEnvironmentStatus } = require('../config/environment');

async function getMaintenanceModeState() {
  try {
    const res = await query("SELECT control_value, updated_at FROM public.system_controls WHERE control_key = 'MAINTENANCE_MODE' LIMIT 1");
    if (res.rows.length === 0) {
      return { enabled: false, message: '', updatedAt: null };
    }
    const val = res.rows[0].control_value || {};
    return {
      enabled: Boolean(val.enabled),
      message: val.message || '',
      updatedAt: val.updatedAt || res.rows[0].updated_at
    };
  } catch (_) {
    return { enabled: false, message: '', updatedAt: null };
  }
}

async function getDeploymentAndHistoryOverview() {
  const [envStatus, migRes, restoreRes, controlsRes] = await Promise.all([
    getEnvironmentStatus(),
    query('SELECT version, filename, applied_at FROM public.schema_migrations ORDER BY version DESC'),
    query(
      `SELECT id, backup_id, pre_restore_backup_id, reason, status, tables_restored, rows_restored, error, created_at
       FROM public.restore_operations
       ORDER BY created_at DESC
       LIMIT 20`
    ).catch(() => ({ rows: [] })),
    query(
      `SELECT control_key, control_value, updated_at
       FROM public.system_controls
       WHERE control_key LIKE 'LAST_REMOTE_%' OR control_key = 'MAINTENANCE_MODE'
       ORDER BY updated_at DESC`
    ).catch(() => ({ rows: [] }))
  ]);

  return {
    environment: envStatus,
    deployment: {
      serviceName: process.env.RENDER_SERVICE_NAME || 'gbs-motor-vehicle-system (local)',
      publicUrl: process.env.RENDER_EXTERNAL_URL || null,
      gitCommit: process.env.RENDER_GIT_COMMIT || null,
      gitBranch: process.env.RENDER_GIT_BRANCH || 'main',
      nodeVersion: process.version,
      activeModulesCount: MODULE_REGISTRY.filter((m) => m.status === 'ACTIVE').length,
      totalModulesCount: MODULE_REGISTRY.length
    },
    migrationsAppliedCount: migRes.rows.length,
    migrations: migRes.rows,
    restoreOperations: restoreRes.rows,
    recentRemoteControls: controlsRes.rows
  };
}

module.exports = {
  getMaintenanceModeState,
  getDeploymentAndHistoryOverview
};
