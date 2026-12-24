'use strict';

/**
 * GBS-RCCE Central Business Rules Engine (Pure Deterministic Logic — Zero AI).
 * Evaluates required fields, record ownership, role competence, approval state, and transaction invariants.
 */
function evaluateBusinessRules({
  requiredFields = [],
  payload = {},
  actor = null,
  allowedRoles = null,
  targetRecord = null,
  requiredApprovalState = null,
  numericChecks = []
} = {}) {
  const violations = [];

  // 1. Required fields completeness
  const missingFields = [];
  for (const field of requiredFields) {
    const val = payload ? payload[field] : undefined;
    if (val === undefined || val === null || (typeof val === 'string' && val.trim() === '')) {
      missingFields.push(field);
    }
  }
  if (missingFields.length > 0) {
    violations.push({
      rule: 'REQUIRED_FIELDS',
      code: 'MISSING_INFORMATION',
      httpStatus: 400,
      message: `Some required information is missing: ${missingFields.join(', ')}.`,
      fields: missingFields
    });
  }

  // 2. Role authorization
  if (Array.isArray(allowedRoles) && allowedRoles.length > 0) {
    const actorRole = String(actor?.roleCode || '').toUpperCase();
    if (!allowedRoles.map((r) => String(r).toUpperCase()).includes(actorRole)) {
      violations.push({
        rule: 'ROLE_AUTHORIZATION',
        code: 'UNAUTHORIZED_ACTION',
        httpStatus: 403,
        message: 'You do not have permission to perform this operation.'
      });
    }
  }

  // 3. Record ownership / tenant isolation
  if (targetRecord && actor && actor.tenantId && targetRecord.tenant_id && targetRecord.tenant_id !== actor.tenantId) {
    violations.push({
      rule: 'TENANT_RECORD_OWNERSHIP',
      code: 'UNAUTHORIZED_ACTION',
      httpStatus: 403,
      message: 'You do not have permission to access a record outside your organization.'
    });
  }

  // 4. Approval workflow state check
  if (requiredApprovalState && targetRecord) {
    const currentState = targetRecord.approval_status || targetRecord.status;
    if (currentState !== requiredApprovalState) {
      violations.push({
        rule: 'APPROVAL_WORKFLOW_STATE',
        code: 'BUSINESS_RULE_VIOLATION',
        httpStatus: 422,
        message: `Record state must be ${requiredApprovalState}, but is currently ${currentState}.`
      });
    }
  }

  // 5. Numeric / financial transaction invariants
  for (const chk of numericChecks) {
    const raw = payload ? payload[chk.field] : undefined;
    if (raw === undefined || raw === null) continue;
    const num = Number(raw);
    if (!Number.isFinite(num) || (chk.min !== undefined && num < chk.min) || (chk.max !== undefined && num > chk.max)) {
      violations.push({
        rule: 'NUMERIC_TRANSACTION_BOUND',
        code: 'BUSINESS_RULE_VIOLATION',
        httpStatus: 422,
        field: chk.field,
        message: chk.message || `Field ${chk.field} is outside permitted business bounds.`
      });
    }
  }

  const first = violations[0] || null;
  return {
    passed: violations.length === 0,
    code: first ? first.code : 'OPERATION_SUCCESS',
    httpStatus: first ? first.httpStatus : 200,
    message: first ? first.message : 'All business rules satisfied.',
    violations
  };
}

module.exports = {
  evaluateBusinessRules
};
