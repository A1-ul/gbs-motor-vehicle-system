-- Migration 031: Geofenced Camera Attendance, Spoken Call Signaling & Live Translator Preferences
BEGIN;

CREATE TABLE IF NOT EXISTS staff_attendance_policies (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id UUID NOT NULL UNIQUE REFERENCES tenants(id) ON DELETE CASCADE,
  reporting_time VARCHAR(8) NOT NULL DEFAULT '08:00',
  closing_time VARCHAR(8) NOT NULL DEFAULT '17:00',
  grace_minutes INTEGER NOT NULL DEFAULT 15 CHECK (grace_minutes BETWEEN 0 AND 180),
  site_name VARCHAR(180),
  site_latitude DOUBLE PRECISION,
  site_longitude DOUBLE PRECISION,
  allowed_radius_meters INTEGER NOT NULL DEFAULT 150 CHECK (allowed_radius_meters BETWEEN 10 AND 50000),
  require_camera_photo BOOLEAN NOT NULL DEFAULT TRUE,
  updated_by_user_id UUID REFERENCES users(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS staff_attendance_logs (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id UUID NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  action_type VARCHAR(20) NOT NULL CHECK (action_type IN ('CLOCK_IN', 'CLOCK_OUT')),
  attendance_status VARCHAR(32) NOT NULL CHECK (attendance_status IN (
    'ON_TIME', 'LATE', 'EARLY_DEPARTURE', 'REGULAR_OUT', 'GEOFENCE_DENIED'
  )),
  captured_latitude DOUBLE PRECISION NOT NULL,
  captured_longitude DOUBLE PRECISION NOT NULL,
  distance_meters DOUBLE PRECISION NOT NULL,
  within_geofence BOOLEAN NOT NULL,
  photo_data_url TEXT,
  ip_address VARCHAR(120),
  device_fingerprint VARCHAR(255),
  recorded_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_attendance_logs_tenant ON staff_attendance_logs(tenant_id, recorded_at DESC);
CREATE INDEX IF NOT EXISTS idx_attendance_logs_user ON staff_attendance_logs(user_id, recorded_at DESC);

CREATE TABLE IF NOT EXISTS system_call_sessions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  call_uid VARCHAR(80) NOT NULL UNIQUE,
  tenant_id UUID REFERENCES tenants(id) ON DELETE CASCADE,
  caller_user_id UUID REFERENCES users(id) ON DELETE SET NULL,
  caller_name VARCHAR(180) NOT NULL,
  caller_role VARCHAR(64) NOT NULL,
  callee_user_id UUID REFERENCES users(id) ON DELETE SET NULL,
  callee_name VARCHAR(180),
  call_mode VARCHAR(20) NOT NULL DEFAULT 'VIDEO' CHECK (call_mode IN ('VIDEO', 'VOICE')),
  room_code VARCHAR(80) NOT NULL,
  call_status VARCHAR(32) NOT NULL DEFAULT 'RINGING' CHECK (call_status IN (
    'RINGING', 'ANSWERED', 'DECLINED', 'ENDED', 'MISSED'
  )),
  participants_json JSONB NOT NULL DEFAULT '[]'::jsonb,
  started_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  answered_at TIMESTAMPTZ,
  ended_at TIMESTAMPTZ
);

CREATE INDEX IF NOT EXISTS idx_call_sessions_tenant ON system_call_sessions(tenant_id, started_at DESC);
CREATE INDEX IF NOT EXISTS idx_call_sessions_status ON system_call_sessions(call_status, started_at DESC);

CREATE TABLE IF NOT EXISTS user_language_preferences (
  user_id UUID PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  preferred_language VARCHAR(16) NOT NULL DEFAULT 'en',
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

INSERT INTO rcce_response_catalogue (
  response_code, category, http_status, default_message, severity, is_active
)
VALUES
  (
    'GEOFENCE_CAMERA_BLOCKED',
    'AUTHORIZATION',
    403,
    'Camera access and clock-in are denied because you are outside the authorized organization location radius set by your administrator.',
    'WARNING',
    TRUE
  ),
  (
    'ATTENDANCE_CLOCKED_IN',
    'WORKFLOW',
    201,
    'Staff clock-in recorded with verified geofence location and picture proof.',
    'SUCCESS',
    TRUE
  ),
  (
    'ATTENDANCE_CLOCKED_OUT',
    'WORKFLOW',
    201,
    'Staff clock-out recorded with verified geofence location and timestamp.',
    'SUCCESS',
    TRUE
  )
ON CONFLICT (response_code) DO UPDATE SET
  category = EXCLUDED.category,
  http_status = EXCLUDED.http_status,
  default_message = EXCLUDED.default_message,
  severity = EXCLUDED.severity,
  is_active = EXCLUDED.is_active;

COMMIT;
