'use strict';

const { verifyAccessToken } = require('../security/token.service');
const { query } = require('../config/database');

async function authenticate(req, res, next) {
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
              r.competence_tier, t.status AS tenant_status, t.is_locked AS tenant_locked, t.is_demo_sandbox
       FROM users u
       JOIN roles r ON r.code = u.role_code
       JOIN tenants t ON t.id = u.tenant_id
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

    if (user.tenant_locked || ['SUSPENDED', 'LOCKED', 'CANCELLED', 'ARCHIVED'].includes(user.tenant_status)) {
      return res.status(403).json({
        success: false,
        error: {
          code: 'TENANT_ACCESS_RESTRICTED',
          message: `Organization access is currently restricted (status: ${user.tenant_status}).`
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
      roleCode: user.role_code,
      competenceTier: Number(user.competence_tier),
      fullName: user.full_name,
      email: user.email,
      isDemoSandbox: Boolean(user.is_demo_sandbox),
      permissions: permRes.rows.map((p) => p.permission_code)
    };

    return next();
  } catch (err) {
    return next(err);
  }
}

module.exports = {
  authenticate
};
