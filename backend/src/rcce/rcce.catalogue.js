'use strict';

/**
 * GBS-RCCE Centralized Predefined Response Catalogue (Zero AI — Deterministic Software Engineering).
 * Ensures every module shares one authoritative code/status/message contract.
 */
const RESPONSE_CATALOGUE = Object.freeze({
  OPERATION_SUCCESS: {
    code: 'OPERATION_SUCCESS',
    category: 'WORKFLOW',
    httpStatus: 200,
    severity: 'SUCCESS',
    message: 'Operation completed successfully.'
  },
  REGISTRATION_SUCCESS: {
    code: 'REGISTRATION_SUCCESS',
    category: 'REGISTRATION',
    httpStatus: 201,
    severity: 'SUCCESS',
    message: 'Registration completed successfully.'
  },
  REGISTRATION_FAILED: {
    code: 'REGISTRATION_FAILED',
    category: 'REGISTRATION',
    httpStatus: 400,
    severity: 'ERROR',
    message: 'Registration could not be completed. Please review the information and try again.'
  },
  MISSING_INFORMATION: {
    code: 'MISSING_INFORMATION',
    category: 'VALIDATION',
    httpStatus: 400,
    severity: 'WARNING',
    message: 'Some required information is missing.'
  },
  VALIDATION_ERROR: {
    code: 'VALIDATION_ERROR',
    category: 'VALIDATION',
    httpStatus: 400,
    severity: 'WARNING',
    message: 'Request validation failed. Please check the submitted fields.'
  },
  UNAUTHORIZED_ACTION: {
    code: 'UNAUTHORIZED_ACTION',
    category: 'AUTHORIZATION',
    httpStatus: 403,
    severity: 'WARNING',
    message: 'You do not have permission to perform this operation.'
  },
  AUTHENTICATION_REQUIRED: {
    code: 'AUTHENTICATION_REQUIRED',
    category: 'AUTH',
    httpStatus: 401,
    severity: 'WARNING',
    message: 'Authentication is required to access this resource.'
  },
  PAYMENT_SUCCESS: {
    code: 'PAYMENT_SUCCESS',
    category: 'PAYMENT',
    httpStatus: 200,
    severity: 'SUCCESS',
    message: 'Payment received successfully.'
  },
  PAYMENT_FAILED: {
    code: 'PAYMENT_FAILED',
    category: 'PAYMENT',
    httpStatus: 402,
    severity: 'ERROR',
    message: 'Payment could not be completed. Please verify your payment details.'
  },
  PENDING_APPROVAL: {
    code: 'PENDING_APPROVAL',
    category: 'APPROVAL',
    httpStatus: 202,
    severity: 'INFO',
    message: 'Your request has been submitted and is awaiting approval.'
  },
  RECORD_NOT_FOUND: {
    code: 'RECORD_NOT_FOUND',
    category: 'RECORD_CRUD',
    httpStatus: 404,
    severity: 'WARNING',
    message: 'No matching record was found.'
  },
  UPDATE_SUCCESS: {
    code: 'UPDATE_SUCCESS',
    category: 'RECORD_CRUD',
    httpStatus: 200,
    severity: 'SUCCESS',
    message: 'Your information has been updated successfully.'
  },
  DELETE_SUCCESS: {
    code: 'DELETE_SUCCESS',
    category: 'RECORD_CRUD',
    httpStatus: 200,
    severity: 'SUCCESS',
    message: 'Record removed successfully.'
  },
  DUPLICATE_SUBMISSION: {
    code: 'DUPLICATE_SUBMISSION',
    category: 'WORKFLOW',
    httpStatus: 409,
    severity: 'WARNING',
    message: 'Duplicate submission detected. Existing verified operation state preserved.'
  },
  BUSINESS_RULE_VIOLATION: {
    code: 'BUSINESS_RULE_VIOLATION',
    category: 'WORKFLOW',
    httpStatus: 422,
    severity: 'ERROR',
    message: 'Operation violates an active business rule.'
  },
  DATABASE_UNAVAILABLE: {
    code: 'DATABASE_UNAVAILABLE',
    category: 'SYSTEM_ERROR',
    httpStatus: 503,
    severity: 'CRITICAL',
    message: 'Database service is temporarily unavailable. Please try again shortly.'
  },
  SERVICE_UNAVAILABLE: {
    code: 'SERVICE_UNAVAILABLE',
    category: 'CONNECTIVITY',
    httpStatus: 503,
    severity: 'ERROR',
    message: 'Required external or downstream service is currently unavailable.'
  },
  NETWORK_TIMEOUT: {
    code: 'NETWORK_TIMEOUT',
    category: 'CONNECTIVITY',
    httpStatus: 504,
    severity: 'ERROR',
    message: 'Network request timed out before completion.'
  },
  OPERATION_INCOMPLETE: {
    code: 'OPERATION_INCOMPLETE',
    category: 'WORKFLOW',
    httpStatus: 422,
    severity: 'ERROR',
    message: 'Operation could not be completed cleanly. Please review status and retry safely.'
  },
  DEMO_TRIAL_LIMIT_REACHED: {
    code: 'DEMO_TRIAL_LIMIT_REACHED',
    category: 'QUOTA',
    httpStatus: 403,
    severity: 'HIGH',
    message: 'You have reached the 10-entry trial limit in the Demo Sandbox. Sign in to a live workspace to continue.'
  },
  DEVELOPER_LOGIN_LOCKED_30M: {
    code: 'DEVELOPER_LOGIN_LOCKED_30M',
    category: 'SECURITY',
    httpStatus: 423,
    severity: 'CRITICAL',
    message: 'Unauthorized developer login attempts triggered a 30-minute security lockout. All login inputs remain hidden until expiry.'
  },
  GEOFENCE_CAMERA_BLOCKED: {
    code: 'GEOFENCE_CAMERA_BLOCKED',
    category: 'AUTHORIZATION',
    httpStatus: 403,
    severity: 'WARNING',
    message: 'Camera access and clock-in are denied because you are outside the authorized organization location radius.'
  },
  ATTENDANCE_CLOCKED_IN: {
    code: 'ATTENDANCE_CLOCKED_IN',
    category: 'WORKFLOW',
    httpStatus: 201,
    severity: 'SUCCESS',
    message: 'Staff clock-in recorded with verified geofence location and picture proof.'
  },
  ATTENDANCE_CLOCKED_OUT: {
    code: 'ATTENDANCE_CLOCKED_OUT',
    category: 'WORKFLOW',
    httpStatus: 201,
    severity: 'SUCCESS',
    message: 'Staff clock-out recorded with verified geofence location and timestamp.'
  },
  INTERNAL_SERVER_ERROR: {
    code: 'INTERNAL_SERVER_ERROR',
    category: 'SYSTEM_ERROR',
    httpStatus: 500,
    severity: 'CRITICAL',
    message: 'An unexpected system error occurred. Technical diagnostics have been recorded.'
  }
});

