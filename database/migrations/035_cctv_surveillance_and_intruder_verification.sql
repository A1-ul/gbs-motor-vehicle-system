-- Migration 035: Workshop & Mobile CCTV Surveillance Feeds, Footage Save/Ignore Policy & Intruder Alert Verification
BEGIN;

CREATE TABLE IF NOT EXISTS cctv_camera_feeds (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  feed_uid VARCHAR(64) NOT NULL UNIQUE DEFAULT ('CAM-' || UPPER(SUBSTRING(REPLACE(gen_random_uuid()::text, '-', ''), 1, 10))),
  tenant_id UUID NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  registered_by UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  machine_id UUID REFERENCES registered_machines(id) ON DELETE SET NULL,
  camera_label VARCHAR(160) NOT NULL,
  device_type VARCHAR(40) NOT NULL CHECK (device_type IN ('DESKTOP_WEBCAM', 'MOBILE_FRONT', 'MOBILE_REAR', 'WORKSHOP_BAY_CAM', 'IP_BRIDGE')),
  location_zone VARCHAR(160) NOT NULL DEFAULT 'Main Workshop Bay',
  facing_mode VARCHAR(32) NOT NULL DEFAULT 'environment',
  device_id_hash VARCHAR(128),
  stream_status VARCHAR(24) NOT NULL DEFAULT 'ONLINE' CHECK (stream_status IN ('ONLINE', 'RECORDING', 'STANDBY', 'OFFLINE')),
  latest_snapshot_data_url TEXT,
  last_heartbeat_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_cctv_feeds_tenant ON cctv_camera_feeds(tenant_id, updated_at DESC);
CREATE INDEX IF NOT EXISTS idx_cctv_feeds_device ON cctv_camera_feeds(tenant_id, device_id_hash);

CREATE TABLE IF NOT EXISTS cctv_footage_clips (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  clip_uid VARCHAR(64) NOT NULL UNIQUE DEFAULT ('CLIP-' || UPPER(SUBSTRING(REPLACE(gen_random_uuid()::text, '-', ''), 1, 10))),
  tenant_id UUID NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  camera_feed_id UUID REFERENCES cctv_camera_feeds(id) ON DELETE SET NULL,
  recorded_by UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  capture_mode VARCHAR(24) NOT NULL CHECK (capture_mode IN ('VIDEO_CLIP', 'SNAPSHOT')),
  save_decision VARCHAR(32) NOT NULL CHECK (save_decision IN ('SAVED', 'IGNORED_BY_OPERATOR')),
  mime_type VARCHAR(120),
  duration_seconds NUMERIC(8,2) NOT NULL DEFAULT 0,
  file_size_bytes INTEGER NOT NULL DEFAULT 0,
  media_data_url TEXT,
  thumbnail_data_url TEXT,
  bay_location VARCHAR(160),
  gps_latitude DOUBLE PRECISION,
  gps_longitude DOUBLE PRECISION,
  notes TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_cctv_clips_tenant_created ON cctv_footage_clips(tenant_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_cctv_clips_feed ON cctv_footage_clips(camera_feed_id, created_at DESC);

INSERT INTO rcce_response_catalogue (
  response_code, category, http_status, default_message, severity, is_active
)
VALUES
  (
    'CCTV_FOOTAGE_SAVED',
    'RECORD_CRUD',
    201,
    'CCTV footage clip saved to secure organization storage.',
    'SUCCESS',
    TRUE
  ),
  (
    'CCTV_FOOTAGE_IGNORED',
    'WORKFLOW',
    200,
    'CCTV temporary footage was discarded as instructed by operator without storing media bytes.',
    'INFO',
    TRUE
  )
ON CONFLICT (response_code) DO UPDATE SET
  category = EXCLUDED.category,
  http_status = EXCLUDED.http_status,
  default_message = EXCLUDED.default_message,
  severity = EXCLUDED.severity,
  is_active = EXCLUDED.is_active;

COMMIT;
