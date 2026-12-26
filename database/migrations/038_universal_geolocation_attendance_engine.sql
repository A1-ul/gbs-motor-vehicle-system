-- =============================================================================
-- Migration 038: GBS Universal Geolocation & Camera Attendance Security Engine
-- Additive, non-destructive upgrade to Migration 031 (preserves all history).
-- Adds multi-branch attendance locations, per-staff location assignments,
-- short-lived single-use camera capture authorization tokens, security event
-- telemetry, anti-spoofing/duplicate-photo guards, and controlled exceptions.
-- =============================================================================
BEGIN;

-- 1. Multi-branch / multi-campus authorized attendance locations
CREATE TABLE IF NOT EXISTS public.attendance_locations (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id UUID NOT NULL REFERENCES public.tenants(id) ON DELETE CASCADE,
  location_code VARCHAR(64) NOT NULL,
  location_name VARCHAR(180) NOT NULL,
  branch_name VARCHAR(140) NOT NULL DEFAULT 'Main Branch',
  latitude DOUBLE PRECISION NOT NULL CHECK (latitude BETWEEN -90 AND 90),
  longitude DOUBLE PRECISION NOT NULL CHECK (longitude BETWEEN -180 AND 180),
  allowed_radius_meters INTEGER NOT NULL DEFAULT 150 CHECK (allowed_radius_meters BETWEEN 10 AND 50000),
  max_gps_accuracy_meters INTEGER NOT NULL DEFAULT 100 CHECK (max_gps_accuracy_meters BETWEEN 5 AND 5000),
  max_location_age_seconds INTEGER NOT NULL DEFAULT 90 CHECK (max_location_age_seconds BETWEEN 10 AND 600),
  status VARCHAR(24) NOT NULL DEFAULT 'ACTIVE' CHECK (status IN ('ACTIVE', 'INACTIVE', 'SUSPENDED')),
  is_primary BOOLEAN NOT NULL DEFAULT FALSE,
  effective_from TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  location_history JSONB NOT NULL DEFAULT '[]'::jsonb,
  created_by_user_id UUID REFERENCES public.users(id) ON DELETE SET NULL,
  updated_by_user_id UUID REFERENCES public.users(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (tenant_id, location_code)
);

CREATE INDEX IF NOT EXISTS idx_attendance_locations_tenant ON public.attendance_locations(tenant_id, status);

-- 2. Per-staff authorized attendance location / branch assignments
CREATE TABLE IF NOT EXISTS public.attendance_location_assignments (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id UUID NOT NULL REFERENCES public.tenants(id) ON DELETE CASCADE,
  user_id UUID NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  location_id UUID NOT NULL REFERENCES public.attendance_locations(id) ON DELETE CASCADE,
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  assigned_by_user_id UUID REFERENCES public.users(id) ON DELETE SET NULL,
  assigned_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (tenant_id, user_id, location_id)
);

CREATE INDEX IF NOT EXISTS idx_attendance_assignments_user ON public.attendance_location_assignments(tenant_id, user_id, is_active);

-- 3. Short-lived, single-use backend Camera Capture Authorization Tokens (never stored plaintext)
CREATE TABLE IF NOT EXISTS public.attendance_capture_sessions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id UUID NOT NULL REFERENCES public.tenants(id) ON DELETE CASCADE,
  user_id UUID NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  location_id UUID REFERENCES public.attendance_locations(id) ON DELETE SET NULL,
  action_type VARCHAR(20) NOT NULL CHECK (action_type IN ('CLOCK_IN', 'CLOCK_OUT')),
  token_hash VARCHAR(128) NOT NULL UNIQUE,
  verified_latitude DOUBLE PRECISION NOT NULL,
  verified_longitude DOUBLE PRECISION NOT NULL,
  gps_accuracy_meters DOUBLE PRECISION,
  distance_meters DOUBLE PRECISION NOT NULL,
  device_fingerprint VARCHAR(255),
  ip_address VARCHAR(120),
  status VARCHAR(24) NOT NULL DEFAULT 'ISSUED' CHECK (status IN ('ISSUED', 'CONSUMED', 'EXPIRED', 'REVOKED')),
  issued_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  expires_at TIMESTAMPTZ NOT NULL,
  consumed_at TIMESTAMPTZ
);

CREATE INDEX IF NOT EXISTS idx_attendance_capture_sessions_user ON public.attendance_capture_sessions(tenant_id, user_id, issued_at DESC);

