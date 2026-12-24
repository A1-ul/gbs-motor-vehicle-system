-- Rollback 034: Remove Universal Reliability Error Telemetry, Portfolio Registry & HTTP Status Codes
BEGIN;

DELETE FROM rcce_response_catalogue
WHERE response_code IN (
  'ACCEPTED_ASYNC', 'NO_CONTENT_SUCCESS', 'NOT_MODIFIED',
  'METHOD_NOT_ALLOWED', 'REQUEST_TIMEOUT', 'RATE_LIMIT_EXCEEDED',
  'NOT_IMPLEMENTED', 'BAD_GATEWAY'
);

DROP TABLE IF EXISTS gbs_portfolio_registry;
DROP TABLE IF EXISTS reliability_error_events;

COMMIT;
