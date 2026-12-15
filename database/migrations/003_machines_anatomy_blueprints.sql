-- =============================================================================
-- Migration 003: Machine Registry, MAAIE Anatomy, Blueprints, Components & 3D Digital Twin
-- =============================================================================

-- 1. Manufacturers (Vehicles, EVs, Heavy-Duty OEMs, Electronics & Industrial)
CREATE TABLE manufacturers (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  code VARCHAR(40) NOT NULL UNIQUE,
  name VARCHAR(140) NOT NULL UNIQUE,
  sector VARCHAR(40) NOT NULL CHECK (sector IN (
    'AUTOMOTIVE', 'ELECTRIC_VEHICLE', 'HEAVY_DUTY', 'INDUSTRIAL', 'ELECTRONICS', 'AGRICULTURAL', 'MEDICAL_LAB'
  )),
  country VARCHAR(80),
  licensed_diagnostic_support BOOLEAN NOT NULL DEFAULT TRUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 2. Machine Models
CREATE TABLE machine_models (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  manufacturer_id UUID NOT NULL REFERENCES manufacturers(id) ON DELETE RESTRICT,
  model_code VARCHAR(80) NOT NULL,
  model_name VARCHAR(160) NOT NULL,
  machine_category VARCHAR(40) NOT NULL CHECK (machine_category IN (
    'CAR', 'BUS', 'TRUCK', 'MOTORCYCLE', 'ELECTRIC_VEHICLE', 'HYBRID_VEHICLE', 'AUTONOMOUS_VEHICLE',
    'HEAVY_EXCAVATOR', 'BULLDOZER', 'WHEEL_LOADER', 'MOTOR_GRADER', 'MINING_HAUL_TRUCK', 'CRANE',
    'BACKHOE_LOADER', 'ROAD_PAVER', 'AGRICULTURAL_TRACTOR', 'FORKLIFT', 'GENERATOR',
    'INDUSTRIAL_MACHINE', 'COMPUTER_LAPTOP', 'SMARTPHONE_TABLET', 'ELECTRONIC_EQUIPMENT', 'MEDICAL_LAB'
  )),
  heavy_category VARCHAR(32) CHECK (heavy_category IS NULL OR heavy_category IN (
    'EXCAVATION', 'EARTHMOVING', 'MINING', 'CONSTRUCTION', 'ROAD_CONSTRUCTION',
    'TRANSPORTATION', 'AGRICULTURE', 'MATERIAL_HANDLING', 'INDUSTRIAL', 'SPECIAL_EQUIPMENT'
  )),
  powertrain_type VARCHAR(32) NOT NULL CHECK (powertrain_type IN (
    'PETROL', 'DIESEL', 'HYBRID', 'ELECTRIC', 'HYDRAULIC_DIESEL', 'AC_DC_ELECTRONIC', 'AUTONOMOUS_EV'
  )),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (manufacturer_id, model_code)
);

-- 3. Version-Controlled Production Generations (Prevents Applying Old Blueprint to New Model!)
CREATE TABLE machine_generations (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  model_id UUID NOT NULL REFERENCES machine_models(id) ON DELETE RESTRICT,
  generation_code VARCHAR(60) NOT NULL,
  year_start SMALLINT NOT NULL CHECK (year_start >= 1950),
  year_end SMALLINT CHECK (year_end IS NULL OR year_end >= year_start),
  blueprint_revision VARCHAR(32) NOT NULL DEFAULT 'REV-1.0',
  construction_summary TEXT NOT NULL,
  specifications JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (model_id, generation_code)
);

-- 4. Registered Machines (Tenant-Scoped Fleet/Workshop Assets)
CREATE TABLE registered_machines (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id UUID NOT NULL REFERENCES tenants(id) ON DELETE RESTRICT,
  model_id UUID NOT NULL REFERENCES machine_models(id) ON DELETE RESTRICT,
  generation_id UUID NOT NULL REFERENCES machine_generations(id) ON DELETE RESTRICT,
  vin_or_serial VARCHAR(120) NOT NULL,
  registration_plate VARCHAR(60),
  production_year SMALLINT NOT NULL CHECK (production_year >= 1950),
  operating_hours NUMERIC(12, 2) NOT NULL DEFAULT 0 CHECK (operating_hours >= 0),
  odometer_km NUMERIC(12, 2) NOT NULL DEFAULT 0 CHECK (odometer_km >= 0),
  health_score NUMERIC(5, 2) CHECK (health_score IS NULL OR (health_score BETWEEN 0 AND 100)),
  diagnostic_status VARCHAR(32) NOT NULL DEFAULT 'NOT_SCANNED' CHECK (diagnostic_status IN (
    'NOT_SCANNED', 'PARTIALLY_SCANNED', 'FULLY_DIAGNOSED', 'FAULT_ACTIVE', 'CRITICAL_STOP', 'REPAIR_IN_PROGRESS', 'VERIFIED_HEALTHY'
  )),
  owner_user_id UUID REFERENCES users(id) ON DELETE SET NULL,
  assigned_operator_id UUID REFERENCES users(id) ON DELETE SET NULL,
  metadata JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (tenant_id, vin_or_serial)
);

CREATE INDEX idx_reg_machines_tenant ON registered_machines(tenant_id, diagnostic_status);

-- 5. MAAIE Machine Systems Hierarchy (Chassis, Engine, Hydraulics, Cooling, Sensors, etc.)
CREATE TABLE machine_systems (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  generation_id UUID NOT NULL REFERENCES machine_generations(id) ON DELETE RESTRICT,
  parent_system_id UUID REFERENCES machine_systems(id) ON DELETE RESTRICT,
  system_code VARCHAR(60) NOT NULL,
  system_name VARCHAR(140) NOT NULL,
  system_category VARCHAR(40) NOT NULL CHECK (system_category IN (
    'CHASSIS', 'ENGINE_MOTOR', 'TRANSMISSION', 'SUSPENSION_STEERING', 'BRAKING',
    'FUEL_BATTERY', 'ELECTRICAL', 'COOLING', 'SENSORS_ECU', 'BODY_INTERIOR',
    'SAFETY_ADAS', 'HYDRAULICS', 'UNDERCARRIAGE', 'SWING_SYSTEM', 'BOOM_ARM', 'MOTHERBOARD_PCB'
  )),
  description TEXT NOT NULL,
  sort_order INTEGER NOT NULL DEFAULT 0,
  UNIQUE (generation_id, system_code)
);

-- 6. Versioned Manufacturing Blueprints (Discloses Missing OEM Data Truthfully)
CREATE TABLE manufacturing_blueprints (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  generation_id UUID NOT NULL REFERENCES machine_generations(id) ON DELETE RESTRICT,
  system_id UUID REFERENCES machine_systems(id) ON DELETE RESTRICT,
  blueprint_code VARCHAR(80) NOT NULL,
  title VARCHAR(180) NOT NULL,
  revision VARCHAR(32) NOT NULL,
  cad_asset_url TEXT,
  wiring_diagram_url TEXT,
  documentation_completeness VARCHAR(24) NOT NULL DEFAULT 'VERIFIED_COMPLETE' CHECK (
    documentation_completeness IN ('VERIFIED_COMPLETE', 'PARTIAL_DISCLOSED', 'AWAITING_OEM_DOCUMENTATION')
  ),
  missing_specifications JSONB NOT NULL DEFAULT '[]'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (generation_id, blueprint_code, revision)
);

-- 7. Individual Component Intelligence Profiles (with 3D Coordinates & Exploded Offsets)
CREATE TABLE components (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  generation_id UUID NOT NULL REFERENCES machine_generations(id) ON DELETE RESTRICT,
  system_id UUID NOT NULL REFERENCES machine_systems(id) ON DELETE RESTRICT,
  component_code VARCHAR(80) NOT NULL,
  name VARCHAR(160) NOT NULL,
  oem_part_number VARCHAR(100) NOT NULL,
  manufacturer_name VARCHAR(140) NOT NULL,
  part_classification VARCHAR(32) NOT NULL DEFAULT 'OEM' CHECK (part_classification IN (
    'OEM', 'APPROVED_REPLACEMENT', 'AFTERMARKET'
  )),
  location_description TEXT NOT NULL,
  assembly_position VARCHAR(160) NOT NULL,
  function_description TEXT NOT NULL,
  technical_specs JSONB NOT NULL DEFAULT '{}'::jsonb,
  pos_x NUMERIC(8, 3) NOT NULL DEFAULT 0,
  pos_y NUMERIC(8, 3) NOT NULL DEFAULT 0,
  pos_z NUMERIC(8, 3) NOT NULL DEFAULT 0,
  explode_x NUMERIC(8, 3) NOT NULL DEFAULT 0,
  explode_y NUMERIC(8, 3) NOT NULL DEFAULT 0,
  explode_z NUMERIC(8, 3) NOT NULL DEFAULT 0,
  mesh_shape VARCHAR(32) NOT NULL DEFAULT 'BOX' CHECK (mesh_shape IN ('BOX', 'CYLINDER', 'SPHERE', 'TORUS', 'CONE', 'PRISM')),
  mesh_color VARCHAR(16) NOT NULL DEFAULT '#3b82f6',
  is_smallest_replaceable_unit BOOLEAN NOT NULL DEFAULT TRUE,
  requires_high_voltage_isolation BOOLEAN NOT NULL DEFAULT FALSE,
  requires_hydraulic_depressurization BOOLEAN NOT NULL DEFAULT FALSE,
  rated_lifespan_hours INTEGER CHECK (rated_lifespan_hours IS NULL OR rated_lifespan_hours > 0),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (generation_id, component_code)
);

CREATE INDEX idx_components_gen_sys ON components(generation_id, system_id);

-- 8. Component Connection Mapping (Mechanical, Electrical, Hydraulic, Data Bus)
CREATE TABLE component_connections (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  source_component_id UUID NOT NULL REFERENCES components(id) ON DELETE RESTRICT,
  target_component_id UUID NOT NULL REFERENCES components(id) ON DELETE RESTRICT,
  connection_type VARCHAR(32) NOT NULL CHECK (connection_type IN (
    'MECHANICAL', 'ELECTRICAL_POWER', 'ELECTRICAL_SIGNAL', 'HYDRAULIC_PRESSURE', 'COOLANT_FLOW', 'FUEL_FLOW', 'DATA_BUS'
  )),
  connector_label VARCHAR(120),
  circuit_or_line_id VARCHAR(80),
  notes TEXT,
  CHECK (source_component_id <> target_component_id)
);

-- 9. Component Failure History (Tenant-Scoped)
CREATE TABLE component_failure_history (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id UUID NOT NULL REFERENCES tenants(id) ON DELETE RESTRICT,
  machine_id UUID NOT NULL REFERENCES registered_machines(id) ON DELETE RESTRICT,
  component_id UUID NOT NULL REFERENCES components(id) ON DELETE RESTRICT,
  failure_mode VARCHAR(180) NOT NULL,
  operating_hours_at_failure NUMERIC(12, 2),
  confirmed BOOLEAN NOT NULL DEFAULT FALSE,
  resolution_summary TEXT,
  recorded_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX idx_comp_fail_tenant_machine ON component_failure_history(tenant_id, machine_id);

-- 10. Digital Machine Twin
CREATE TABLE digital_twins (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id UUID NOT NULL REFERENCES tenants(id) ON DELETE RESTRICT,
  machine_id UUID NOT NULL UNIQUE REFERENCES registered_machines(id) ON DELETE RESTRICT,
  generation_id UUID NOT NULL REFERENCES machine_generations(id) ON DELETE RESTRICT,
  component_states JSONB NOT NULL DEFAULT '{}'::jsonb,
  active_fault_component_ids JSONB NOT NULL DEFAULT '[]'::jsonb,
  last_synced_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 11. Assembly & Disassembly Sequences (Dependency-Locked & Safety-Enforced)
CREATE TABLE assembly_sequences (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  generation_id UUID NOT NULL REFERENCES machine_generations(id) ON DELETE RESTRICT,
  system_id UUID NOT NULL REFERENCES machine_systems(id) ON DELETE RESTRICT,
  sequence_mode VARCHAR(16) NOT NULL CHECK (sequence_mode IN ('ASSEMBLY', 'DISASSEMBLY')),
  step_number INTEGER NOT NULL CHECK (step_number > 0),
  component_id UUID NOT NULL REFERENCES components(id) ON DELETE RESTRICT,
  depends_on_step_number INTEGER,
  action_title VARCHAR(180) NOT NULL,
  simple_instruction TEXT NOT NULL,
  technical_instruction TEXT NOT NULL,
  required_tools JSONB NOT NULL DEFAULT '[]'::jsonb,
  connectors_to_handle JSONB NOT NULL DEFAULT '[]'::jsonb,
  inspection_check TEXT,
  verification_test TEXT,
  safety_lock_reason TEXT,
  min_competence_tier SMALLINT NOT NULL DEFAULT 2 CHECK (min_competence_tier BETWEEN 0 AND 4),
  UNIQUE (generation_id, system_id, sequence_mode, step_number)
);

-- 12. Manufacturer Fastener & Torque Specifications
CREATE TABLE fastener_torque_specs (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  assembly_sequence_id UUID NOT NULL REFERENCES assembly_sequences(id) ON DELETE RESTRICT,
  fastener_name VARCHAR(140) NOT NULL,
  fastener_size VARCHAR(60) NOT NULL,
  quantity INTEGER NOT NULL CHECK (quantity > 0),
  torque_stage1_nm NUMERIC(8, 2),
  torque_stage2_nm NUMERIC(8, 2),
  torque_angle_deg NUMERIC(6, 2),
  thread_treatment VARCHAR(120),
  tightening_pattern TEXT
);
