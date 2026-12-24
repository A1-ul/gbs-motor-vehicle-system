-- Rollback 030: Remove Demo 10-Entry Limit, Live Presence columns, Developer Lockout & Intrusion Attempts tables
BEGIN;

DELETE FROM rcce_response_catalogue
WHERE response_code IN ('DEMO_TRIAL_LIMIT_REACHED', 'DEVELOPER_LOGIN_LOCKED_30M');

DROP TABLE IF EXISTS developer_intrusion_attempts;
DROP TABLE IF EXISTS developer_login_lockouts;

ALTER TABLE developer_accounts
  DROP COLUMN IF EXISTS last_seen_at;

ALTER TABLE users
  DROP COLUMN IF EXISTS online_status,
  DROP COLUMN IF EXISTS last_seen_at;

ALTER TABLE tenants
  DROP COLUMN IF EXISTS demo_trial_entries_limit,
  DROP COLUMN IF EXISTS demo_trial_entries_used;

COMMIT;
