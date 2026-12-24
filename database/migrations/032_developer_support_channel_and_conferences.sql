-- Migration 032: Tenant-Admin <-> Developer Support Messaging/Calls & Organization Multi-Party Conferences
BEGIN;

CREATE TABLE IF NOT EXISTS developer_support_messages (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id UUID NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  sender_type VARCHAR(24) NOT NULL CHECK (sender_type IN ('TENANT_ADMIN', 'DEVELOPER')),
  sender_user_id UUID,
  sender_name VARCHAR(180) NOT NULL,
  channel VARCHAR(24) NOT NULL DEFAULT 'IN_SYSTEM' CHECK (channel IN ('IN_SYSTEM', 'WHATSAPP')),
  message_text TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_dev_support_msgs_tenant ON developer_support_messages(tenant_id, created_at DESC);

CREATE TABLE IF NOT EXISTS developer_support_calls (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  call_uid VARCHAR(80) NOT NULL UNIQUE,
  tenant_id UUID NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  tenant_name VARCHAR(200) NOT NULL,
  initiated_by VARCHAR(24) NOT NULL CHECK (initiated_by IN ('TENANT_ADMIN', 'DEVELOPER')),
  caller_name VARCHAR(180) NOT NULL,
  call_mode VARCHAR(20) NOT NULL DEFAULT 'VIDEO' CHECK (call_mode IN ('VIDEO', 'VOICE')),
  room_code VARCHAR(80) NOT NULL,
  call_status VARCHAR(32) NOT NULL DEFAULT 'RINGING' CHECK (call_status IN ('RINGING', 'ANSWERED', 'DECLINED', 'ENDED')),
  participants_json JSONB NOT NULL DEFAULT '[]'::jsonb,
  started_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  answered_at TIMESTAMPTZ,
  ended_at TIMESTAMPTZ
);

CREATE INDEX IF NOT EXISTS idx_dev_support_calls_tenant ON developer_support_calls(tenant_id, started_at DESC);

CREATE TABLE IF NOT EXISTS organization_conference_rooms (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  room_code VARCHAR(80) NOT NULL UNIQUE,
  tenant_id UUID NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  title VARCHAR(180) NOT NULL,
  call_mode VARCHAR(20) NOT NULL DEFAULT 'VIDEO' CHECK (call_mode IN ('VIDEO', 'VOICE')),
  host_user_id UUID REFERENCES users(id) ON DELETE SET NULL,
  host_name VARCHAR(180) NOT NULL,
  status VARCHAR(24) NOT NULL DEFAULT 'RINGING' CHECK (status IN ('RINGING', 'ACTIVE', 'ENDED')),
  participants_json JSONB NOT NULL DEFAULT '[]'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  ended_at TIMESTAMPTZ
);

CREATE INDEX IF NOT EXISTS idx_org_conf_rooms_tenant ON organization_conference_rooms(tenant_id, created_at DESC);

COMMIT;