function resolveCatalogueEntry(code, fallbackStatus = 200) {
  if (code && RESPONSE_CATALOGUE[code]) {
    return RESPONSE_CATALOGUE[code];
  }
  if (fallbackStatus === 401) return RESPONSE_CATALOGUE.AUTHENTICATION_REQUIRED;
  if (fallbackStatus === 403) return RESPONSE_CATALOGUE.UNAUTHORIZED_ACTION;
  if (fallbackStatus === 404) return RESPONSE_CATALOGUE.RECORD_NOT_FOUND;
  if (fallbackStatus === 409) return RESPONSE_CATALOGUE.DUPLICATE_SUBMISSION;
  if (fallbackStatus === 422) return RESPONSE_CATALOGUE.BUSINESS_RULE_VIOLATION;
  if (fallbackStatus === 503) return RESPONSE_CATALOGUE.SERVICE_UNAVAILABLE;
  if (fallbackStatus >= 500) return RESPONSE_CATALOGUE.INTERNAL_SERVER_ERROR;
  if (fallbackStatus >= 400) return RESPONSE_CATALOGUE.VALIDATION_ERROR;
  return RESPONSE_CATALOGUE.OPERATION_SUCCESS;
}

module.exports = {
  RESPONSE_CATALOGUE,
  resolveCatalogueEntry
};
