-- =============================================================================
-- Migration 006: AI Fault Response, User Protection, Step-by-Step Repair & Verification
-- =============================================================================

-- 1. AI Fault Response & Guided Resolution Cases (9-Step Issue Attendance Procedure)
CREATE TABLE fault_response_cases (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id UUID NOT NULL REFERENCES tenants(id) ON DELETE RESTRICT,
  machine_id UUID NOT NULL REFERENCES registered_machines(id) ON DELETE RESTRICT,
  fault_id UUID NOT NULL REFERENCES detected_faults(id) ON DELETE RESTRICT,
  assigned_technician_id UUID REFERENCES users(id) ON DELETE SET NULL,
  severity VARCHAR(16) NOT NULL CHECK (severity IN ('CRITICAL', 'HIGH', 'MEDIUM', 'LOW')),
  attendance_stage SMALLINT NOT NULL DEFAULT 1 CHECK (attendance_stage BETWEEN 1 AND 9),
  can_continue_safely BOOLEAN NOT NULL DEFAULT FALSE,
  immediate_safety_instruction TEXT NOT NULL,
  consequence_if_ignored TEXT NOT NULL,
  prohibited_actions JSONB NOT NULL DEFAULT '[]'::jsonb,
  recommended_solution_type VARCHAR(32) NOT NULL CHECK (recommended_solution_type IN (
    'INSPECT', 'CLEAN', 'ADJUST', 'CALIBRATE', 'SERVICE', 'REPAIR', 'REPLACE_COMPONENT', 'ESCALATE_TO_SPECIALIST'
  )),
  case_status VARCHAR(24) NOT NULL DEFAULT 'OPEN' CHECK (case_status IN (
    'OPEN', 'IN_PROGRESS', 'AWAITING_VERIFICATION', 'RESOLVED_VERIFIED', 'REOPENED', 'ESCALATED'
  )),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX idx_fault_cases_tenant_status ON fault_response_cases(tenant_id, case_status, severity);

-- 2. User Protection & Wrong-Action Prevention Alerts
CREATE TABLE wrong_action_alerts (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id UUID NOT NULL REFERENCES tenants(id) ON DELETE RESTRICT,
  case_id UUID REFERENCES fault_response_cases(id) ON DELETE SET NULL,
  machine_id UUID NOT NULL REFERENCES registered_machines(id) ON DELETE RESTRICT,
  user_id UUID NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
  attempted_action VARCHAR(64) NOT NULL CHECK (attempted_action IN (
    'OPERATE_WITH_CRITICAL_FAULT',
    'EXCEED_COMPETENCE_REPAIR',
    'INCOMPATIBLE_SPARE_PART',
    'UNSUPPORTED_DISMANTLING',
    'PREMATURE_REPLACEMENT',
    'CLEAR_DTC_TO_HIDE_FAULT',
    'UNSAFE_ELECTRICAL_DISCONNECT',
    'UNSAFE_FIRMWARE_UPDATE',
    'ROLE_SWITCH_SAFETY_BYPASS',
    'BYPASS_SAFETY_INTERLOCK'
  )),
  blocked BOOLEAN NOT NULL DEFAULT TRUE,
  warning_message TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 3. Emergency & Specialist Escalations
CREATE TABLE escalations (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id UUID NOT NULL REFERENCES tenants(id) ON DELETE RESTRICT,
  case_id UUID NOT NULL REFERENCES fault_response_cases(id) ON DELETE RESTRICT,
  escalated_by_user_id UUID NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
  escalated_to_role VARCHAR(40) NOT NULL,
  urgency VARCHAR(16) NOT NULL CHECK (urgency IN ('EMERGENCY', 'URGENT', 'STANDARD')),
  reason TEXT NOT NULL,
  status VARCHAR(24) NOT NULL DEFAULT 'OPEN' CHECK (status IN ('OPEN', 'ACKNOWLEDGED', 'IN_ASSISTANCE', 'CLOSED')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 4. AI Step-by-Step Repair, Disassembly & Reassembly Workflows
CREATE TABLE repair_workflows (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id UUID NOT NULL REFERENCES tenants(id) ON DELETE RESTRICT,
  case_id UUID NOT NULL REFERENCES fault_response_cases(id) ON DELETE RESTRICT,
  machine_id UUID NOT NULL REFERENCES registered_machines(id) ON DELETE RESTRICT,
  repair_method VARCHAR(32) NOT NULL CHECK (repair_method IN (
    'DIRECT_FIX_NO_DISASSEMBLY', 'PARTIAL_DISASSEMBLY', 'FULL_DISASSEMBLY', 'QUALIFIED_SPECIALIST_ONLY'
  )),
  unnecessary_dismantling_prevented BOOLEAN NOT NULL DEFAULT FALSE,
  simpler_procedure_explanation TEXT,
  alternative_solutions JSONB NOT NULL DEFAULT '[]'::jsonb,
  manufacturer_manual_ref VARCHAR(160),
  overall_status VARCHAR(24) NOT NULL DEFAULT 'NOT_STARTED' CHECK (overall_status IN (
    'NOT_STARTED', 'IN_PROGRESS', 'AWAITING_VERIFICATION', 'VERIFIED_COMPLETE', 'REOPENED'
  )),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE repair_workflow_steps (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  workflow_id UUID NOT NULL REFERENCES repair_workflows(id) ON DELETE CASCADE,
  step_number INTEGER NOT NULL CHECK (step_number > 0),
  stage_category VARCHAR(32) NOT NULL CHECK (stage_category IN (
    'SAFETY_PREPARATION', 'INSPECT_COMPONENT', 'DISASSEMBLY', 'REMOVE_REPLACE_REPAIR', 'REASSEMBLY', 'CALIBRATION', 'VERIFICATION_PREP'
  )),
  title VARCHAR(180) NOT NULL,
  simple_instruction TEXT NOT NULL,
  technical_instruction TEXT NOT NULL,
  tools_required JSONB NOT NULL DEFAULT '[]'::jsonb,
  fasteners_and_torque JSONB NOT NULL DEFAULT '[]'::jsonb,
  visual_reference_url TEXT,
  highlighted_component_id UUID REFERENCES components(id) ON DELETE SET NULL,
  min_competence_tier SMALLINT NOT NULL DEFAULT 2 CHECK (min_competence_tier BETWEEN 0 AND 4),
  step_status VARCHAR(20) NOT NULL DEFAULT 'PENDING' CHECK (step_status IN ('PENDING', 'COMPLETED', 'SKIPPED', 'BLOCKED_SAFETY')),
  confirmed_by_user_id UUID REFERENCES users(id) ON DELETE SET NULL,
  confirmed_at TIMESTAMPTZ,
  technician_notes TEXT,
  UNIQUE (workflow_id, step_number)
);

-- 5. Mandatory Repair Verification Engine (Never Closes on User Say-So Alone!)
CREATE TABLE repair_verifications (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id UUID NOT NULL REFERENCES tenants(id) ON DELETE RESTRICT,
  case_id UUID NOT NULL REFERENCES fault_response_cases(id) ON DELETE RESTRICT,
  workflow_id UUID REFERENCES repair_workflows(id) ON DELETE SET NULL,
  machine_id UUID NOT NULL REFERENCES registered_machines(id) ON DELETE RESTRICT,
  verified_by_user_id UUID NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
  post_repair_scan_id UUID REFERENCES diagnostic_scans(id) ON DELETE SET NULL,
  original_fault_cleared BOOLEAN NOT NULL,
  related_faults_remaining BOOLEAN NOT NULL DEFAULT FALSE,
  new_faults_introduced BOOLEAN NOT NULL DEFAULT FALSE,
  calibration_verified BOOLEAN NOT NULL DEFAULT TRUE,
  verification_outcome VARCHAR(24) NOT NULL CHECK (verification_outcome IN ('VERIFIED_RESOLVED', 'FAILED_REOPENED', 'PARTIALLY_RESOLVED')),
  summary TEXT NOT NULL,
  verified_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE verification_measurements (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  verification_id UUID NOT NULL REFERENCES repair_verifications(id) ON DELETE CASCADE,
  parameter_name VARCHAR(120) NOT NULL,
  before_repair_value VARCHAR(80) NOT NULL,
  after_repair_value VARCHAR(80) NOT NULL,
  manufacturer_spec VARCHAR(80) NOT NULL,
  passed BOOLEAN NOT NULL
);

-- 6. Role Operating Guides & AI Voice Assistant Scripts
CREATE TABLE role_operating_guides (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  role_code VARCHAR(40) NOT NULL REFERENCES roles(code) ON DELETE RESTRICT,
  section_order SMALLINT NOT NULL CHECK (section_order > 0),
  title VARCHAR(160) NOT NULL,
  voice_script TEXT NOT NULL,
  visual_steps JSONB NOT NULL DEFAULT '[]'::jsonb,
  presentation_duration_sec INTEGER NOT NULL DEFAULT 45,
  UNIQUE (role_code, section_order)
);
