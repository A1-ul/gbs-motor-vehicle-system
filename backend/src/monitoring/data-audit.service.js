'use strict';

const { query } = require('../config/database');
const { getEnvironmentStatus } = require('../config/environment');

const PROVENANCE_TABLES = Object.freeze([
  'tenants',
  'institutions',
  'departments',
  'users',
  'subscriptions',
  'subscription_history',
  'invoices',
  'billing_transactions',
  'tenant_locations',
  'geofences',
  'registered_machines',
  'hardware_devices',
  'diagnostic_scans',
  'detected_faults',
  'early_warnings',
  'root_cause_investigations',
  'fault_response_cases',
  'repair_workflows',
  'repair_verifications',
  'replacement_decisions',
  'engineering_reports',
  'maintenance_schedules',
  'service_history',
  'consultations',
  'migration_jobs',
  'notifications',
  'audit_logs',
  'activity_logs',
  'security_events'
]);

const TENANT_SCOPED_PROVENANCE_TABLES = Object.freeze(
  PROVENANCE_TABLES.filter((t) => t !== 'tenants')
);

/**
 * Stamps record_source and app_environment for all rows belonging to a tenant inside the given executor/transaction.
 */
async function markTenantRowsProvenance(executor, tenantId, recordSource = 'DEMO_SANDBOX', appEnvironment = 'DEMO') {
  const execFn = typeof executor === 'function' ? executor : (sql, params) => executor.query(sql, params);
  await execFn(
    'UPDATE public.tenants SET record_source = $2, app_environment = $3 WHERE id = $1',
    [tenantId, recordSource, appEnvironment]
  );

  for (const tbl of TENANT_SCOPED_PROVENANCE_TABLES) {
    await execFn(
      `UPDATE public."${tbl}" SET record_source = $2, app_environment = $3 WHERE tenant_id = $1`,
      [tenantId, recordSource, appEnvironment]
    );
  }
}

/**
 * Read-only production/development data audit report.
 * NEVER modifies or deletes any record.
 */
