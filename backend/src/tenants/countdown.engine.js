'use strict';

const { query } = require('../config/database');
const { notifyTenantAdmins } = require('../notifications/notification.service');

const INITIAL_USAGE_MONTHS = 3;
const INITIAL_USAGE_DAYS = 90;

const RENEWAL_PLANS = {
  '4_MONTHS': { code: '4_MONTHS', label: '4 Months Renewal', durationDays: 120, isLifetime: false },
  '8_MONTHS': { code: '8_MONTHS', label: '8 Months Renewal', durationDays: 240, isLifetime: false },
  '12_MONTHS': { code: '12_MONTHS', label: '12 Months Renewal', durationDays: 365, isLifetime: false },
  LIFETIME: { code: 'LIFETIME', label: 'Lifetime Subscription', durationDays: null, isLifetime: true },
  MONTHLY: { code: 'MONTHLY', label: 'Monthly Billing (Legacy)', durationDays: 30, isLifetime: false },
  ANNUAL: { code: 'ANNUAL', label: 'Annual Billing (12 Months)', durationDays: 365, isLifetime: false }
};

function getRenewalPlanConfig(billingCycle) {
  const key = String(billingCycle || '4_MONTHS').toUpperCase();
  return RENEWAL_PLANS[key] || RENEWAL_PLANS['4_MONTHS'];
}

/**
 * 100% Backend-Authoritative Real-Time Countdown Computation
 * Browser MUST NEVER be the source of truth.
 */
function computeCountdown(subscription, nowDate = new Date()) {
  const nowMs = nowDate.getTime();

  // Lifetime paid subscriptions NEVER expire or lock
  const isLifetime = Boolean(
    subscription.is_lifetime ||
    String(subscription.billing_cycle || '').toUpperCase() === 'LIFETIME'
  ) && subscription.status === 'ACTIVE_PAID';

  if (isLifetime) {
    return {
      serverTime: nowDate.toISOString(),
      targetType: 'LIFETIME',
      targetDate: null,
      totalRemainingMs: null,
      remainingDays: null,
      remainingHours: null,
      remainingMinutes: null,
      remainingSeconds: null,
      formatted: 'Lifetime Subscription (Never Expires)',
      isLifetime: true,
      isExpired: false,
      dataPreserved: true
    };
  }

  let targetIso = null;
  let targetType = 'NONE';

  if (['ACTIVE_TRIAL', 'TRIAL_EXPIRING'].includes(subscription.status) && subscription.trial_end_at) {
    targetIso = subscription.trial_end_at;
    targetType = 'TRIAL_END';
  } else if (subscription.status === 'ACTIVE_PAID' && subscription.subscription_end_at) {
    targetIso = subscription.subscription_end_at;
    targetType = 'SUBSCRIPTION_END';
  } else if (subscription.status === 'GRACE_PERIOD' && subscription.grace_period_end_at) {
    targetIso = subscription.grace_period_end_at;
    targetType = 'GRACE_PERIOD_END';
  }

  if (!targetIso) {
    return {
      serverTime: nowDate.toISOString(),
      targetType,
      targetDate: null,
      totalRemainingMs: 0,
      remainingDays: 0,
      remainingHours: 0,
      remainingMinutes: 0,
      remainingSeconds: 0,
      formatted: '0 Days 0 Hours 0 Minutes 0 Seconds',
      isLifetime: false,
      isExpired: ['TRIAL_EXPIRED', 'SUSPENDED', 'LOCKED', 'CANCELLED', 'ARCHIVED'].includes(subscription.status),
      dataPreserved: true
    };
  }

  const targetMs = new Date(targetIso).getTime();
  const diffMs = Math.max(0, targetMs - nowMs);
  const totalSeconds = Math.floor(diffMs / 1000);
  const remainingDays = Math.floor(totalSeconds / 86400);
  const remainingHours = Math.floor((totalSeconds % 86400) / 3600);
  const remainingMinutes = Math.floor((totalSeconds % 3600) / 60);
  const remainingSeconds = totalSeconds % 60;

  return {
    serverTime: nowDate.toISOString(),
    targetType,
    targetDate: new Date(targetIso).toISOString(),
    totalRemainingMs: diffMs,
    remainingDays,
    remainingHours,
    remainingMinutes,
    remainingSeconds,
    formatted: `${remainingDays} Days ${remainingHours} Hours ${remainingMinutes} Minutes ${remainingSeconds} Seconds`,
    isLifetime: false,
    isExpired: diffMs === 0,
    dataPreserved: true
  };
}

/**
 * Automated 3-Month Usage Expiration & Paid Subscription Lock Engine
 * - On Day 0 expiry: PRESERVES 100% of tenant data (NEVER deletes any rows)
 * - Automatically LOCKS tenant workspace until renewed with 4_MONTHS, 8_MONTHS, 12_MONTHS, or LIFETIME plan
 * - NEVER expires or locks LIFETIME subscriptions
 */
