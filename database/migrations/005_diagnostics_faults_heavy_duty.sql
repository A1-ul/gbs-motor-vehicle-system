-- =============================================================================
-- Migration 005: Deep Diagnostics, Auto Full-Scan, Engine Health & All 8 Heavy-Duty Engines
-- =============================================================================

-- 1. Automatic Full-System Diagnostic Scans (Never marks fully diagnosed if tests remain!)
CREATE TABLE diagnostic_scans (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id UUID NOT NULL REFERENCES tenants(id) ON DELETE RESTRICT,
  machine_id UUID NOT NULL REFERENCES registered_machines(id) ON DELETE RESTRICT,
  connection_id UUID REFERENCES device_connections(id) ON DELETE SET NULL,
  initiated_by_user_id UUID NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
  scan_type VARCHAR(32) NOT NULL DEFAULT 'AUTOMATIC_FULL_SCAN' CHECK (scan_type IN (
    'AUTOMATIC_FULL_SCAN', 'ENGINE_HEALTH_RESTORATION', 'HEAVY_DUTY_EXCAVATOR', 'POST_REPAIR_VERIFICATION', 'TARGETED_SUBSYSTEM'
  )),
  all_supported_tests_completed BOOLEAN NOT NULL DEFAULT FALSE,
  unsupported_systems JSONB NOT NULL DEFAULT '[]'::jsonb,
  overall_status VARCHAR(32) NOT NULL DEFAULT 'IN_PROGRESS' CHECK (overall_status IN (
    'IN_PROGRESS', 'FULLY_DIAGNOSED_HEALTHY', 'FULLY_DIAGNOSED_FAULTS_FOUND', 'PARTIALLY_SCANNED_TESTS_REMAINING', 'COMMUNICATION_FAILED'
  )),
  engine_health_score NUMERIC(5, 2) CHECK (engine_health_score IS NULL OR (engine_health_score BETWEEN 0 AND 100)),
  summary TEXT,
  started_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  completed_at TIMESTAMPTZ
);

CREATE INDEX idx_diag_scans_tenant_machine ON diagnostic_scans(tenant_id, machine_id, started_at DESC);

