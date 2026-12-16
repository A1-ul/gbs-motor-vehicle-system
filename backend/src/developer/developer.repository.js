'use strict';

const { query } = require('../config/database');

async function findDeveloperByEmail(email) {
  const res = await query(
    `SELECT * FROM developer_accounts WHERE LOWER(email) = LOWER($1)`,
    [email]
  );
  return res.rows[0] || null;
}

async function countVerifiedDevices(developerId) {
  const res = await query(
    `SELECT COUNT(*)::int AS cnt FROM developer_devices WHERE developer_id = $1 AND is_verified = TRUE`,
    [developerId]
  );
  return res.rows[0].cnt;
}

async function findDevice(developerId, deviceFingerprint) {
  const res = await query(
    `SELECT * FROM developer_devices WHERE developer_id = $1 AND device_fingerprint = $2`,
    [developerId, deviceFingerprint]
  );
  return res.rows[0] || null;
}

async function upsertDevice({ developerId, deviceFingerprint, deviceLabel, ipAddress, userAgent, isVerified }) {
  const res = await query(
    `INSERT INTO developer_devices (developer_id, device_fingerprint, device_label, ip_address, user_agent, is_verified, verified_at, last_seen_at)
     VALUES ($1, $2, $3, $4, $5, $6, CASE WHEN $6 THEN NOW() ELSE NULL END, NOW())
     ON CONFLICT (developer_id, device_fingerprint) DO UPDATE SET
       device_label = COALESCE(EXCLUDED.device_label, developer_devices.device_label),
       ip_address = EXCLUDED.ip_address,
       user_agent = EXCLUDED.user_agent,
       is_verified = CASE WHEN EXCLUDED.is_verified THEN TRUE ELSE developer_devices.is_verified END,
       verified_at = CASE WHEN EXCLUDED.is_verified AND developer_devices.verified_at IS NULL THEN NOW() ELSE developer_devices.verified_at END,
       last_seen_at = NOW()
     RETURNING *`,
    [developerId, deviceFingerprint, deviceLabel || 'Developer Workstation', ipAddress || null, userAgent || null, Boolean(isVerified)]
  );
  return res.rows[0];
}

async function createDeveloperSession({ developerId, deviceId, tokenHash, ipAddress, expiresAt }) {
  const res = await query(
    `INSERT INTO developer_sessions (developer_id, device_id, token_hash, mfa_verified, ip_address, expires_at)
     VALUES ($1, $2, $3, TRUE, $4, $5)
     RETURNING *`,
    [developerId, deviceId, tokenHash, ipAddress || null, expiresAt]
  );
  return res.rows[0];
}

async function recordDeveloperLog({ developerId = null, channel, action, targetTenantId = null, ipAddress = null, deviceFingerprint = null, severity = 'INFO', metadata = {} }) {
  await query(
    `INSERT INTO developer_audit_logs (developer_id, log_channel, action, target_tenant_id, ip_address, device_fingerprint, severity, metadata)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8)`,
    [developerId, channel, action, targetTenantId, ipAddress, deviceFingerprint, severity, JSON.stringify(metadata)]
  );
}

async function listDeveloperDevices(developerId) {
  const res = await query(
    `SELECT id, device_fingerprint, device_label, ip_address, is_verified, verified_at, last_seen_at, created_at
     FROM developer_devices
     WHERE developer_id = $1
     ORDER BY last_seen_at DESC`,
    [developerId]
  );
  return res.rows;
}

async function getTenantConsoleSummary() {
  const res = await query(
    `SELECT
       COUNT(*) FILTER (WHERE is_demo_sandbox = FALSE)::int AS total_tenants,
       COUNT(*) FILTER (WHERE is_demo_sandbox = FALSE AND status IN ('ACTIVE_TRIAL', 'TRIAL_EXPIRING', 'ACTIVE_PAID', 'GRACE_PERIOD'))::int AS active_tenants,
       COUNT(*) FILTER (WHERE is_demo_sandbox = FALSE AND status IN ('ACTIVE_TRIAL', 'TRIAL_EXPIRING'))::int AS trial_tenants,
       COUNT(*) FILTER (WHERE is_demo_sandbox = FALSE AND status = 'TRIAL_EXPIRING')::int AS expiring_tenants,
       COUNT(*) FILTER (WHERE is_demo_sandbox = FALSE AND status = 'TRIAL_EXPIRED')::int AS expired_tenants,
       COUNT(*) FILTER (WHERE is_demo_sandbox = FALSE AND status = 'SUSPENDED')::int AS suspended_tenants,
       COUNT(*) FILTER (WHERE is_demo_sandbox = FALSE AND status = 'CANCELLED')::int AS cancelled_tenants,
       COUNT(*) FILTER (WHERE is_demo_sandbox = FALSE AND status = 'ACTIVE_PAID')::int AS paid_tenants,
       COUNT(*) FILTER (WHERE is_demo_sandbox = FALSE AND (status = 'LOCKED' OR is_locked = TRUE))::int AS locked_tenants,
       COUNT(*) FILTER (WHERE is_demo_sandbox = FALSE AND status IN ('PENDING', 'VERIFICATION_REQUIRED'))::int AS unverified_tenants,
       COUNT(*) FILTER (WHERE is_demo_sandbox = FALSE AND status = 'ARCHIVED')::int AS archived_tenants,
       COUNT(*) FILTER (WHERE is_demo_sandbox = TRUE)::int AS demo_sandbox_tenants
     FROM tenants`
  );
  return res.rows[0];
}

