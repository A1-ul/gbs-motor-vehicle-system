-- Migration 023: GBS Central Developer Ecosystem — Phase 14 Developer-to-Tenant Voice, Video & Multi-Tenant Conferencing Centre
-- Strictly additive (cde_* tables only) with DEFERRABLE INITIALLY IMMEDIATE FKs for clean V2 restore.
-- Recording is disabled by default unless explicitly authorized, disclosed, and legally permitted.

CREATE TABLE IF NOT EXISTS cde_conference_rooms (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  room_uid VARCHAR(64) NOT NULL UNIQUE,
  title VARCHAR(200) NOT NULL,
  call_mode VARCHAR(32) NOT NULL DEFAULT 'VIDEO_AND_VOICE' CHECK (call_mode IN (
    'VOICE_ONLY', 'VIDEO_AND_VOICE', 'MULTI_TENANT_CONFERENCE'
  )),
  status VARCHAR(24) NOT NULL DEFAULT 'SCHEDULED' CHECK (status IN (
    'SCHEDULED', 'ACTIVE', 'ENDED', 'CANCELLED'
  )),
  host_developer_id UUID NOT NULL REFERENCES cde_developer_identities(id) ON DELETE RESTRICT DEFERRABLE INITIALLY IMMEDIATE,
  scheduled_for TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  started_at TIMESTAMPTZ,
  ended_at TIMESTAMPTZ,
  sfu_topology VARCHAR(32) NOT NULL DEFAULT 'WEBRTC_SFU',
  waiting_room_enabled BOOLEAN NOT NULL DEFAULT TRUE,
  recording_enabled BOOLEAN NOT NULL DEFAULT FALSE,
  recording_authorized BOOLEAN NOT NULL DEFAULT FALSE,
  recording_disclosed BOOLEAN NOT NULL DEFAULT FALSE,
  recording_legally_permitted BOOLEAN NOT NULL DEFAULT FALSE,
  termination_reason TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CHECK (
    recording_enabled = FALSE
    OR (recording_authorized = TRUE AND recording_disclosed = TRUE AND recording_legally_permitted = TRUE)
  )
);

CREATE INDEX IF NOT EXISTS idx_cde_conf_rooms_status ON cde_conference_rooms(status, scheduled_for DESC);

CREATE TABLE IF NOT EXISTS cde_conference_participants (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  room_id UUID NOT NULL REFERENCES cde_conference_rooms(id) ON DELETE CASCADE DEFERRABLE INITIALLY IMMEDIATE,
  global_tenant_id UUID REFERENCES cde_global_tenants(id) ON DELETE SET NULL DEFERRABLE INITIALLY IMMEDIATE,
  registered_system_id UUID REFERENCES cde_registered_systems(id) ON DELETE SET NULL DEFERRABLE INITIALLY IMMEDIATE,
  participant_role VARCHAR(24) NOT NULL DEFAULT 'TENANT_INVITEE' CHECK (participant_role IN (
    'DEVELOPER_HOST', 'DEVELOPER_COHOST', 'TENANT_INVITEE'
  )),
  display_name VARCHAR(160) NOT NULL,
  email VARCHAR(180) NOT NULL,
  invite_code_hash VARCHAR(128) UNIQUE,
  admission_status VARCHAR(24) NOT NULL DEFAULT 'INVITED' CHECK (admission_status IN (
    'INVITED', 'WAITING_ROOM', 'ADMITTED', 'REMOVED', 'REVOKED'
  )),
  camera_enabled BOOLEAN NOT NULL DEFAULT FALSE,
  mic_enabled BOOLEAN NOT NULL DEFAULT FALSE,
  screen_share_enabled BOOLEAN NOT NULL DEFAULT FALSE,
  connection_quality_json JSONB NOT NULL DEFAULT '{}'::jsonb,
  admitted_by UUID REFERENCES cde_developer_identities(id) ON DELETE SET NULL DEFERRABLE INITIALLY IMMEDIATE,
  admitted_at TIMESTAMPTZ,
  removed_by UUID REFERENCES cde_developer_identities(id) ON DELETE SET NULL DEFERRABLE INITIALLY IMMEDIATE,
  removed_at TIMESTAMPTZ,
  removal_reason TEXT,
  last_joined_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_cde_conf_part_room ON cde_conference_participants(room_id, admission_status);

CREATE TABLE IF NOT EXISTS cde_conference_events (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  room_id UUID NOT NULL REFERENCES cde_conference_rooms(id) ON DELETE CASCADE DEFERRABLE INITIALLY IMMEDIATE,
  participant_id UUID REFERENCES cde_conference_participants(id) ON DELETE SET NULL DEFERRABLE INITIALLY IMMEDIATE,
  actor_developer_id UUID REFERENCES cde_developer_identities(id) ON DELETE SET NULL DEFERRABLE INITIALLY IMMEDIATE,
  event_type VARCHAR(48) NOT NULL,
  details_json JSONB NOT NULL DEFAULT '{}'::jsonb,
  occurred_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_cde_conf_events_room ON cde_conference_events(room_id, occurred_at DESC);
