'use strict';

const { query } = require('../config/database');
const { isSeparateDemoDatabaseConfigured, runWithDemoDatabase } = require('../config/demo-database');
const { resolveAppEnvironment } = require('../config/environment');
const { destroyDemoSession } = require('./demo.service');
const { logger } = require('../monitoring/logger');

let purgeTimer = null;

/**
 * Auto-purges expired isolated demo sandbox sessions.
 * SAFETY GUARD: On PRODUCTION without a separate DEMO_DATABASE_URL, NEVER deletes rows from the primary DB.
 * When DEMO_DATABASE_URL is configured (or in non-production environments), cleanly destroys only expired
 * tenants explicitly flagged `is_demo_sandbox = TRUE`.
 */
async function purgeExpiredDemoSessions() {
  const separateDemoDb = isSeparateDemoDatabaseConfigured();
  const appEnv = resolveAppEnvironment();

  if (!separateDemoDb && appEnv === 'PRODUCTION') {
    return {
      skipped: true,
      reason: 'PRIMARY_PRODUCTION_DB_PROTECTED_CONFIGURE_DEMO_DATABASE_URL',
      purgedCount: 0,
      purgedTenantIds: []
    };
  }

  return runWithDemoDatabase(async () => {
    const expiredRes = await query(
      `SELECT id, tenant_uid
       FROM public.tenants
       WHERE is_demo_sandbox = TRUE
         AND (
           ((settings->>'expiresAt') IS NOT NULL AND (settings->>'expiresAt')::timestamptz < NOW())
           OR created_at < NOW() - INTERVAL '24 hours'
         )
       ORDER BY created_at ASC
       LIMIT 50`
    );

    const purgedTenantIds = [];
    const errors = [];

    for (const row of expiredRes.rows) {
      try {
        await destroyDemoSession(row.id);
        purgedTenantIds.push(row.id);
      } catch (err) {
        errors.push({ tenantId: row.id, error: err.message });
      }
    }

    if (purgedTenantIds.length > 0) {
      logger.info('Auto-purged expired demo sandbox sessions.', {
        purgedCount: purgedTenantIds.length,
        separateDemoDb
      });
    }

    return {
      skipped: false,
      separateDemoDb,
      purgedCount: purgedTenantIds.length,
      purgedTenantIds,
      errors
    };
  });
}

function startDemoPurgeScheduler(intervalMs = 15 * 60 * 1000) {
  if (purgeTimer) return;
  purgeTimer = setInterval(async () => {
    try {
      await purgeExpiredDemoSessions();
    } catch (err) {
      logger.error('Demo auto-purge scheduler tick failed', { error: err.message });
    }
  }, intervalMs);
  if (typeof purgeTimer.unref === 'function') {
    purgeTimer.unref();
  }
}

function stopDemoPurgeScheduler() {
  if (purgeTimer) {
    clearInterval(purgeTimer);
    purgeTimer = null;
  }
}

module.exports = {
  purgeExpiredDemoSessions,
  startDemoPurgeScheduler,
  stopDemoPurgeScheduler
};
