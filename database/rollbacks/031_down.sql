-- Rollback 031: Remove Attendance Policies/Logs, Call Signaling Sessions, Language Preferences & RCCE Codes
BEGIN;

DELETE FROM rcce_response_catalogue
WHERE response_code IN ('GEOFENCE_CAMERA_BLOCKED', 'ATTENDANCE_CLOCKED_IN', 'ATTENDANCE_CLOCKED_OUT');

DROP TABLE IF EXISTS user_language_preferences;
DROP TABLE IF EXISTS system_call_sessions;
DROP TABLE IF EXISTS staff_attendance_logs;
DROP TABLE IF EXISTS staff_attendance_policies;

COMMIT;