async function listTenantsWithDetails({ status = null, search = null } = {}) {
  const params = [];
  const where = ['t.is_demo_sandbox = FALSE'];
  if (status) {
    params.push(status);
    where.push(`t.status = $${params.length}`);
  }
  if (search) {
    params.push(`%${search.trim()}%`);
    where.push(`(t.name ILIKE $${params.length} OR t.tenant_code ILIKE $${params.length} OR t.tenant_uid ILIKE $${params.length} OR i.official_email ILIKE $${params.length})`);
  }

  const res = await query(
    `SELECT t.*, i.institution_type, i.country, i.region, i.city, i.official_email, i.official_phone,
            i.rep_full_name, i.registration_number,
            s.id AS subscription_id, s.status AS subscription_status, s.billing_cycle,
            s.trial_start_at, s.trial_end_at, s.subscription_start_at, s.subscription_end_at, s.grace_period_end_at,
            p.plan_code, p.plan_name, p.monthly_price_usd, p.annual_price_usd,
            (SELECT COUNT(*)::int FROM users u WHERE u.tenant_id = t.id) AS user_count,
            (SELECT COUNT(*)::int FROM registered_machines m WHERE m.tenant_id = t.id) AS machine_count,
            (SELECT MAX(u.last_login_at) FROM users u WHERE u.tenant_id = t.id) AS last_user_login_at
     FROM tenants t
     LEFT JOIN institutions i ON i.tenant_id = t.id
     LEFT JOIN subscriptions s ON s.tenant_id = t.id
     LEFT JOIN subscription_plans p ON p.id = s.plan_id
     WHERE ${where.join(' AND ')}
     ORDER BY t.created_at DESC`,
    params
  );
  return res.rows;
}

async function getTenantFullRecord(tenantId) {
  const res = await query(
    `SELECT t.*, row_to_json(i.*) AS institution,
            s.id AS subscription_id, s.status AS subscription_status, s.billing_cycle,
            s.trial_start_at, s.trial_end_at, s.subscription_start_at, s.subscription_end_at, s.grace_period_end_at,
            p.plan_code, p.plan_name, p.monthly_price_usd, p.annual_price_usd, p.max_users, p.max_machines
     FROM tenants t
     LEFT JOIN institutions i ON i.tenant_id = t.id
     LEFT JOIN subscriptions s ON s.tenant_id = t.id
     LEFT JOIN subscription_plans p ON p.id = s.plan_id
     WHERE t.id = $1`,
    [tenantId]
  );
  return res.rows[0] || null;
}

