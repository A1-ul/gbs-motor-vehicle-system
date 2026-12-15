-- =============================================================================
-- Migration 007: Spare Parts, Firmware, Tamper-Evident Reports, Maintenance & Live Video Consultation
-- =============================================================================

-- 1. Spare Parts Intelligence & Compatibility Verification
CREATE TABLE spare_parts_catalog (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  part_number VARCHAR(100) NOT NULL UNIQUE,
  part_name VARCHAR(180) NOT NULL,
  manufacturer_name VARCHAR(140) NOT NULL,
  classification VARCHAR(32) NOT NULL CHECK (classification IN ('OEM', 'APPROVED_REPLACEMENT', 'AFTERMARKET')),
  specifications JSONB NOT NULL DEFAULT '{}'::jsonb,
  estimated_unit_cost_usd NUMERIC(12, 2) CHECK (estimated_unit_cost_usd IS NULL OR estimated_unit_cost_usd >= 0),
  pricing_verified BOOLEAN NOT NULL DEFAULT FALSE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE part_compatibility_matrix (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  spare_part_id UUID NOT NULL REFERENCES spare_parts_catalog(id) ON DELETE RESTRICT,
  component_id UUID NOT NULL REFERENCES components(id) ON DELETE RESTRICT,
  generation_id UUID NOT NULL REFERENCES machine_generations(id) ON DELETE RESTRICT,
  is_compatible BOOLEAN NOT NULL DEFAULT TRUE,
  compatibility_notes TEXT,
  UNIQUE (spare_part_id, component_id, generation_id)
);

CREATE TABLE replacement_decisions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id UUID NOT NULL REFERENCES tenants(id) ON DELETE RESTRICT,
  fault_id UUID NOT NULL REFERENCES detected_faults(id) ON DELETE RESTRICT,
  component_id UUID REFERENCES components(id) ON DELETE SET NULL,
  recommended_action VARCHAR(32) NOT NULL CHECK (recommended_action IN (
    'CLEANING', 'CALIBRATION', 'ADJUSTMENT', 'SERVICING', 'COMPONENT_REPAIR', 'SMALLEST_COMPONENT_REPLACEMENT', 'ASSEMBLY_REPLACEMENT_CONFIRMED', 'NOT_YET_CONFIRMED'
  )),
  recommended_spare_part_id UUID REFERENCES spare_parts_catalog(id) ON DELETE SET NULL,
  estimated_parts_cost_usd NUMERIC(12, 2),
  estimated_labor_hours NUMERIC(6, 2),
  justification TEXT NOT NULL,
  decided_by_user_id UUID REFERENCES users(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 2. Firmware & Software Diagnostic Engine
CREATE TABLE firmware_versions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id UUID NOT NULL REFERENCES tenants(id) ON DELETE RESTRICT,
  machine_id UUID NOT NULL REFERENCES registered_machines(id) ON DELETE RESTRICT,
  ecu_module_name VARCHAR(120) NOT NULL,
  installed_version VARCHAR(60) NOT NULL,
  latest_oem_version VARCHAR(60),
  update_available BOOLEAN NOT NULL DEFAULT FALSE,
  config_integrity_status VARCHAR(24) NOT NULL DEFAULT 'VALID' CHECK (config_integrity_status IN ('VALID', 'MISCONFIGURED', 'CORRUPTED', 'UNVERIFIED')),
  checked_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE firmware_update_logs (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id UUID NOT NULL REFERENCES tenants(id) ON DELETE RESTRICT,
  machine_id UUID NOT NULL REFERENCES registered_machines(id) ON DELETE RESTRICT,
  ecu_module_name VARCHAR(120) NOT NULL,
  target_version VARCHAR(60) NOT NULL,
  requested_by_user_id UUID NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
  precheck_battery_voltage_v NUMERIC(6, 2),
  compatibility_verified BOOLEAN NOT NULL DEFAULT FALSE,
  status VARCHAR(24) NOT NULL CHECK (status IN ('BLOCKED_UNSAFE', 'APPROVED_READY', 'APPLIED_VERIFIED', 'FAILED_ROLLED_BACK')),
  reason TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 3. Official GBS Engineering Diagnostic & Final Verification Reports
CREATE TABLE engineering_reports (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id UUID NOT NULL REFERENCES tenants(id) ON DELETE RESTRICT,
  machine_id UUID NOT NULL REFERENCES registered_machines(id) ON DELETE RESTRICT,
  scan_id UUID REFERENCES diagnostic_scans(id) ON DELETE SET NULL,
  case_id UUID REFERENCES fault_response_cases(id) ON DELETE SET NULL,
  verification_id UUID REFERENCES repair_verifications(id) ON DELETE SET NULL,
  report_number VARCHAR(48) NOT NULL UNIQUE,
  report_type VARCHAR(32) NOT NULL CHECK (report_type IN ('DIAGNOSTIC_REPORT', 'FINAL_REPAIR_VERIFICATION_REPORT', 'HEAVY_DUTY_INSPECTION_REPORT')),
  generated_by_user_id UUID NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
  payload JSONB NOT NULL,
  content_sha256 VARCHAR(64) NOT NULL,
  file_path TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX idx_eng_reports_tenant_machine ON engineering_reports(tenant_id, machine_id, created_at DESC);

-- 4. Preventive Maintenance & Service History
CREATE TABLE maintenance_schedules (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id UUID NOT NULL REFERENCES tenants(id) ON DELETE RESTRICT,
  machine_id UUID NOT NULL REFERENCES registered_machines(id) ON DELETE RESTRICT,
  title VARCHAR(180) NOT NULL,
  maintenance_type VARCHAR(32) NOT NULL CHECK (maintenance_type IN ('PREVENTIVE', 'PREDICTIVE', 'CORRECTIVE', 'SAFETY_INSPECTION')),
  priority VARCHAR(16) NOT NULL CHECK (priority IN ('CRITICAL', 'HIGH', 'MEDIUM', 'LOW')),
  assigned_to_user_id UUID REFERENCES users(id) ON DELETE SET NULL,
  due_date TIMESTAMPTZ NOT NULL,
  status VARCHAR(24) NOT NULL DEFAULT 'SCHEDULED' CHECK (status IN ('SCHEDULED', 'IN_PROGRESS', 'COMPLETED', 'OVERDUE', 'CANCELLED')),
  notes TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE service_history (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id UUID NOT NULL REFERENCES tenants(id) ON DELETE RESTRICT,
  machine_id UUID NOT NULL REFERENCES registered_machines(id) ON DELETE RESTRICT,
  technician_user_id UUID REFERENCES users(id) ON DELETE SET NULL,
  case_id UUID REFERENCES fault_response_cases(id) ON DELETE SET NULL,
  service_summary TEXT NOT NULL,
  parts_replaced JSONB NOT NULL DEFAULT '[]'::jsonb,
  total_cost_usd NUMERIC(12, 2),
  verified_resolved BOOLEAN NOT NULL DEFAULT FALSE,
  performed_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 5. Live Engineering Video & Voice Mesh Consultation
CREATE TABLE consultations (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id UUID NOT NULL REFERENCES tenants(id) ON DELETE RESTRICT,
  machine_id UUID NOT NULL REFERENCES registered_machines(id) ON DELETE RESTRICT,
  case_id UUID REFERENCES fault_response_cases(id) ON DELETE SET NULL,
  room_code VARCHAR(48) NOT NULL UNIQUE,
  consultation_mode VARCHAR(24) NOT NULL DEFAULT 'VIDEO_VOICE_MESH' CHECK (consultation_mode IN ('VIDEO_VOICE_MESH', 'VOICE_ONLY')),
  requested_by_user_id UUID NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
  host_engineer_id UUID REFERENCES users(id) ON DELETE SET NULL,
  status VARCHAR(24) NOT NULL DEFAULT 'REQUESTED' CHECK (status IN ('REQUESTED', 'ACTIVE', 'COMPLETED', 'CANCELLED')),
  shared_diagnostic_snapshot JSONB NOT NULL DEFAULT '{}'::jsonb,
  guidance_notes TEXT,
  started_at TIMESTAMPTZ,
  ended_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE consultation_participants (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  consultation_id UUID NOT NULL REFERENCES consultations(id) ON DELETE CASCADE,
  user_id UUID NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
  role_in_call VARCHAR(32) NOT NULL CHECK (role_in_call IN ('REQUESTER', 'HOST_ENGINEER', 'INVITED_TECHNICIAN', 'OBSERVER')),
  invited_by_user_id UUID REFERENCES users(id) ON DELETE SET NULL,
  joined_at TIMESTAMPTZ,
  left_at TIMESTAMPTZ,
  UNIQUE (consultation_id, user_id)
);

CREATE TABLE consultation_artifacts (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  consultation_id UUID NOT NULL REFERENCES consultations(id) ON DELETE CASCADE,
  uploaded_by_user_id UUID NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
  artifact_type VARCHAR(32) NOT NULL CHECK (artifact_type IN ('HD_CAMERA_IMAGE', 'DIAGNOSTIC_SNAPSHOT', 'AUDIO_RECORDING_META', 'GUIDANCE_NOTE')),
  file_url TEXT,
  caption TEXT,
  metadata JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
