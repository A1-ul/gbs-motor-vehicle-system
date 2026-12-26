-- Rollback 038: Revert Universal Geolocation & Camera Attendance Security Engine
BEGIN;

DELETE FROM public.rcce_response_catalogue WHERE response_code IN (
  'GPS_ACCURACY_INSUFFICIENT',
  'STALE_LOCATION_READING',
  'SUSPICIOUS_LOCATION_DETECTED',
  'CAMERA_AUTHORIZATION_REQUIRED',
  'EXPIRED_AUTHORIZATION',
  'DUPLICATE_ATTENDANCE',
  'DUPLICATE_PHOTO_REUSE',
  'UNASSIGNED_ATTENDANCE_LOCATION'
);

DROP INDEX IF EXISTS idx_attendance_logs_photo_sha;

ALTER TABLE public.staff_attendance_logs
  DROP COLUMN IF EXISTS exception_request_id,
  DROP COLUMN IF EXISTS mock_risk_flags,
  DROP COLUMN IF EXISTS verification_method,
  DROP COLUMN IF EXISTS gps_accuracy_meters,
  DROP COLUMN IF EXISTS photo_sha256,
  DROP COLUMN IF EXISTS capture_session_id,
  DROP COLUMN IF EXISTS location_id;

ALTER TABLE public.staff_attendance_policies
  DROP COLUMN IF EXISTS allow_offline_exception_queue,
  DROP COLUMN IF EXISTS allow_manual_override,
  DROP COLUMN IF EXISTS detect_mock_locations,
  DROP COLUMN IF EXISTS require_clock_out_photo,
  DROP COLUMN IF EXISTS enforce_geofence,
  DROP COLUMN IF EXISTS max_location_age_seconds,
  DROP COLUMN IF EXISTS max_gps_accuracy_meters;

DROP TABLE IF EXISTS public.attendance_exception_requests CASCADE;
DROP TABLE IF EXISTS public.attendance_security_events CASCADE;
DROP TABLE IF EXISTS public.attendance_capture_sessions CASCADE;
DROP TABLE IF EXISTS public.attendance_location_assignments CASCADE;
DROP TABLE IF EXISTS public.attendance_locations CASCADE;

COMMIT;