-- 2. Subsystem-Level Scan Results
CREATE TABLE scan_subsystem_results (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  scan_id UUID NOT NULL REFERENCES diagnostic_scans(id) ON DELETE CASCADE,
  tenant_id UUID NOT NULL REFERENCES tenants(id) ON DELETE RESTRICT,
  subsystem_name VARCHAR(120) NOT NULL,
  status VARCHAR(32) NOT NULL CHECK (status IN ('PASS', 'WARNING', 'FAULT_DETECTED', 'REQUIRES_INSPECTION', 'UNSUPPORTED_SYSTEM')),
  evidence JSONB NOT NULL DEFAULT '{}'::jsonb,
  measured_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 3. Complete Engine Health & Restoration Assessment (Blueprint p.112-113)
CREATE TABLE engine_health_assessments (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id UUID NOT NULL REFERENCES tenants(id) ON DELETE RESTRICT,
  machine_id UUID NOT NULL REFERENCES registered_machines(id) ON DELETE RESTRICT,
  scan_id UUID REFERENCES diagnostic_scans(id) ON DELETE SET NULL,
  fuel_system_status VARCHAR(32) NOT NULL,
  cooling_system_status VARCHAR(32) NOT NULL,
  lubrication_system_status VARCHAR(32) NOT NULL,
  electrical_system_status VARCHAR(32) NOT NULL,
  sensors_status VARCHAR(32) NOT NULL,
  mechanical_condition_status VARCHAR(32) NOT NULL,
  outstanding_tests JSONB NOT NULL DEFAULT '[]'::jsonb,
  restoration_verified_healthy BOOLEAN NOT NULL DEFAULT FALSE,
  assessed_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 4. Live Sensor Readings & Cross-Sensor Consistency Checks
CREATE TABLE sensor_readings (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id UUID NOT NULL REFERENCES tenants(id) ON DELETE RESTRICT,
  machine_id UUID NOT NULL REFERENCES registered_machines(id) ON DELETE RESTRICT,
  sensor_name VARCHAR(120) NOT NULL,
  sensor_category VARCHAR(40) NOT NULL CHECK (sensor_category IN (
    'TEMPERATURE', 'PRESSURE', 'HYDRAULIC_PRESSURE', 'OIL_PRESSURE', 'VOLTAGE', 'CURRENT',
    'VIBRATION', 'ACOUSTIC_NOISE', 'FUEL_RATE', 'SPEED_RPM', 'POSITION', 'FLUID_LEVEL', 'EMISSIONS'
  )),
  measured_value NUMERIC(14, 4) NOT NULL,
  unit VARCHAR(24) NOT NULL,
  spec_min NUMERIC(14, 4),
  spec_max NUMERIC(14, 4),
  is_abnormal BOOLEAN NOT NULL DEFAULT FALSE,
  cross_sensor_inconsistency BOOLEAN NOT NULL DEFAULT FALSE,
  recorded_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX idx_sensor_readings_machine_time ON sensor_readings(tenant_id, machine_id, recorded_at DESC);

-- 5. Detected Faults (Strictly Distinguishes Confirmed vs. Suspected vs. Comms/Software!)
CREATE TABLE detected_faults (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id UUID NOT NULL REFERENCES tenants(id) ON DELETE RESTRICT,
  machine_id UUID NOT NULL REFERENCES registered_machines(id) ON DELETE RESTRICT,
  scan_id UUID REFERENCES diagnostic_scans(id) ON DELETE SET NULL,
  component_id UUID REFERENCES components(id) ON DELETE SET NULL,
  fault_code VARCHAR(40) NOT NULL,
  subsystem VARCHAR(120) NOT NULL,
  title VARCHAR(200) NOT NULL,
  simple_explanation TEXT NOT NULL,
  technical_explanation TEXT NOT NULL,
  confirmation_status VARCHAR(40) NOT NULL CHECK (confirmation_status IN (
    'CONFIRMED_HARDWARE_FAULT',
    'SUSPECTED_FAULT',
    'COMMUNICATION_OR_SOFTWARE_ISSUE',
    'REQUIRES_PHYSICAL_INSPECTION',
    'UNSUPPORTED_SYSTEM'
  )),
  severity VARCHAR(16) NOT NULL CHECK (severity IN ('CRITICAL', 'HIGH', 'MEDIUM', 'LOW')),
  is_intermittent BOOLEAN NOT NULL DEFAULT FALSE,
  is_repeat_fault BOOLEAN NOT NULL DEFAULT FALSE,
  status VARCHAR(24) NOT NULL DEFAULT 'OPEN' CHECK (status IN ('OPEN', 'INVESTIGATING', 'REPAIR_IN_PROGRESS', 'PENDING_VERIFICATION', 'RESOLVED_VERIFIED', 'REOPENED', 'ESCALATED')),
  evidence_summary JSONB NOT NULL DEFAULT '{}'::jsonb,
  detected_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  resolved_at TIMESTAMPTZ
);

CREATE INDEX idx_detected_faults_tenant_status ON detected_faults(tenant_id, status, severity);

-- 6. Automatic Early Warnings
CREATE TABLE early_warnings (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id UUID NOT NULL REFERENCES tenants(id) ON DELETE RESTRICT,
  machine_id UUID NOT NULL REFERENCES registered_machines(id) ON DELETE RESTRICT,
  warning_type VARCHAR(60) NOT NULL,
  severity VARCHAR(16) NOT NULL CHECK (severity IN ('CRITICAL', 'HIGH', 'MEDIUM', 'LOW')),
  message TEXT NOT NULL,
  trigger_metrics JSONB NOT NULL DEFAULT '{}'::jsonb,
  acknowledged BOOLEAN NOT NULL DEFAULT FALSE,
  acknowledged_by UUID REFERENCES users(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 7. Root Cause Investigation Matrix (Prevents Premature Whole-Assembly Replacement!)
CREATE TABLE root_cause_investigations (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id UUID NOT NULL REFERENCES tenants(id) ON DELETE RESTRICT,
  fault_id UUID NOT NULL REFERENCES detected_faults(id) ON DELETE RESTRICT,
  origin_category VARCHAR(40) NOT NULL CHECK (origin_category IN (
    'COMPONENT_FAILURE', 'WIRING_OR_CONNECTOR', 'POWER_SUPPLY', 'SOFTWARE_OR_FIRMWARE', 'COMMUNICATION_NETWORK', 'RELATED_MECHANICAL_SYSTEM', 'UNDETERMINED_PENDING_TEST'
  )),
  confirmed_component_id UUID REFERENCES components(id) ON DELETE SET NULL,
  physical_test_confirmed BOOLEAN NOT NULL DEFAULT FALSE,
  replacement_approved BOOLEAN NOT NULL DEFAULT FALSE,
  conclusion TEXT NOT NULL,
  next_required_checks JSONB NOT NULL DEFAULT '[]'::jsonb,
  investigated_by UUID REFERENCES users(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE fault_evidence_items (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  investigation_id UUID NOT NULL REFERENCES root_cause_investigations(id) ON DELETE CASCADE,
  component_name VARCHAR(140) NOT NULL,
  component_id UUID REFERENCES components(id) ON DELETE SET NULL,
  inspection_result VARCHAR(32) NOT NULL CHECK (inspection_result IN ('NORMAL', 'ABNORMAL_READINGS', 'REQUIRES_TESTING', 'REQUIRES_INSPECTION', 'CONFIRMED_DEFECTIVE')),
  notes TEXT NOT NULL
);

-- 8. Heavy-Duty Equipment Expansion Tables (All 8 Permanent Heavy-Duty Engines)
CREATE TABLE heavy_equipment_profiles (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  machine_id UUID NOT NULL UNIQUE REFERENCES registered_machines(id) ON DELETE RESTRICT,
  tenant_id UUID NOT NULL REFERENCES tenants(id) ON DELETE RESTRICT,
  equipment_category VARCHAR(32) NOT NULL CHECK (equipment_category IN (
    'EXCAVATION', 'EARTHMOVING', 'MINING', 'CONSTRUCTION', 'ROAD_CONSTRUCTION',
    'TRANSPORTATION', 'AGRICULTURE', 'MATERIAL_HANDLING', 'INDUSTRIAL', 'SPECIAL_EQUIPMENT'
  )),
  rated_hydraulic_pressure_bar NUMERIC(8, 2),
  rated_load_tonnes NUMERIC(8, 2),
  undercarriage_type VARCHAR(60),
  external_sensors_attached JSONB NOT NULL DEFAULT '[]'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 15-Point Caterpillar / Hydraulic Excavator Complete Investigation Checklist (Blueprint p.98)
CREATE TABLE excavator_checklists (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id UUID NOT NULL REFERENCES tenants(id) ON DELETE RESTRICT,
  machine_id UUID NOT NULL REFERENCES registered_machines(id) ON DELETE RESTRICT,
  scan_id UUID REFERENCES diagnostic_scans(id) ON DELETE SET NULL,
  inspector_user_id UUID NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
  items_15_point JSONB NOT NULL,
  isolated_source VARCHAR(60) CHECK (isolated_source IN (
    'HYDRAULIC_PUMP', 'DAMAGED_HOSE', 'FAULTY_SENSOR', 'ELECTRICAL_CONNECTION', 'WORN_MECHANICAL', 'ENGINE_ECM', 'NORMAL', 'REQUIRES_FURTHER_TEST'
  )),
  summary TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE hydraulic_diagnostics (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id UUID NOT NULL REFERENCES tenants(id) ON DELETE RESTRICT,
  machine_id UUID NOT NULL REFERENCES registered_machines(id) ON DELETE RESTRICT,
  main_pump_pressure_bar NUMERIC(8, 2),
  pilot_pressure_bar NUMERIC(8, 2),
  oil_temp_c NUMERIC(6, 2),
  flow_rate_lpm NUMERIC(8, 2),
  filter_differential_bar NUMERIC(6, 2),
  cylinder_leak_detected BOOLEAN NOT NULL DEFAULT FALSE,
  valve_drift_detected BOOLEAN NOT NULL DEFAULT FALSE,
  severity VARCHAR(16) NOT NULL CHECK (severity IN ('CRITICAL', 'HIGH', 'MEDIUM', 'LOW')),
  assessment TEXT NOT NULL,
  recorded_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE wear_assessments (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id UUID NOT NULL REFERENCES tenants(id) ON DELETE RESTRICT,
  machine_id UUID NOT NULL REFERENCES registered_machines(id) ON DELETE RESTRICT,
  component_group VARCHAR(60) NOT NULL CHECK (component_group IN ('BEARINGS', 'GEARS', 'TRACK_CHAINS', 'ROLLERS_SPROCKETS', 'SWING_BEARING', 'TRAVEL_MOTOR', 'BRAKES', 'STRUCTURAL_PINS')),
  wear_percent NUMERIC(5, 2) NOT NULL CHECK (wear_percent BETWEEN 0 AND 100),
  vibration_mm_s NUMERIC(8, 3),
  severity VARCHAR(16) NOT NULL CHECK (severity IN ('CRITICAL', 'HIGH', 'MEDIUM', 'LOW')),
  notes TEXT NOT NULL,
  recorded_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE load_profiles (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id UUID NOT NULL REFERENCES tenants(id) ON DELETE RESTRICT,
  machine_id UUID NOT NULL REFERENCES registered_machines(id) ON DELETE RESTRICT,
  measured_load_tonnes NUMERIC(10, 2) NOT NULL,
  rated_capacity_tonnes NUMERIC(10, 2) NOT NULL CHECK (rated_capacity_tonnes > 0),
  overload_warning_triggered BOOLEAN NOT NULL DEFAULT FALSE,
  operating_duty_cycle VARCHAR(32) NOT NULL CHECK (operating_duty_cycle IN ('LIGHT', 'NORMAL', 'HEAVY', 'SEVERE')),
  recorded_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE structural_inspections (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id UUID NOT NULL REFERENCES tenants(id) ON DELETE RESTRICT,
  machine_id UUID NOT NULL REFERENCES registered_machines(id) ON DELETE RESTRICT,
  inspector_user_id UUID NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
  structure_zone VARCHAR(120) NOT NULL,
  crack_detected BOOLEAN NOT NULL DEFAULT FALSE,
  deformation_detected BOOLEAN NOT NULL DEFAULT FALSE,
  corrosion_level VARCHAR(24) NOT NULL DEFAULT 'NONE' CHECK (corrosion_level IN ('NONE', 'MINOR', 'MODERATE', 'SEVERE')),
  image_evidence_urls JSONB NOT NULL DEFAULT '[]'::jsonb,
  severity VARCHAR(16) NOT NULL CHECK (severity IN ('CRITICAL', 'HIGH', 'MEDIUM', 'LOW')),
  findings TEXT NOT NULL,
  inspected_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE predictive_assessments (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id UUID NOT NULL REFERENCES tenants(id) ON DELETE RESTRICT,
  machine_id UUID NOT NULL REFERENCES registered_machines(id) ON DELETE RESTRICT,
  predicted_subsystem VARCHAR(120) NOT NULL,
  failure_probability_pct NUMERIC(5, 2) NOT NULL CHECK (failure_probability_pct BETWEEN 0 AND 100),
  estimated_hours_to_failure NUMERIC(10, 2),
  evidence_basis JSONB NOT NULL DEFAULT '{}'::jsonb,
  recommended_preventive_action TEXT NOT NULL,
  computed_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE component_lifespan_estimates (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id UUID NOT NULL REFERENCES tenants(id) ON DELETE RESTRICT,
  machine_id UUID NOT NULL REFERENCES registered_machines(id) ON DELETE RESTRICT,
  component_id UUID NOT NULL REFERENCES components(id) ON DELETE RESTRICT,
  rated_life_hours NUMERIC(10, 2) NOT NULL CHECK (rated_life_hours > 0),
  current_operating_hours NUMERIC(10, 2) NOT NULL CHECK (current_operating_hours >= 0),
  estimated_remaining_hours NUMERIC(10, 2) NOT NULL CHECK (estimated_remaining_hours >= 0),
  wear_factor NUMERIC(5, 3) NOT NULL DEFAULT 1.0,
  computed_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
