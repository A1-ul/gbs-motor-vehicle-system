'use strict';

const { query } = require('../config/database');

async function generateTenantIdentifiers(client, institutionName) {
  const year = new Date().getUTCFullYear();
  const countRes = await client.query('SELECT COUNT(*)::int AS cnt FROM tenants');
  const seq = countRes.rows[0].cnt + 1;
  const padded6 = String(seq).padStart(6, '0');
  const padded4 = String(seq).padStart(4, '0');
  const cleanPrefix = String(institutionName || 'ORG')
    .replace(/[^A-Za-z0-9]/g, '')
    .toUpperCase()
    .slice(0, 3)
    .padEnd(3, 'X');

  const suffixRand = Math.floor(10 + Math.random() * 89);
  return {
    tenantUid: `TEN-${year}-${padded6}-${suffixRand}`,
    tenantCode: `GBS-${cleanPrefix}-${padded4}${suffixRand}`,
    institutionUid: `INS-${year}-${padded6}-${suffixRand}`,
    subscriptionUid: `SUB-${year}-${padded6}-${suffixRand}`
  };
}

async function findPlanByCode(planCode) {
  const res = await query('SELECT * FROM subscription_plans WHERE plan_code = $1 AND is_active = TRUE', [planCode]);
  return res.rows[0] || null;
}

async function listActivePlans() {
  const res = await query('SELECT * FROM subscription_plans WHERE is_active = TRUE ORDER BY monthly_price_usd ASC');
  return res.rows;
}

async function getTenantWithSubscription(tenantId) {
  const res = await query(
    `SELECT t.*, i.institution_name, i.institution_type, i.country, i.region, i.city,
            i.official_email, i.official_phone, i.gps_latitude, i.gps_longitude,
            s.id AS subscription_id, s.status AS subscription_status, s.billing_cycle,
            s.is_lifetime, s.data_preserved_locked_at, s.last_renewal_plan,
            s.trial_start_at, s.trial_end_at, s.subscription_start_at, s.subscription_end_at,
            s.grace_period_end_at, p.plan_code, p.plan_name, p.monthly_price_usd, p.annual_price_usd,
            p.four_month_price_usd, p.eight_month_price_usd, p.twelve_month_price_usd, p.lifetime_price_usd,
            p.trial_days, p.max_users, p.max_machines, p.heavy_duty_enabled, p.live_video_enabled
     FROM tenants t
     LEFT JOIN institutions i ON i.tenant_id = t.id
     LEFT JOIN subscriptions s ON s.tenant_id = t.id
     LEFT JOIN subscription_plans p ON p.id = s.plan_id
     WHERE t.id = $1`,
    [tenantId]
  );
  return res.rows[0] || null;
}

module.exports = {
  generateTenantIdentifiers,
  findPlanByCode,
  listActivePlans,
  getTenantWithSubscription
};