-- 4. Dedicated Attendance Security & Anti-Spoofing Events Log
CREATE TABLE IF NOT EXISTS public.attendance_security_events (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id UUID NOT NULL REFERENCES public.tenants(id) ON DELETE CASCADE,
  user_id UUID REFERENCES public.users(id) ON DELETE SET NULL,
  location_id UUID REFERENCES public.attendance_locations(id) ON DELETE SET NULL,
  event_type VARCHAR(48) NOT NULL CHECK (event_type IN (
    'OUTSIDE_GEOFENCE',
    'POOR_GPS_ACCURACY',
    'STALE_LOCATION',
    'SUSPICIOUS_MOCK_LOCATION',
    'UNASSIGNED_BRANCH_ATTEMPT',
    'MISSING_CAMERA_AUTH_TOKEN',
    'EXPIRED_CAMERA_AUTH_TOKEN',
    'REUSED_CAMERA_AUTH_TOKEN',
    'TOKEN_USER_OR_ACTION_MISMATCH',
    'DUPLICATE_PHOTO_REUSE',
    'DUPLICATE_ATTENDANCE_ATTEMPT',
    'SUBMISSION_LOCATION_DRIFT',
    'EXCEPTION_REQUESTED',
    'ADMIN_OVERRIDE_APPROVED',
    'ADMIN_OVERRIDE_REJECTED'
  )),
  severity VARCHAR(16) NOT NULL DEFAULT 'WARNING' CHECK (severity IN ('INFO', 'WARNING', 'HIGH', 'CRITICAL')),
  action_type VARCHAR(20),
  reported_latitude DOUBLE PRECISION,
  reported_longitude DOUBLE PRECISION,
  gps_accuracy_meters DOUBLE PRECISION,
  distance_meters DOUBLE PRECISION,
  details JSONB NOT NULL DEFAULT '{}'::jsonb,
  ip_address VARCHAR(120),
  device_fingerprint VARCHAR(255),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_attendance_security_events_tenant ON public.attendance_security_events(tenant_id, created_at DESC);

-- 5. Controlled Auditable Exception Management & Administrative Override
CREATE TABLE IF NOT EXISTS public.attendance_exception_requests (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id UUID NOT NULL REFERENCES public.tenants(id) ON DELETE CASCADE,
  user_id UUID NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  location_id UUID REFERENCES public.attendance_locations(id) ON DELETE SET NULL,
  action_type VARCHAR(20) NOT NULL CHECK (action_type IN ('CLOCK_IN', 'CLOCK_OUT')),
  exception_category VARCHAR(40) NOT NULL CHECK (exception_category IN (
    'GPS_SIGNAL_FAILURE',
    'DEVICE_MALFUNCTION',
    'CAMERA_MALFUNCTION',
    'INTERNET_INTERRUPTION',
    'EMERGENCY_OFFSITE_DUTY',
    'AUTHORIZED_OFFSITE',
    'APPROVED_REMOTE_WORK'
  )),
  reason TEXT NOT NULL,
  requested_for_date DATE NOT NULL DEFAULT CURRENT_DATE,
  supporting_notes TEXT,
  offline_captured_at TIMESTAMPTZ,
  reported_latitude DOUBLE PRECISION,
  reported_longitude DOUBLE PRECISION,
  status VARCHAR(24) NOT NULL DEFAULT 'PENDING_REVIEW' CHECK (status IN ('PENDING_REVIEW', 'APPROVED', 'REJECTED')),
  reviewed_by_user_id UUID REFERENCES public.users(id) ON DELETE SET NULL,
  review_notes TEXT,
  reviewed_at TIMESTAMPTZ,
  attendance_log_id UUID REFERENCES public.staff_attendance_logs(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_attendance_exceptions_tenant ON public.attendance_exception_requests(tenant_id, status, created_at DESC);

-- 6. Additive security columns on existing staff_attendance_policies
ALTER TABLE public.staff_attendance_policies
  ADD COLUMN IF NOT EXISTS max_gps_accuracy_meters INTEGER NOT NULL DEFAULT 100,
  ADD COLUMN IF NOT EXISTS max_location_age_seconds INTEGER NOT NULL DEFAULT 90,
  ADD COLUMN IF NOT EXISTS enforce_geofence BOOLEAN NOT NULL DEFAULT TRUE,
  ADD COLUMN IF NOT EXISTS require_clock_out_photo BOOLEAN NOT NULL DEFAULT TRUE,
  ADD COLUMN IF NOT EXISTS detect_mock_locations BOOLEAN NOT NULL DEFAULT TRUE,
  ADD COLUMN IF NOT EXISTS allow_manual_override BOOLEAN NOT NULL DEFAULT TRUE,
  ADD COLUMN IF NOT EXISTS allow_offline_exception_queue BOOLEAN NOT NULL DEFAULT TRUE;

-- 7. Additive provenance & cryptographic evidence columns on staff_attendance_logs
ALTER TABLE public.staff_attendance_logs
  ADD COLUMN IF NOT EXISTS location_id UUID REFERENCES public.attendance_locations(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS capture_session_id UUID REFERENCES public.attendance_capture_sessions(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS photo_sha256 VARCHAR(128),
  ADD COLUMN IF NOT EXISTS gps_accuracy_meters DOUBLE PRECISION,
  ADD COLUMN IF NOT EXISTS verification_method VARCHAR(32) NOT NULL DEFAULT 'LIVE_GEOFENCE_CAMERA',
  ADD COLUMN IF NOT EXISTS mock_risk_flags JSONB NOT NULL DEFAULT '[]'::jsonb,
  ADD COLUMN IF NOT EXISTS exception_request_id UUID REFERENCES public.attendance_exception_requests(id) ON DELETE SET NULL;

ALTER TABLE public.staff_attendance_logs
  ALTER COLUMN captured_latitude DROP NOT NULL,
  ALTER COLUMN captured_longitude DROP NOT NULL,
  ALTER COLUMN distance_meters DROP NOT NULL;

ALTER TABLE public.staff_attendance_logs
  DROP CONSTRAINT IF EXISTS staff_attendance_logs_attendance_status_check;

ALTER TABLE public.staff_attendance_logs
  ADD CONSTRAINT staff_attendance_logs_attendance_status_check CHECK (attendance_status IN (
    'ON_TIME', 'LATE', 'EARLY_DEPARTURE', 'REGULAR_OUT', 'GEOFENCE_DENIED', 'EXCEPTION_APPROVED'
  ));

CREATE INDEX IF NOT EXISTS idx_attendance_logs_photo_sha ON public.staff_attendance_logs(tenant_id, photo_sha256) WHERE photo_sha256 IS NOT NULL;

-- 8. Register standardized Command 3 RCCE response codes
INSERT INTO public.rcce_response_catalogue (
  response_code, category, http_status, default_message, severity, is_active
)
VALUES
  ('GPS_ACCURACY_INSUFFICIENT', 'VALIDATION', 422, 'Your current location cannot be verified accurately. Please move to an area with a clearer location signal and try again.', 'WARNING', TRUE),
  ('STALE_LOCATION_READING', 'VALIDATION', 422, 'Your device location reading is too old. Please refresh your live GPS location and try again.', 'WARNING', TRUE),
  ('SUSPICIOUS_LOCATION_DETECTED', 'AUTHORIZATION', 403, 'Your location verification requires additional security review. Attendance capture is temporarily unavailable.', 'CRITICAL', TRUE),
  ('CAMERA_AUTHORIZATION_REQUIRED', 'AUTHORIZATION', 403, 'A verified backend camera capture authorization token is required before submitting official attendance.', 'WARNING', TRUE),
  ('EXPIRED_AUTHORIZATION', 'AUTHORIZATION', 403, 'Your attendance camera authorization has expired. Please verify your location again.', 'WARNING', TRUE),
  ('DUPLICATE_ATTENDANCE', 'WORKFLOW', 409, 'An attendance record already exists for this action.', 'WARNING', TRUE),
  ('DUPLICATE_PHOTO_REUSE', 'AUTHORIZATION', 409, 'A fresh live camera photograph is required. Reusing a previously submitted photograph is not permitted.', 'CRITICAL', TRUE),
  ('UNASSIGNED_ATTENDANCE_LOCATION', 'AUTHORIZATION', 403, 'You are outside your assigned organization attendance location. Camera attendance capture is unavailable.', 'WARNING', TRUE)
ON CONFLICT (response_code) DO UPDATE SET
  category = EXCLUDED.category,
  http_status = EXCLUDED.http_status,
  default_message = EXCLUDED.default_message,
  severity = EXCLUDED.severity,
  is_active = EXCLUDED.is_active;

COMMIT;
