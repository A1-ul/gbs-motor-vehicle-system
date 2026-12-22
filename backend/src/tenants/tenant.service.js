'use strict';

const { query } = require('../config/database');
const { haversineMeters } = require('../config/geo');
const { getSocketServer } = require('../realtime/socket.server');
const tenantRepo = require('./tenant.repository');
const { computeCountdown } = require('./countdown.engine');
const { submitTenantRegistration } = require('./provisioning.service');
const billingService = require('./billing.service');
const verificationService = require('./verification.service');

async function getTenantSubscriptionOverview(tenantId) {
  const record = await tenantRepo.getTenantWithSubscription(tenantId);
  if (!record) {
    const err = new Error('Tenant not found.');
    err.statusCode = 404;
    err.code = 'TENANT_NOT_FOUND';
    throw err;
  }
  const countdown = computeCountdown({
    status: record.subscription_status || record.status,
    billing_cycle: record.billing_cycle,
    is_lifetime: record.is_lifetime,
    trial_end_at: record.trial_end_at,
    subscription_end_at: record.subscription_end_at,
    grace_period_end_at: record.grace_period_end_at
  });
  return {
    tenant: {
      id: record.id,
      tenantUid: record.tenant_uid,
      tenantCode: record.tenant_code,
      institutionUid: record.institution_uid,
      subscriptionUid: record.subscription_uid,
      name: record.name,
      status: record.status,
      isLocked: Boolean(record.is_locked),
      lockReason: record.lock_reason || null,
      dataPreservedLockedAt: record.data_preserved_locked_at || null,
      planCode: record.plan_code,
      planName: record.plan_name,
      billingCycle: record.billing_cycle,
      isLifetime: Boolean(record.is_lifetime),
      lastRenewalPlan: record.last_renewal_plan || null,
      pricing: {
        fourMonthUsd: Number(record.four_month_price_usd || 0),
        eightMonthUsd: Number(record.eight_month_price_usd || 0),
        twelveMonthUsd: Number(record.twelve_month_price_usd || 0),
        lifetimeUsd: Number(record.lifetime_price_usd || 0)
      },
      maxUsers: record.max_users,
      maxMachines: record.max_machines,
      heavyDutyEnabled: record.heavy_duty_enabled,
      liveVideoEnabled: record.live_video_enabled
    },
    countdown,
    renewalPolicy: billingService.getRenewalPolicy()
  };
}

/**
 * Records a branch/machine GPS heartbeat into Developer-only location tables.
 * NEVER exposes multi-tenant pins, geofences, or other tenants back to the tenant caller.
 */
async function recordBranchLocationPing(tenantId, payload) {
  const existing = await query(
    `SELECT * FROM tenant_locations WHERE tenant_id = $1 AND LOWER(branch_name) = LOWER($2) LIMIT 1`,
    [tenantId, payload.branchName || 'Primary Workshop']
  );

  let locationRow;
  if (existing.rows.length > 0) {
    const upd = await query(
      `UPDATE tenant_locations
       SET latitude = $2, longitude = $3, accuracy_meters = $4,
           online_status = $5, active_machines_count = COALESCE($6, active_machines_count),
           emergency_flag = COALESCE($7, emergency_flag), last_ping_at = NOW(), updated_at = NOW()
       WHERE id = $1
       RETURNING *`,
      [
        existing.rows[0].id,
        payload.latitude,
        payload.longitude,
        payload.accuracyMeters ?? null,
        payload.onlineStatus || 'ONLINE',
        payload.activeMachinesCount ?? null,
        payload.emergencyFlag ?? false
      ]
    );
    locationRow = upd.rows[0];
  } else {
    const instRes = await query('SELECT institution_name, country, region, city FROM institutions WHERE tenant_id = $1', [tenantId]);
    const inst = instRes.rows[0] || { country: 'Unknown', region: 'Unknown', city: 'Unknown' };
    const ins = await query(
      `INSERT INTO tenant_locations
        (tenant_id, branch_name, country, region, city, latitude, longitude, accuracy_meters, online_status, active_machines_count, emergency_flag, nearest_support_team)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, 'GBS Regional Support Desk')
       RETURNING *`,
      [
        tenantId,
        payload.branchName || `${inst.institution_name || 'Branch'} GPS Node`,
        payload.country || inst.country,
        payload.region || inst.region,
        payload.city || inst.city,
        payload.latitude,
        payload.longitude,
        payload.accuracyMeters ?? null,
        payload.onlineStatus || 'ONLINE',
        payload.activeMachinesCount || 0,
        Boolean(payload.emergencyFlag)
      ]
    );
    locationRow = ins.rows[0];
  }

  let eventType = payload.emergencyFlag ? 'EMERGENCY_DISPATCH' : 'HEARTBEAT';
  const fences = await query('SELECT * FROM geofences WHERE tenant_id = $1 AND is_active = TRUE', [tenantId]);
  let geofenceBreached = false;

  for (const fence of fences.rows) {
    const dist = haversineMeters(fence.center_latitude, fence.center_longitude, payload.latitude, payload.longitude);
    if (dist > Number(fence.radius_meters) && fence.alert_on_exit) {
      geofenceBreached = true;
      eventType = 'GEOFENCE_BREACH';
      await query(
        `INSERT INTO developer_audit_logs (log_channel, action, target_tenant_id, severity, metadata)
         VALUES ('SECURITY', 'TENANT_GEOFENCE_BREACH', $1, 'HIGH', $2)`,
        [tenantId, JSON.stringify({ geofenceId: fence.id, geofenceName: fence.name, distanceMeters: Math.round(dist), radiusMeters: Number(fence.radius_meters) })]
      );
      const io = getSocketServer();
      if (io) {
        io.of('/developer').emit('developer:geofence-breach', {
          tenantId,
          geofenceId: fence.id,
          geofenceName: fence.name,
          distanceMeters: Math.round(dist)
        });
      }
    }
  }

  await query(
    `INSERT INTO location_history (tenant_location_id, tenant_id, latitude, longitude, event_type)
     VALUES ($1, $2, $3, $4, $5)`,
    [locationRow.id, tenantId, payload.latitude, payload.longitude, eventType]
  );

  await query('UPDATE tenants SET last_activity_at = NOW() WHERE id = $1', [tenantId]);

  return {
    recorded: true,
    branchName: locationRow.branch_name,
    lastPingAt: locationRow.last_ping_at,
    geofenceEvaluated: fences.rows.length > 0,
    geofenceBreached
  };
}

module.exports = {
  submitTenantRegistration,
  getTenantSubscriptionOverview,
  recordBranchLocationPing,
  getPlans: billingService.getPlans,
  getRenewalPolicy: billingService.getRenewalPolicy,
  listTenantInvoices: billingService.listTenantInvoices,
  getTenantInvoiceDetail: billingService.getTenantInvoiceDetail,
  createSubscriptionCheckout: billingService.createSubscriptionCheckout,
  processPaymentWebhook: billingService.processPaymentWebhook,
  verifyPaystackTransaction: billingService.verifyPaystackTransaction,
  requestOnboardingVerification: verificationService.requestOnboardingVerification,
  confirmOnboardingVerification: verificationService.confirmOnboardingVerification
};
