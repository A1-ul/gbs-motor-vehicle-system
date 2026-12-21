'use strict';

const fs = require('fs');
const path = require('path');
const { query } = require('../config/database');
const { MODULE_REGISTRY } = require('../config/constants');
const { getEnvironmentStatus } = require('../config/environment');

const ROOT_DIR = path.resolve(__dirname, '../../..');

function readJsonSafe(relPath, fallback = null) {
  try {
    const abs = path.join(ROOT_DIR, relPath);
    if (!fs.existsSync(abs)) return fallback;
    return JSON.parse(fs.readFileSync(abs, 'utf8'));
  } catch (_) {
    return fallback;
  }
}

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

  const gbsSystemsRegistry = readJsonSafe('.build/gbs-systems-registry.json', { systems: [] });
  const lastDeploymentReport = readJsonSafe('.build/last-deployment-report.json', null);
  const rollbackRunbookAvailable = fs.existsSync(path.join(ROOT_DIR, 'docs', 'ROLLBACK.md'));

  return {
    environment: envStatus,
    deployment: {
      serviceName: process.env.RENDER_SERVICE_NAME || 'gbs-motor-vehicle-system (local)',
      publicUrl: process.env.RENDER_EXTERNAL_URL || 'https://gbs-motor-vehicle-system.onrender.com',
      gitCommit: process.env.RENDER_GIT_COMMIT || lastDeploymentReport?.release?.shortSha || null,
      gitBranch: process.env.RENDER_GIT_BRANCH || 'main',
      nodeVersion: process.version,
      activeModulesCount: MODULE_REGISTRY.filter((m) => m.status === 'ACTIVE').length,
      totalModulesCount: MODULE_REGISTRY.length
    },
    migrationsAppliedCount: migRes.rows.length,
    migrations: migRes.rows,
    restoreOperations: restoreRes.rows,
    recentRemoteControls: controlsRes.rows,
    rollbackRunbook: {
      available: rollbackRunbookAvailable,
      path: 'docs/ROLLBACK.md'
    },
    lastDeploymentReport,
    gbsSystemsRegistry
  };
}

module.exports = {
  getMaintenanceModeState,
  getDeploymentAndHistoryOverview
};
