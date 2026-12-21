'use strict';

const { query } = require('../config/database');
const { notifyTenantAdmins } = require('../notifications/notification.service');

/**
 * 100% Backend-Authoritative Real-Time Countdown Computation
 * Browser MUST NEVER be the source of truth.
 */
function computeCountdown(subscription, nowDate = new Date()) {
  const nowMs = nowDate.getTime();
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
      isExpired: ['TRIAL_EXPIRED', 'SUSPENDED', 'LOCKED', 'CANCELLED', 'ARCHIVED'].includes(subscription.status)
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
    isExpired: diffMs === 0
  };
}

/**
 * Automated Trial Expiration Engine (Day 14 / Day 7 / Day 3 / Day 1 Warnings + Day 0 TRIAL_EXPIRED)
 * NEVER deletes tenant data upon expiration — strictly enforces subscription status policy.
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
    if (['ACTIVE_TRIAL', 'TRIAL_EXPIRING'].includes(sub.status) && sub.trial_end_at) {
      if (cd.totalRemainingMs === 0) {
        // Day 0: Transition ACTIVE_TRIAL -> TRIAL_EXPIRED without deleting any data
        await query("UPDATE subscriptions SET status = 'TRIAL_EXPIRED', updated_at = NOW() WHERE id = $1", [sub.id]);
        await query("UPDATE tenants SET status = 'TRIAL_EXPIRED', updated_at = NOW() WHERE id = $1", [sub.tenant_id]);
        await query(
          `INSERT INTO subscription_history (subscription_id, tenant_id, previous_status, new_status, changed_by_actor_type, reason, record_source)
           VALUES ($1, $2, $3, 'TRIAL_EXPIRED', 'SYSTEM_SCHEDULER', 'Day 0 automated trial expiration — tenant data preserved intact', 'AUTOMATED_JOB')`,
          [sub.id, sub.tenant_id, sub.status]
        );
        await notifyTenantAdmins(sub.tenant_id, {
          category: 'SUBSCRIPTION_WARNING',
          severity: 'CRITICAL',
          title: 'Trial Expired — Upgrade Required (Data Preserved)',
          message: 'Your trial period has ended. All organization records remain safely preserved; please renew or contact GBS Developer support.'
        });
        actions.push({ tenantId: sub.tenant_id, action: 'TRANSITIONED_TO_TRIAL_EXPIRED' });
      } else {
        const thresholds = [
          { days: 1, col: 'warning_day1_sent', severity: 'CRITICAL', label: 'Final Warning (1 Day Remaining)' },
          { days: 3, col: 'warning_day3_sent', severity: 'HIGH', label: 'Escalated Warning (3 Days Remaining)' },
          { days: 7, col: 'warning_day7_sent', severity: 'HIGH', label: 'Critical Warning (7 Days Remaining)' },
          { days: 14, col: 'warning_day14_sent', severity: 'MEDIUM', label: 'Warning (14 Days Remaining)' }
        ];

        for (const t of thresholds) {
          if (cd.remainingDays <= t.days && !sub[t.col]) {
            await query(`UPDATE subscriptions SET ${t.col} = TRUE, status = CASE WHEN $2 <= 7 THEN 'TRIAL_EXPIRING' ELSE status END, updated_at = NOW() WHERE id = $1`, [sub.id, t.days]);
            if (t.days <= 7 && sub.status === 'ACTIVE_TRIAL') {
              await query("UPDATE tenants SET status = 'TRIAL_EXPIRING', updated_at = NOW() WHERE id = $1", [sub.tenant_id]);
            }
            await notifyTenantAdmins(sub.tenant_id, {
              category: 'SUBSCRIPTION_WARNING',
              severity: t.severity,
              title: `Trial ${t.label}`,
              message: `${sub.tenant_name}: ${cd.formatted} remaining in trial.`
            });
            actions.push({ tenantId: sub.tenant_id, action: `SENT_${t.col.toUpperCase()}` });
            break;
          }
        }
      }
    }
  }

  return {
    evaluatedCount: res.rows.length,
    actionsCount: actions.length,
    actions
  };
}

module.exports = {
  computeCountdown,
  evaluateAllSubscriptionCountdowns
};