async function buildDataAuditReport(queryFn = query) {
  const environment = await getEnvironmentStatus(queryFn);
  const tables = {};
  const reviewCandidates = {};

  for (const tbl of PROVENANCE_TABLES) {
    try {
      const [totalRes, srcRes, envRes, candRes] = await Promise.all([
        queryFn(`SELECT COUNT(*)::int AS total FROM public."${tbl}"`),
        queryFn(`SELECT record_source, COUNT(*)::int AS cnt FROM public."${tbl}" GROUP BY record_source ORDER BY record_source`),
        queryFn(`SELECT app_environment, COUNT(*)::int AS cnt FROM public."${tbl}" GROUP BY app_environment ORDER BY app_environment`),
        queryFn(`SELECT COUNT(*)::int AS cnt FROM public."${tbl}" WHERE record_source IN ('DEMO_SANDBOX', 'TEST_SUITE')`)
      ]);

      const byRecordSource = {};
      for (const r of srcRes.rows) byRecordSource[r.record_source] = r.cnt;

      const byAppEnvironment = {};
      for (const r of envRes.rows) byAppEnvironment[r.app_environment] = r.cnt;

      tables[tbl] = {
        total: totalRes.rows[0].total,
        byRecordSource,
        byAppEnvironment
      };
      if (candRes.rows[0].cnt > 0) {
        reviewCandidates[tbl] = candRes.rows[0].cnt;
      }
    } catch (err) {
      tables[tbl] = { error: err.message };
    }
  }

  const [tenantsRes, expiredDemoRes, usersRes, backupsRes, candidateTenantsRes, productionTenantsRes] = await Promise.all([
    queryFn(
      `SELECT is_demo_sandbox, status, record_source, COUNT(*)::int AS count
       FROM public.tenants
       GROUP BY is_demo_sandbox, status, record_source
       ORDER BY is_demo_sandbox, status, record_source`
    ),
    queryFn(
      `SELECT
         COUNT(*) FILTER (WHERE (settings->>'expiresAt') IS NOT NULL AND (settings->>'expiresAt')::timestamptz < NOW())::int AS expired_demo_count,
         COUNT(*)::int AS demo_total_count
       FROM public.tenants
       WHERE is_demo_sandbox = TRUE`
    ),
    queryFn(
      `SELECT COALESCE(t.is_demo_sandbox, FALSE) AS is_demo_sandbox, u.role_code, u.account_status, u.record_source, COUNT(*)::int AS count
       FROM public.users u
       LEFT JOIN public.tenants t ON t.id = u.tenant_id
       GROUP BY 1, 2, 3, 4
       ORDER BY 1, 2, 3, 4`
    ),
    queryFn(
      `SELECT storage_location, verification_status, COUNT(*)::int AS count
       FROM public.backup_records
       GROUP BY storage_location, verification_status
       ORDER BY storage_location, verification_status`
    ).catch(() => ({ rows: [] })),
    queryFn(
      `SELECT t.id, t.tenant_uid, t.tenant_code, t.name, i.official_email, t.status,
              t.is_demo_sandbox, t.record_source, t.app_environment, t.created_at,
              (SELECT COUNT(*)::int FROM public.users u WHERE u.tenant_id = t.id) AS user_count
       FROM public.tenants t
       LEFT JOIN public.institutions i ON i.tenant_id = t.id
       WHERE t.is_demo_sandbox = TRUE OR t.record_source IN ('DEMO_SANDBOX', 'TEST_SUITE')
       ORDER BY t.created_at DESC
       LIMIT 100`
    ).catch(() => ({ rows: [] })),
    queryFn(
      `SELECT t.id, t.tenant_uid, t.tenant_code, t.name, i.official_email, t.status,
              t.is_demo_sandbox, t.record_source, t.app_environment, t.created_at,
              (SELECT COUNT(*)::int FROM public.users u WHERE u.tenant_id = t.id) AS user_count
       FROM public.tenants t
       LEFT JOIN public.institutions i ON i.tenant_id = t.id
       WHERE t.is_demo_sandbox = FALSE AND COALESCE(t.record_source, 'LEGACY_UNCLASSIFIED') NOT IN ('DEMO_SANDBOX', 'TEST_SUITE')
       ORDER BY t.created_at DESC
       LIMIT 100`
    ).catch(() => ({ rows: [] }))
  ]);

  let productionTenantCount = 0;
  let demoTenantCount = 0;
  for (const r of tenantsRes.rows) {
    if (r.is_demo_sandbox) demoTenantCount += r.count;
    else productionTenantCount += r.count;
  }

  return {
    generatedAt: new Date().toISOString(),
    policy: 'READ_ONLY — no record is deleted or modified without owner authorization',
    environment,
    tenants: {
      productionCount: productionTenantCount,
      demoCount: demoTenantCount,
      expiredDemoCount: expiredDemoRes.rows[0] ? expiredDemoRes.rows[0].expired_demo_count : 0,
      breakdown: tenantsRes.rows,
      productionTenantsSummary: productionTenantsRes.rows
    },
    users: {
      breakdown: usersRes.rows
    },
    backups: {
      breakdown: backupsRes.rows
    },
    tables,
    reviewCandidates: {
      criteria: "is_demo_sandbox = TRUE OR record_source IN ('DEMO_SANDBOX', 'TEST_SUITE') — never inferred from names or dates",
      totalTablesWithCandidates: Object.keys(reviewCandidates).length,
      countsByTable: reviewCandidates,
      candidateTenants: candidateTenantsRes.rows
    }
  };
}

module.exports = {
  PROVENANCE_TABLES,
  TENANT_SCOPED_PROVENANCE_TABLES,
  markTenantRowsProvenance,
  buildDataAuditReport
};