async function evaluateAllSubscriptionCountdowns(nowDate = new Date()) {
  const res = await query(
    `SELECT s.*, t.name AS tenant_name, t.tenant_uid, t.tenant_code, t.is_demo_sandbox
     FROM subscriptions s
     JOIN tenants t ON t.id = s.tenant_id
     WHERE s.status IN ('ACTIVE_TRIAL', 'TRIAL_EXPIRING', 'ACTIVE_PAID', 'GRACE_PERIOD')`
  );

  const actions = [];

  for (const sub of res.rows) {
    const cd = computeCountdown(sub, nowDate);

    // Lifetime subscriptions are permanently exempt from expiration
    if (cd.isLifetime) {
      continue;
    }

    if (['ACTIVE_TRIAL', 'TRIAL_EXPIRING'].includes(sub.status) && sub.trial_end_at) {
      if (cd.totalRemainingMs === 0) {
        const lockReason =
          '3-month usage window expired — all institutional data is safely preserved. Renew with 4-Month, 8-Month, 12-Month, or Lifetime subscription to unlock.';
        await query(
          "UPDATE subscriptions SET status = 'TRIAL_EXPIRED', data_preserved_locked_at = NOW(), updated_at = NOW() WHERE id = $1",
          [sub.id]
        );
        await query(
          "UPDATE tenants SET status = 'TRIAL_EXPIRED', is_locked = TRUE, lock_reason = $2, updated_at = NOW() WHERE id = $1",
          [sub.tenant_id, lockReason]
        );
        await query(
          `INSERT INTO subscription_history (subscription_id, tenant_id, previous_status, new_status, changed_by_actor_type, reason, record_source)
           VALUES ($1, $2, $3, 'TRIAL_EXPIRED', 'SYSTEM_SCHEDULER', $4, 'AUTOMATED_JOB')`,
          [sub.id, sub.tenant_id, sub.status, lockReason]
        );
        await notifyTenantAdmins(sub.tenant_id, {
          category: 'SUBSCRIPTION_WARNING',
          severity: 'CRITICAL',
          title: '3-Month Usage Period Ended — Workspace Locked (All Data Preserved)',
          message: 'Your 3-month active period has ended and your workspace is now locked. All organization records remain safely preserved; renew with a 4-Month, 8-Month, 12-Month, or Lifetime plan to unlock immediately.'
        });
        actions.push({ tenantId: sub.tenant_id, action: 'TRANSITIONED_TO_TRIAL_EXPIRED_AND_LOCKED' });
      } else {
        const thresholds = [
          { days: 1, col: 'warning_day1_sent', severity: 'CRITICAL', label: 'Final Warning (1 Day Remaining)' },
          { days: 3, col: 'warning_day3_sent', severity: 'HIGH', label: 'Escalated Warning (3 Days Remaining)' },
          { days: 7, col: 'warning_day7_sent', severity: 'HIGH', label: 'Critical Warning (7 Days Remaining)' },
          { days: 14, col: 'warning_day14_sent', severity: 'MEDIUM', label: 'Warning (14 Days Remaining)' }
        ];

        for (const t of thresholds) {
          if (cd.remainingDays <= t.days && !sub[t.col]) {
            await query(
              `UPDATE subscriptions SET ${t.col} = TRUE, status = CASE WHEN $2 <= 7 THEN 'TRIAL_EXPIRING' ELSE status END, updated_at = NOW() WHERE id = $1`,
              [sub.id, t.days]
            );
            if (t.days <= 7 && sub.status === 'ACTIVE_TRIAL') {
              await query("UPDATE tenants SET status = 'TRIAL_EXPIRING', updated_at = NOW() WHERE id = $1", [sub.tenant_id]);
            }
            await notifyTenantAdmins(sub.tenant_id, {
              category: 'SUBSCRIPTION_WARNING',
              severity: t.severity,
              title: `Usage Term ${t.label}`,
              message: `${sub.tenant_name}: ${cd.formatted} remaining before automatic data-preserving lock. Renew with 4-Month, 8-Month, 12-Month, or Lifetime plan.`
            });
            actions.push({ tenantId: sub.tenant_id, action: `SENT_${t.col.toUpperCase()}` });
            break;
          }
        }
      }
    } else if (sub.status === 'ACTIVE_PAID' && sub.subscription_end_at && cd.totalRemainingMs === 0) {
      const lockReason =
        'Paid subscription term expired — all institutional data is safely preserved. Renew with 4-Month, 8-Month, 12-Month, or Lifetime subscription to unlock.';
      await query(
        "UPDATE subscriptions SET status = 'LOCKED', data_preserved_locked_at = NOW(), updated_at = NOW() WHERE id = $1",
        [sub.id]
      );
      await query(
        "UPDATE tenants SET status = 'LOCKED', is_locked = TRUE, lock_reason = $2, updated_at = NOW() WHERE id = $1",
        [sub.tenant_id, lockReason]
      );
      await query(
        `INSERT INTO subscription_history (subscription_id, tenant_id, previous_status, new_status, changed_by_actor_type, reason, record_source)
         VALUES ($1, $2, 'ACTIVE_PAID', 'LOCKED', 'SYSTEM_SCHEDULER', $3, 'AUTOMATED_JOB')`,
        [sub.id, sub.tenant_id, lockReason]
      );
      await notifyTenantAdmins(sub.tenant_id, {
        category: 'SUBSCRIPTION_WARNING',
        severity: 'CRITICAL',
        title: 'Subscription Term Expired — Workspace Locked (All Data Preserved)',
        message: 'Your subscription period has ended and your workspace is locked while preserving 100% of your data. Renew with 4-Month, 8-Month, 12-Month, or Lifetime plan to restore full access.'
      });
      actions.push({ tenantId: sub.tenant_id, action: 'LOCKED_EXPIRED_PAID_SUBSCRIPTION' });
    }
  }

  return {
    evaluatedCount: res.rows.length,
    actionsCount: actions.length,
    actions
  };
}

module.exports = {
  INITIAL_USAGE_MONTHS,
  INITIAL_USAGE_DAYS,
  RENEWAL_PLANS,
  getRenewalPlanConfig,
  computeCountdown,
  evaluateAllSubscriptionCountdowns
};
