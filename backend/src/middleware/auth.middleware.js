'use strict';

const { verifyAccessToken } = require('../security/token.service');
const { query } = require('../config/database');

function createAuthenticateMiddleware({ allowExpiredBillingOnly = false } = {}) {
  return async function authenticateMiddleware(req, res, next) {
    try {
      const authHeader = req.headers.authorization || '';
      if (!authHeader.startsWith('Bearer ')) {
        return res.status(401).json({
          success: false,
          error: { code: 'UNAUTHORIZED', message: 'Authentication token is required.' }
        });
      }

      const token = authHeader.slice(7).trim();
      let decoded;
      try {
        decoded = verifyAccessToken(token);
      } catch (_) {
        return res.status(401).json({
          success: false,
          error: { code: 'INVALID_TOKEN', message: 'Invalid or expired authentication token.' }
        });
      }

      const userRes = await query(
        `SELECT u.id, u.tenant_id, u.role_code, u.full_name, u.email, u.approval_status, u.account_status,
                r.competence_tier, t.status AS tenant_status, t.is_locked AS tenant_locked, t.lock_reason, t.is_demo_sandbox,
                t.tenant_code, COALESCE(t.custom_brand_name, t.name) AS tenant_display_name, t.custom_logo_url,
                s.data_preserved_locked_at
         FROM users u
         JOIN roles r ON r.code = u.role_code
         JOIN tenants t ON t.id = u.tenant_id
         LEFT JOIN subscriptions s ON s.tenant_id = t.id
         WHERE u.id = $1 AND u.tenant_id = $2`,
        [decoded.sub, decoded.tenantId]
      );

      if (userRes.rows.length === 0) {
        return res.status(401).json({
          success: false,
          error: { code: 'ACCOUNT_NOT_FOUND', message: 'User account no longer exists.' }
        });
      }

      const user = userRes.rows[0];
      if (user.approval_status !== 'APPROVED' || user.account_status !== 'ACTIVE') {
        return res.status(403).json({
          success: false,
          error: {
            code: 'ACCOUNT_INACTIVE_OR_UNAPPROVED',
            message: 'Your account is not active or is awaiting administrator approval.'
          }
        });
      }

      // Only permit billing/renewal access when locked specifically by 3-month/subscription expiration (NOT manual Developer security lock)
      const isRenewalEligibleLock =
        allowExpiredBillingOnly &&
        user.role_code === 'TENANT_ADMIN' &&
        Boolean(user.data_preserved_locked_at) &&
        ['TRIAL_EXPIRED', 'LOCKED'].includes(user.tenant_status);

      if (!isRenewalEligibleLock && (user.tenant_locked || ['SUSPENDED', 'LOCKED', 'TRIAL_EXPIRED', 'CANCELLED', 'ARCHIVED'].includes(user.tenant_status))) {
        return res.status(403).json({
          success: false,
          error: {
            code: 'TENANT_ACCESS_RESTRICTED',
            message: user.lock_reason || `Organization access is currently restricted (status: ${user.tenant_status}).`,
            tenantStatus: user.tenant_status,
            dataPreserved: true,
            renewalRequired: ['TRIAL_EXPIRED', 'LOCKED'].includes(user.tenant_status)
          }
        });
      }

      const permRes = await query(
        'SELECT permission_code FROM role_permissions WHERE role_code = $1',
        [user.role_code]
      );

      req.user = {
        id: user.id,
        tenantId: user.tenant_id,
        tenantCode: user.tenant_code,
        tenantName: user.tenant_display_name,
        tenantLogoUrl: user.custom_logo_url || null,
        roleCode: user.role_code,
        competenceTier: Number(user.competence_tier),
        fullName: user.full_name,
        email: user.email,
        tenantStatus: user.tenant_status,
        tenantLocked: Boolean(user.tenant_locked),
        isDemoSandbox: Boolean(user.is_demo_sandbox),
        permissions: permRes.rows.map((p) => p.permission_code)
      };

      return next();
    } catch (err) {
      return next(err);
    }
  };
}

const authenticate = createAuthenticateMiddleware({ allowExpiredBillingOnly: false });
const authenticateAllowLockedBilling = createAuthenticateMiddleware({ allowExpiredBillingOnly: true });

module.exports = {
  authenticate,
  authenticateAllowLockedBilling
};
