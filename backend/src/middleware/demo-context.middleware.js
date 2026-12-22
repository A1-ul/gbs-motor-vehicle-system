'use strict';

const { verifyAccessToken } = require('../security/token.service');
const {
  isSeparateDemoDatabaseConfigured,
  runWithDemoDatabase,
  runWithPrimaryDatabase
} = require('../config/demo-database');

/**
 * Request-scoped database context router (REQ-072):
 * - Hidden Developer Control Center (/dev-control) ALWAYS executes strictly on the primary database
 *   and NEVER accepts demo sandbox tokens.
 * - /demo/* routes and requests carrying a demo JWT (isDemoSandbox === true) or demo auth header
 *   execute inside runWithDemoDatabase() so ALL demo queries/writes go to the separate Demo DB.
 */
function demoContextMiddleware(req, res, next) {
  const relPath = req.path || '';

  // 1. Developer Control Center & Central Control Plane are strictly primary-database only
  if (relPath.startsWith('/dev-control') || relPath.startsWith('/central-control')) {
    req.isDemoContext = false;
    res.setHeader('X-GBS-Data-Scope', 'DEVELOPER_PRIMARY');
    return runWithPrimaryDatabase(() => next());
  }

  // 2. Demo management endpoints (/demo/*) always run in isolated demo context
  if (relPath.startsWith('/demo')) {
    req.isDemoContext = true;
    res.setHeader(
      'X-GBS-Data-Scope',
      isSeparateDemoDatabaseConfigured() ? 'DEMO_SEPARATE_DATABASE' : 'DEMO_ISOLATED_TENANT'
    );
    return runWithDemoDatabase(() => next());
  }

  // 3. Authenticated demo user JWT automatically routes every dashboard & API call to Demo DB
  const authHeader = req.headers.authorization || '';
  if (authHeader.startsWith('Bearer ')) {
    const token = authHeader.slice(7).trim();
    try {
      const decoded = verifyAccessToken(token);
      if (decoded && decoded.isDemoSandbox === true) {
        req.isDemoContext = true;
        res.setHeader(
          'X-GBS-Data-Scope',
          isSeparateDemoDatabaseConfigured() ? 'DEMO_SEPARATE_DATABASE' : 'DEMO_ISOLATED_TENANT'
        );
        return runWithDemoDatabase(() => next());
      }
    } catch (_) {
      // Invalid/expired or developer token — let route auth middleware handle it cleanly
    }
  }

  // 4. Demo auth actions (login / refresh / logout) with explicit demo header or GBS-DEMO-* tenant code
  const modeHeader = String(req.headers['x-gbs-mode'] || '').trim().toLowerCase();
  const bodyTenantCode = String((req.body && req.body.tenantCode) || '').trim().toUpperCase();
  if (relPath.startsWith('/auth') && (modeHeader === 'demo' || bodyTenantCode.startsWith('GBS-DEMO-'))) {
    req.isDemoContext = true;
    res.setHeader(
      'X-GBS-Data-Scope',
      isSeparateDemoDatabaseConfigured() ? 'DEMO_SEPARATE_DATABASE' : 'DEMO_ISOLATED_TENANT'
    );
    return runWithDemoDatabase(() => next());
  }

  req.isDemoContext = false;
  res.setHeader('X-GBS-Data-Scope', 'LIVE_PRIMARY');
  return runWithPrimaryDatabase(() => next());
}

module.exports = {
  demoContextMiddleware
};
