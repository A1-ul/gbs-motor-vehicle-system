'use strict';

const { evaluateAllSubscriptionCountdowns, computeCountdown } = require('../tenants/countdown.engine');
const { query } = require('../config/database');
const { getSocketServer } = require('../realtime/socket.server');
const { logger } = require('../monitoring/logger');

let schedulerTimer = null;

async function broadcastDeveloperCountdowns() {
  const io = getSocketServer();
  if (!io) return;

  const res = await query(
    `SELECT t.id AS tenant_id, t.tenant_uid, t.tenant_code, t.name AS tenant_name,
            t.last_activity_at, s.status AS subscription_status,
            s.trial_start_at, s.trial_end_at, s.subscription_end_at, s.grace_period_end_at,
            p.plan_name
     FROM tenants t
     JOIN subscriptions s ON s.tenant_id = t.id
     JOIN subscription_plans p ON p.id = s.plan_id
     WHERE t.is_demo_sandbox = FALSE`
  );

  const items = res.rows.map((r) => ({
    tenantId: r.tenant_id,
    tenantUid: r.tenant_uid,
    tenantName: r.tenant_name,
    planName: r.plan_name,
    subscriptionStatus: r.subscription_status,
    trialStartDate: r.trial_start_at,
    trialEndDate: r.trial_end_at,
    lastActivity: r.last_activity_at,
    countdown: computeCountdown({
      status: r.subscription_status,
      trial_end_at: r.trial_end_at,
      subscription_end_at: r.subscription_end_at,
      grace_period_end_at: r.grace_period_end_at
    })
  }));

  io.of('/developer').emit('developer:countdowns', {
    serverTime: new Date().toISOString(),
    tenants: items
  });
}

function startCountdownScheduler(intervalMs = 60000) {
  if (schedulerTimer) return;
  schedulerTimer = setInterval(async () => {
    try {
      await evaluateAllSubscriptionCountdowns();
      await broadcastDeveloperCountdowns();
    } catch (err) {
      logger.error('Countdown scheduler tick failed', { error: err.message });
    }
  }, intervalMs);
  if (typeof schedulerTimer.unref === 'function') {
    schedulerTimer.unref();
  }
}

function stopCountdownScheduler() {
  if (schedulerTimer) {
    clearInterval(schedulerTimer);
    schedulerTimer = null;
  }
}

module.exports = {
  startCountdownScheduler,
  stopCountdownScheduler,
  broadcastDeveloperCountdowns
};
