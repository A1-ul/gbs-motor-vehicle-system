'use strict';

const { query } = require('../config/database');
const { getDemoPool, isSeparateDemoDatabaseConfigured, runWithDemoDatabase } = require('../config/demo-database');
const { verifyAccessToken } = require('../security/token.service');

const DEFAULT_DEMO_TRIAL_LIMIT = 10;

// Prefix segments under /api/v1 that count as user-created workspace entries in Demo Sandbox
const COUNTED_CREATION_PREFIXES = [
  '/machines',
  '/diagnostics/scans',
  '/diagnostics/sensors',
  '/diagnostics/warnings',
  '/diagnostics/faults',
  '/heavy-duty',
  '/repair',
  '/parts',
  '/reports',
  '/maintenance',
  '/consultations',
  '/migrations',
  '/engineering/physical-tests',
  '/engineering/instruments',
  '/media',
  '/ai-diagnostics',
  '/users'
];

const EXCLUDED_POST_PREFIXES = [
  '/auth',
  '/demo',
  '/ai-voice',
  '/notifications',
  '/users/presence',
  '/rcce',
  '/translator',
  '/realtime',
  '/localization',
  '/payments',
  '/login-background',
  '/compliance',
  '/dev-control'
];

function isCountedDemoCreationRequest(req) {
  if (!req || req.method !== 'POST') return false;
  const subPath = String(req.path || '/').toLowerCase();
  if (EXCLUDED_POST_PREFIXES.some((prefix) => subPath === prefix || subPath.startsWith(`${prefix}/`))) {
    return false;
  }
  return COUNTED_CREATION_PREFIXES.some((prefix) => subPath === prefix || subPath.startsWith(`${prefix}/`));
}

function buildDemoQuota(row = {}) {
  const limit = Number(row.demo_trial_entries_limit ?? DEFAULT_DEMO_TRIAL_LIMIT);
  const used = Math.min(limit, Math.max(0, Number(row.demo_trial_entries_used ?? 0)));
  const remaining = Math.max(0, limit - used);
  return {
    used,
    limit,
    remaining,
    limitReached: used >= limit
  };
}

async function getDemoTrialQuota(tenantId) {
  const res = await query(
    `SELECT demo_trial_entries_used, demo_trial_entries_limit
     FROM tenants
     WHERE id = $1 AND is_demo_sandbox = TRUE`,
    [tenantId]
  );
  if (res.rows.length === 0) {
    const err = new Error('Isolated demo sandbox session not found.');
    err.status = 404;
    err.code = 'DEMO_SESSION_NOT_FOUND';
    throw err;
  }
  return buildDemoQuota(res.rows[0]);
}

async function releaseReservedDemoSlot(tenantId) {
  const runner = () => query(
    `UPDATE tenants
     SET demo_trial_entries_used = GREATEST(0, demo_trial_entries_used - 1),
         updated_at = NOW()
     WHERE id = $1 AND is_demo_sandbox = TRUE`,
    [tenantId]
  );
  if (isSeparateDemoDatabaseConfigured() && getDemoPool()) {
    return runWithDemoDatabase(runner);
  }
  return runner();
}

async function demoTrialLimitMiddleware(req, res, next) {
  if (!req.isDemoContext || !isCountedDemoCreationRequest(req)) {
    return next();
  }

  const authHeader = req.headers.authorization || '';
  if (!authHeader.startsWith('Bearer ')) {
    return next();
  }

  let decoded;
  try {
    decoded = verifyAccessToken(authHeader.slice(7).trim());
  } catch (_) {
    return next();
  }

  if (!decoded || !decoded.tenantId || !decoded.isDemoSandbox) {
    return next();
  }

  const tenantId = decoded.tenantId;

  try {
    const updateRes = await query(
      `UPDATE tenants
       SET demo_trial_entries_used = demo_trial_entries_used + 1,
           updated_at = NOW()
       WHERE id = $1
         AND is_demo_sandbox = TRUE
         AND demo_trial_entries_used < demo_trial_entries_limit
       RETURNING demo_trial_entries_used, demo_trial_entries_limit`,
      [tenantId]
    );

    if (updateRes.rows.length === 0) {
      const current = await getDemoTrialQuota(tenantId).catch(() => ({
        used: DEFAULT_DEMO_TRIAL_LIMIT,
        limit: DEFAULT_DEMO_TRIAL_LIMIT,
        remaining: 0,
        limitReached: true
      }));
      const err = new Error(
        `Demo sandbox 10-entry trial limit reached (${current.used}/${current.limit} entries used). Sign in or register a live workspace to create more records.`
      );
      err.status = 403;
      err.code = 'DEMO_TRIAL_LIMIT_REACHED';
      err.details = { demoTrialQuota: current };
      return next(err);
    }

    const quota = buildDemoQuota(updateRes.rows[0]);
    req.demoTrialQuota = quota;
    res.setHeader('X-GBS-Demo-Trial-Used', String(quota.used));
    res.setHeader('X-GBS-Demo-Trial-Limit', String(quota.limit));
    res.setHeader('X-GBS-Demo-Trial-Remaining', String(quota.remaining));

    res.once('finish', () => {
      if (res.statusCode >= 400) {
        releaseReservedDemoSlot(tenantId).catch(() => {});
      }
    });

    return next();
  } catch (err) {
    return next(err);
  }
}

module.exports = {
  DEFAULT_DEMO_TRIAL_LIMIT,
  isCountedDemoCreationRequest,
  getDemoTrialQuota,
  demoTrialLimitMiddleware
};
