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
  PAYMENT_INITIATED: {
    code: 'PAYMENT_INITIATED',
    category: 'PAYMENT',
    httpStatus: 201,
    severity: 'INFO',
    message: 'Payment invoice initialized cleanly.'
  },
  PAYMENT_CREATED: {
    code: 'PAYMENT_CREATED',
    category: 'PAYMENT',
    httpStatus: 201,
    severity: 'INFO',
    message: 'Payment transaction created cleanly.'
  },
  PAYMENT_PENDING: {
    code: 'PAYMENT_PENDING',
    category: 'PAYMENT',
    httpStatus: 202,
    severity: 'INFO',
    message: 'Payment is pending gateway authorization.'
  },
  PAYMENT_REQUIRES_CUSTOMER_ACTION: {
    code: 'PAYMENT_REQUIRES_CUSTOMER_ACTION',
    category: 'PAYMENT',
    httpStatus: 202,
    severity: 'INFO',
    message: 'Customer authorization required via phone prompt, USSD, or checkout page.'
  },
  PAYMENT_PROCESSING: {
    code: 'PAYMENT_PROCESSING',
    category: 'PAYMENT',
    httpStatus: 202,
    severity: 'INFO',
    message: 'Payment is currently being processed by the provider.'
  },
  PAYMENT_UNDER_REVIEW: {
    code: 'PAYMENT_UNDER_REVIEW',
    category: 'PAYMENT',
    httpStatus: 202,
    severity: 'INFO',
    message: 'Payment submission recorded and under verification review.'
  },
  BANK_REFERENCE_SUBMITTED: {
    code: 'BANK_REFERENCE_SUBMITTED',
    category: 'PAYMENT',
    httpStatus: 202,
    severity: 'INFO',
    message: 'Bank payment reference submitted cleanly for finance verification.'
  },
  PAYMENT_SUCCESSFUL: {
    code: 'PAYMENT_SUCCESSFUL',
    category: 'PAYMENT',
    httpStatus: 200,
    severity: 'SUCCESS',
    message: 'Payment verified by provider and settled cleanly.'
  },
  PAYMENT_PARTIAL_RECORDED: {
    code: 'PAYMENT_PARTIAL_RECORDED',
    category: 'PAYMENT',
    httpStatus: 200,
    severity: 'SUCCESS',
    message: 'Partial payment verified and remaining balance updated.'
  },
  PAYMENT_DUPLICATE_IGNORED: {
    code: 'PAYMENT_DUPLICATE_IGNORED',
    category: 'PAYMENT',
    httpStatus: 200,
    severity: 'INFO',
    message: 'Duplicate payment notification ignored idempotently without double-crediting.'
  },
  PAYMENT_CANCELLED: {
    code: 'PAYMENT_CANCELLED',
    category: 'PAYMENT',
    httpStatus: 200,
    severity: 'WARNING',
    message: 'Payment transaction was cancelled cleanly.'
  },
  PAYMENT_REVERSED: {
    code: 'PAYMENT_REVERSED',
    category: 'PAYMENT',
    httpStatus: 200,
    severity: 'WARNING',
    message: 'Payment transaction was reversed cleanly.'
  },
  PAYMENT_REFUNDED: {
    code: 'PAYMENT_REFUNDED',
    category: 'PAYMENT',
    httpStatus: 200,
    severity: 'INFO',
    message: 'Payment transaction was refunded cleanly.'
  },
  PAYMENT_EXPIRED: {
    code: 'PAYMENT_EXPIRED',
    category: 'PAYMENT',
    httpStatus: 408,
    severity: 'WARNING',
    message: 'Payment authorization window expired before confirmation.'
  },
  PAYMENT_AMOUNT_MISMATCH: {
    code: 'PAYMENT_AMOUNT_MISMATCH',
    category: 'PAYMENT',
    httpStatus: 422,
    severity: 'ERROR',
    message: 'Payment amount does not match the authoritative database balance.'
  },
  INVALID_WEBHOOK_SIGNATURE: {
    code: 'INVALID_WEBHOOK_SIGNATURE',
    category: 'PAYMENT',
    httpStatus: 401,
    severity: 'CRITICAL',
    message: 'Payment webhook signature verification failed.'
  },
  GATEWAY_UNCONFIGURED: {
    code: 'GATEWAY_UNCONFIGURED',
    category: 'PAYMENT',
    httpStatus: 503,
    severity: 'WARNING',
    message: 'Payment gateway credentials are not yet configured in environment.'
  },
  PAYSTACK_INITIALIZE_FAILED: {
    code: 'PAYSTACK_INITIALIZE_FAILED',
    category: 'PAYMENT',
    httpStatus: 502,
    severity: 'ERROR',
    message: 'Upstream Paystack gateway failed to initialize transaction.'
  },
  PAYSTACK_PAYMENT_NOT_CONFIRMED: {
    code: 'PAYSTACK_PAYMENT_NOT_CONFIRMED',
    category: 'PAYMENT',
    httpStatus: 402,
    severity: 'WARNING',
    message: 'Paystack transaction has not been confirmed as paid.'
  },
  PAYMENT_FAILED: {
    code: 'PAYMENT_FAILED',
    category: 'PAYMENT',
    httpStatus: 402,
    severity: 'ERROR',
    message: 'Payment could not be completed. Please verify your payment details.'
  },
  INVALID_GHANA_MOMO_NUMBER: {
    code: 'INVALID_GHANA_MOMO_NUMBER',
    category: 'PAYMENT',
    httpStatus: 400,
    severity: 'WARNING',
    message: 'Please enter a valid 10-digit Ghanaian mobile money phone number matching the selected network.'
  },
  INVALID_PAYMENT_METHOD: {
    code: 'INVALID_PAYMENT_METHOD',
    category: 'PAYMENT',
    httpStatus: 400,
    severity: 'WARNING',
    message: 'Selected payment method is not enabled or supported by this provider.'
  },
  PAYMENT_SENSITIVE_FIELD_FORBIDDEN: {
    code: 'PAYMENT_SENSITIVE_FIELD_FORBIDDEN',
    category: 'AUTHORIZATION',
    httpStatus: 400,
    severity: 'CRITICAL',
    message: 'Never submit MoMo PINs, card numbers, CVVs, or OTP banking credentials inside GBS.'
  },
  PAYLOAD_TOO_LARGE: {
    code: 'PAYLOAD_TOO_LARGE',
    category: 'VALIDATION',
    httpStatus: 413,
    severity: 'WARNING',
    message: 'Request payload exceeds the maximum permitted limit.'
  },
  ACCOUNT_LOCKED: {
    code: 'ACCOUNT_LOCKED',
    category: 'AUTH',
    httpStatus: 423,
    severity: 'CRITICAL',
    message: 'Account or security resource is temporarily locked.'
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
    category: 'AUTHORIZATION',
    httpStatus: 403,
    severity: 'HIGH',
    message: 'You have reached the 10-entry trial limit in the Demo Sandbox. Sign in to a live workspace to continue.'
  },
  DEVELOPER_LOGIN_LOCKED_30M: {
    code: 'DEVELOPER_LOGIN_LOCKED_30M',
    category: 'AUTH',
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
  CAMERA_AUTHORIZATION_REQUIRED: {
    code: 'CAMERA_AUTHORIZATION_REQUIRED',
    category: 'AUTHORIZATION',
    httpStatus: 403,
    severity: 'WARNING',
    message: 'A verified backend camera capture authorization token is required before submitting official attendance.'
  },
  DUPLICATE_ATTENDANCE: {
    code: 'DUPLICATE_ATTENDANCE',
    category: 'WORKFLOW',
    httpStatus: 409,
    severity: 'WARNING',
    message: 'An attendance record already exists for this action.'
  },
  DUPLICATE_PHOTO_REUSE: {
    code: 'DUPLICATE_PHOTO_REUSE',
    category: 'AUTHORIZATION',
    httpStatus: 409,
    severity: 'CRITICAL',
    message: 'A fresh live camera photograph is required. Reusing a previously submitted photograph is not permitted.'
  },
  EXPIRED_AUTHORIZATION: {
    code: 'EXPIRED_AUTHORIZATION',
    category: 'AUTHORIZATION',
    httpStatus: 403,
    severity: 'WARNING',
    message: 'Your attendance camera authorization has expired. Please verify your location again.'
  },
  GPS_ACCURACY_INSUFFICIENT: {
    code: 'GPS_ACCURACY_INSUFFICIENT',
    category: 'VALIDATION',
    httpStatus: 422,
    severity: 'WARNING',
    message: 'Your current location cannot be verified accurately. Please move to an area with a clearer location signal and try again.'
  },
  STALE_LOCATION_READING: {
    code: 'STALE_LOCATION_READING',
    category: 'VALIDATION',
    httpStatus: 422,
    severity: 'WARNING',
    message: 'Your device location reading is too old. Please refresh your live GPS location and try again.'
  },
  SUSPICIOUS_LOCATION_DETECTED: {
    code: 'SUSPICIOUS_LOCATION_DETECTED',
    category: 'AUTHORIZATION',
    httpStatus: 403,
    severity: 'CRITICAL',
    message: 'Your location verification requires additional security review. Attendance capture is temporarily unavailable.'
  },
  UNASSIGNED_ATTENDANCE_LOCATION: {
    code: 'UNASSIGNED_ATTENDANCE_LOCATION',
    category: 'AUTHORIZATION',
    httpStatus: 403,
    severity: 'WARNING',
    message: 'You are outside your assigned organization attendance location. Camera attendance capture is unavailable.'
  },
  MIGRATION_BACKUP_REQUIRED: {
    code: 'MIGRATION_BACKUP_REQUIRED',
    category: 'WORKFLOW',
    httpStatus: 409,
    severity: 'WARNING',
    message: 'A verified pre-migration backup snapshot must be recorded before executing live cutover.'
  },
  MIGRATION_ORPHAN_REFERENCE_DETECTED: {
    code: 'MIGRATION_ORPHAN_REFERENCE_DETECTED',
    category: 'VALIDATION',
    httpStatus: 422,
    severity: 'WARNING',
    message: 'One or more migrated records reference parent entities that do not exist in this organization.'
  },
  MIGRATION_RECONCILIATION_REQUIRED: {
    code: 'MIGRATION_RECONCILIATION_REQUIRED',
    category: 'WORKFLOW',
    httpStatus: 409,
    severity: 'WARNING',
    message: 'Post-migration reconciliation must be run before official institutional sign-off.'
  },
  MIGRATION_ROLE_ESCALATION_BLOCKED: {
    code: 'MIGRATION_ROLE_ESCALATION_BLOCKED',
    category: 'AUTHORIZATION',
    httpStatus: 403,
    severity: 'CRITICAL',
    message: 'Legacy role mapping cannot assign the protected DEVELOPER role or escalate privileges.'
  },
  CCTV_FOOTAGE_IGNORED: {
    code: 'CCTV_FOOTAGE_IGNORED',
    category: 'WORKFLOW',
    httpStatus: 200,
    severity: 'INFO',
    message: 'CCTV temporary footage was discarded as instructed by operator without storing media bytes.'
  },
  CCTV_FOOTAGE_SAVED: {
    code: 'CCTV_FOOTAGE_SAVED',
    category: 'RECORD_CRUD',
    httpStatus: 201,
    severity: 'SUCCESS',
    message: 'CCTV footage clip saved to secure organization storage.'
  },
  STAFF_ID_CARD_ISSUED: {
    code: 'STAFF_ID_CARD_ISSUED',
    category: 'WORKFLOW',
    httpStatus: 201,
    severity: 'SUCCESS',
    message: 'Official staff digital ID card generated and verified.'
  },
  TENANT_BRANDING_UPDATED: {
    code: 'TENANT_BRANDING_UPDATED',
    category: 'WORKFLOW',
    httpStatus: 200,
    severity: 'SUCCESS',
    message: 'Organization name and custom logo updated across user dashboards and official PDF documents.'
  },
  LOGIN_BG_UPLOADED: {
    code: 'LOGIN_BG_UPLOADED',
    category: 'RECORD_CRUD',
    httpStatus: 201,
    severity: 'INFO',
    message: 'Profile photograph saved and synchronized as your personalised login background.'
  },
  LOGIN_BG_REMOVED: {
    code: 'LOGIN_BG_REMOVED',
    category: 'RECORD_CRUD',
    httpStatus: 200,
    severity: 'INFO',
    message: 'Profile photograph removed. Login background reverted to the standard GBS background.'
  },
  LOGIN_BG_INVALID_IMAGE: {
    code: 'LOGIN_BG_INVALID_IMAGE',
    category: 'VALIDATION',
    httpStatus: 400,
    severity: 'WARNING',
    message: 'Uploaded file is not a valid JPEG, PNG, or WebP photograph within the 5 MB limit.'
  },
  LOGIN_BG_POLICY_UPDATED: {
    code: 'LOGIN_BG_POLICY_UPDATED',
    category: 'WORKFLOW',
    httpStatus: 200,
    severity: 'INFO',
    message: 'Organization personalised login background policy updated successfully.'
  },
  ACCEPTED_ASYNC: {
    code: 'ACCEPTED_ASYNC',
    category: 'WORKFLOW',
    httpStatus: 202,
    severity: 'INFO',
    message: 'Request accepted and queued for asynchronous processing.'
  },
  NO_CONTENT_SUCCESS: {
    code: 'NO_CONTENT_SUCCESS',
    category: 'RECORD_CRUD',
    httpStatus: 204,
    severity: 'SUCCESS',
    message: 'Operation completed with no content body.'
  },
  NOT_MODIFIED: {
    code: 'NOT_MODIFIED',
    category: 'WORKFLOW',
    httpStatus: 304,
    severity: 'INFO',
    message: 'Resource has not changed since the last cached version.'
  },
  METHOD_NOT_ALLOWED: {
    code: 'METHOD_NOT_ALLOWED',
    category: 'VALIDATION',
    httpStatus: 405,
    severity: 'WARNING',
    message: 'HTTP method is not supported for this endpoint.'
  },
  REQUEST_TIMEOUT: {
    code: 'REQUEST_TIMEOUT',
    category: 'CONNECTIVITY',
    httpStatus: 408,
    severity: 'ERROR',
    message: 'Request timed out before completing cleanly.'
  },
  RATE_LIMIT_EXCEEDED: {
    code: 'RATE_LIMIT_EXCEEDED',
    category: 'AUTHORIZATION',
    httpStatus: 429,
    severity: 'WARNING',
    message: 'Too many requests submitted. Please wait and retry.'
  },
  NOT_IMPLEMENTED: {
    code: 'NOT_IMPLEMENTED',
    category: 'WORKFLOW',
    httpStatus: 501,
    severity: 'WARNING',
    message: 'Requested endpoint capability is not implemented.'
  },
  BAD_GATEWAY: {
    code: 'BAD_GATEWAY',
    category: 'CONNECTIVITY',
    httpStatus: 502,
    severity: 'ERROR',
    message: 'Upstream external gateway returned an invalid or failed response.'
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
  if (fallbackStatus === 201) return RESPONSE_CATALOGUE.REGISTRATION_SUCCESS;
  if (fallbackStatus === 202) return RESPONSE_CATALOGUE.ACCEPTED_ASYNC;
  if (fallbackStatus === 204) return RESPONSE_CATALOGUE.NO_CONTENT_SUCCESS;
  if (fallbackStatus === 304) return RESPONSE_CATALOGUE.NOT_MODIFIED;
  if (fallbackStatus === 401) return RESPONSE_CATALOGUE.AUTHENTICATION_REQUIRED;
  if (fallbackStatus === 402) return RESPONSE_CATALOGUE.PAYMENT_FAILED;
  if (fallbackStatus === 403) return RESPONSE_CATALOGUE.UNAUTHORIZED_ACTION;
  if (fallbackStatus === 404) return RESPONSE_CATALOGUE.RECORD_NOT_FOUND;
  if (fallbackStatus === 405) return RESPONSE_CATALOGUE.METHOD_NOT_ALLOWED;
  if (fallbackStatus === 408) return RESPONSE_CATALOGUE.REQUEST_TIMEOUT;
  if (fallbackStatus === 409) return RESPONSE_CATALOGUE.DUPLICATE_SUBMISSION;
  if (fallbackStatus === 413) return RESPONSE_CATALOGUE.PAYLOAD_TOO_LARGE;
  if (fallbackStatus === 422) return RESPONSE_CATALOGUE.BUSINESS_RULE_VIOLATION;
  if (fallbackStatus === 423) return RESPONSE_CATALOGUE.ACCOUNT_LOCKED;
  if (fallbackStatus === 429) return RESPONSE_CATALOGUE.RATE_LIMIT_EXCEEDED;
  if (fallbackStatus === 501) return RESPONSE_CATALOGUE.NOT_IMPLEMENTED;
  if (fallbackStatus === 502) return RESPONSE_CATALOGUE.BAD_GATEWAY;
  if (fallbackStatus === 503) return RESPONSE_CATALOGUE.SERVICE_UNAVAILABLE;
  if (fallbackStatus === 504) return RESPONSE_CATALOGUE.NETWORK_TIMEOUT;
  if (fallbackStatus >= 500) return RESPONSE_CATALOGUE.INTERNAL_SERVER_ERROR;
  if (fallbackStatus >= 400) return RESPONSE_CATALOGUE.VALIDATION_ERROR;
  return RESPONSE_CATALOGUE.OPERATION_SUCCESS;
}

module.exports = {
  RESPONSE_CATALOGUE,
  resolveCatalogueEntry
};