async function getTenantAnalyticsData() {
  const [summaryRes, monthlyRes, planRevRes, tenantRevRes] = await Promise.all([
    query(`
      SELECT
        COUNT(*) FILTER (WHERE is_demo_sandbox = FALSE)::int AS total_tenants,
        COUNT(*) FILTER (WHERE is_demo_sandbox = FALSE AND created_at >= NOW() - INTERVAL '30 days')::int AS new_tenants_30d,
        COUNT(*) FILTER (WHERE is_demo_sandbox = FALSE AND status IN ('ACTIVE_TRIAL', 'TRIAL_EXPIRING', 'ACTIVE_PAID', 'GRACE_PERIOD'))::int AS active_tenants,
        COUNT(*) FILTER (WHERE is_demo_sandbox = FALSE AND status IN ('ACTIVE_TRIAL', 'TRIAL_EXPIRING'))::int AS trial_tenants,
        COUNT(*) FILTER (WHERE is_demo_sandbox = FALSE AND status = 'ACTIVE_PAID')::int AS paid_tenants,
        COUNT(*) FILTER (WHERE is_demo_sandbox = FALSE AND status = 'TRIAL_EXPIRED')::int AS expired_tenants,
        COUNT(*) FILTER (WHERE is_demo_sandbox = FALSE AND status = 'SUSPENDED')::int AS suspended_tenants,
        COUNT(*) FILTER (WHERE is_demo_sandbox = FALSE AND status IN ('CANCELLED', 'ARCHIVED'))::int AS churned_tenants
      FROM tenants
    `),
    query(`
      SELECT TO_CHAR(DATE_TRUNC('month', created_at), 'YYYY-MM') AS month, COUNT(*)::int AS registrations
      FROM tenants
      WHERE is_demo_sandbox = FALSE
      GROUP BY 1
      ORDER BY 1 DESC
      LIMIT 12
    `),
    query(`
      SELECT p.plan_code, p.plan_name,
             COUNT(DISTINCT s.tenant_id)::int AS subscriber_count,
             COALESCE(SUM(inv.amount_usd) FILTER (WHERE inv.status = 'PAID'), 0)::numeric(12,2) AS paid_revenue_usd
      FROM subscription_plans p
      LEFT JOIN subscriptions s ON s.plan_id = p.id
      LEFT JOIN invoices inv ON inv.subscription_id = s.id
      GROUP BY p.id, p.plan_code, p.plan_name
      ORDER BY paid_revenue_usd DESC
    `),
    query(`
      SELECT t.id AS tenant_id, t.tenant_uid, t.tenant_code, t.name,
             COALESCE(SUM(inv.amount_usd) FILTER (WHERE inv.status = 'PAID'), 0)::numeric(12,2) AS paid_revenue_usd,
             COALESCE(SUM(inv.amount_usd) FILTER (WHERE inv.status IN ('UNPAID', 'OVERDUE')), 0)::numeric(12,2) AS outstanding_usd
      FROM tenants t
      LEFT JOIN invoices inv ON inv.tenant_id = t.id
      WHERE t.is_demo_sandbox = FALSE
      GROUP BY t.id
      ORDER BY paid_revenue_usd DESC
      LIMIT 50
    `)
  ]);

  const s = summaryRes.rows[0];
  const retentionRatePct = s.total_tenants > 0
    ? Number((((s.total_tenants - s.churned_tenants) / s.total_tenants) * 100).toFixed(2))
    : 100;
  const churnRatePct = s.total_tenants > 0
    ? Number(((s.churned_tenants / s.total_tenants) * 100).toFixed(2))
    : 0;

  return {
    ...s,
    retentionRatePct,
    churnRatePct,
    monthlyRegistrations: monthlyRes.rows,
    revenueByPlan: planRevRes.rows,
    revenueByTenant: tenantRevRes.rows
  };
}

async function listLiveTenantLocations({ country = null, region = null, status = null } = {}) {
  const params = [];
  const where = ['t.is_demo_sandbox = FALSE'];
  if (country) {
    params.push(country);
    where.push(`LOWER(tl.country) = LOWER($${params.length})`);
  }
  if (region) {
    params.push(region);
    where.push(`LOWER(tl.region) = LOWER($${params.length})`);
  }
  if (status) {
    params.push(status);
    where.push(`tl.online_status = $${params.length}`);
  }

  const res = await query(
    `SELECT tl.*, t.tenant_uid, t.tenant_code, t.name AS tenant_name, t.status AS tenant_status
     FROM tenant_locations tl
     JOIN tenants t ON t.id = tl.tenant_id
     WHERE ${where.join(' AND ')}
     ORDER BY tl.emergency_flag DESC, tl.last_ping_at DESC`,
    params
  );
  return res.rows;
}

async function getLocationStats() {
  const [byCountry, byRegion] = await Promise.all([
    query(`
      SELECT tl.country, COUNT(*)::int AS branch_count,
             COUNT(*) FILTER (WHERE tl.online_status = 'ONLINE')::int AS online_count,
             COUNT(*) FILTER (WHERE tl.emergency_flag = TRUE)::int AS emergency_count
      FROM tenant_locations tl
      JOIN tenants t ON t.id = tl.tenant_id AND t.is_demo_sandbox = FALSE
      GROUP BY tl.country
      ORDER BY branch_count DESC
    `),
    query(`
      SELECT tl.country, tl.region, COUNT(*)::int AS branch_count,
             SUM(tl.active_machines_count)::int AS total_active_machines
      FROM tenant_locations tl
      JOIN tenants t ON t.id = tl.tenant_id AND t.is_demo_sandbox = FALSE
      GROUP BY tl.country, tl.region
      ORDER BY branch_count DESC
    `)
  ]);
  return { byCountry: byCountry.rows, byRegion: byRegion.rows };
}

module.exports = {
  findDeveloperByEmail,
  countVerifiedDevices,
  findDevice,
  upsertDevice,
  createDeveloperSession,
  recordDeveloperLog,
  listDeveloperDevices,
  getTenantConsoleSummary,
  listTenantsWithDetails,
  getTenantFullRecord,
  getTenantAnalyticsData,
  listLiveTenantLocations,
  getLocationStats
};
