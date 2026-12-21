-- =============================================================================
-- Migration 011: Blueprint Expansion I — Guided Physical Tests, Instrument
-- Readings, J1708/J2534/ISO 22900 Protocols, Expanded Fault Families,
-- Technical Knowledge Centre, Wiring Diagnostics & Manufacturer Coverage Matrix.
-- Additive, non-destructive migration (preserves all existing records intact).
-- =============================================================================

-- 1. Expand communication_protocols CHECK constraint to include J1708/J1587, J2534, ISO 22900 (REQ-083)
ALTER TABLE public.communication_protocols
  DROP CONSTRAINT IF EXISTS communication_protocols_code_check;

ALTER TABLE public.communication_protocols
  ADD CONSTRAINT communication_protocols_code_check CHECK (code IN (
    'OBD_II_EOBD',
    'CAN',
    'CAN_FD',
    'UDS_ISO_14229',
    'DOIP_ISO_13400',
    'SAE_J1939',
    'SAE_J1708_J1587',
    'SAE_J2534',
    'ISO_22900_MVCI',
    'MANUFACTURER_PROPRIETARY'
  ));

-- 2. Reference Guided Physical Test Protocols (REQ-081)
CREATE TABLE IF NOT EXISTS public.physical_test_protocols (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  test_code VARCHAR(64) NOT NULL UNIQUE,
  category VARCHAR(40) NOT NULL CHECK (category IN (
    'COMPRESSION',
    'FUEL_PRESSURE',
    'HYDRAULIC_PRESSURE',
    'ELECTRICAL_CIRCUIT',
    'EMISSIONS_BACKPRESSURE',
    'BRAKE_AIR_PRESSURE',
    'TURBO_BOOST'
  )),
  title VARCHAR(180) NOT NULL,
  applicable_powertrains JSONB NOT NULL DEFAULT '[]'::jsonb,
  spec_min NUMERIC(12, 3) NOT NULL,
  spec_max NUMERIC(12, 3) NOT NULL,
  unit VARCHAR(32) NOT NULL,
  safety_precautions JSONB NOT NULL DEFAULT '[]'::jsonb,
  step_by_step_instructions JSONB NOT NULL DEFAULT '[]'::jsonb,
  wiring_diagram_code VARCHAR(64),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 3. Technical Knowledge Centre: Version-Controlled Manuals, Wiring Diagrams & Procedures (REQ-085, REQ-086)
CREATE TABLE IF NOT EXISTS public.knowledge_documents (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  doc_code VARCHAR(80) NOT NULL UNIQUE,
  doc_type VARCHAR(40) NOT NULL CHECK (doc_type IN (
    'SERVICE_MANUAL',
    'WIRING_DIAGRAM',
    'TROUBLESHOOTING_PROCEDURE',
    'TORQUE_BULLETIN',
    'HYDRAULIC_SCHEMATIC'
  )),
  manufacturer_id UUID REFERENCES public.manufacturers(id) ON DELETE SET NULL,
  model_id UUID REFERENCES public.machine_models(id) ON DELETE SET NULL,
  generation_id UUID REFERENCES public.machine_generations(id) ON DELETE SET NULL,
  title VARCHAR(220) NOT NULL,
  revision VARCHAR(32) NOT NULL DEFAULT 'REV-1.0',
  subsystem VARCHAR(120) NOT NULL,
  summary TEXT NOT NULL,
  circuit_pinouts JSONB NOT NULL DEFAULT '[]'::jsonb,
  content_sections JSONB NOT NULL DEFAULT '[]'::jsonb,
  applicable_fault_families JSONB NOT NULL DEFAULT '[]'::jsonb,
  verified_status VARCHAR(32) NOT NULL DEFAULT 'VERIFIED_OEM_REFERENCE' CHECK (verified_status IN (
    'VERIFIED_OEM_REFERENCE',
    'FIELD_VERIFIED',
    'DRAFT_PENDING_OEM'
  )),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_knowledge_docs_mfr_type ON public.knowledge_documents(manufacturer_id, doc_type);
CREATE INDEX IF NOT EXISTS idx_knowledge_docs_generation ON public.knowledge_documents(generation_id);

-- 4. Tenant-Scoped Guided Physical Test Executions & OEM Spec Comparison (REQ-081)
CREATE TABLE IF NOT EXISTS public.physical_test_results (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id UUID NOT NULL REFERENCES public.tenants(id) ON DELETE CASCADE,
  machine_id UUID NOT NULL REFERENCES public.registered_machines(id) ON DELETE CASCADE,
  fault_id UUID REFERENCES public.detected_faults(id) ON DELETE SET NULL,
  protocol_id UUID NOT NULL REFERENCES public.physical_test_protocols(id) ON DELETE RESTRICT,
  recorded_by_user_id UUID NOT NULL REFERENCES public.users(id) ON DELETE RESTRICT,
  measured_value NUMERIC(12, 3) NOT NULL,
  unit VARCHAR(32) NOT NULL,
  spec_min NUMERIC(12, 3) NOT NULL,
  spec_max NUMERIC(12, 3) NOT NULL,
  verdict VARCHAR(24) NOT NULL CHECK (verdict IN ('PASS', 'BELOW_SPEC', 'ABOVE_SPEC', 'FAIL_CRITICAL', 'INCONCLUSIVE')),
  cylinder_or_circuit_readings JSONB NOT NULL DEFAULT '[]'::jsonb,
  technician_notes TEXT,
  record_source VARCHAR(40) NOT NULL DEFAULT 'APPLICATION',
  app_environment VARCHAR(20) NOT NULL DEFAULT gbs_current_environment(),
  recorded_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_phys_test_tenant_machine ON public.physical_test_results(tenant_id, machine_id, recorded_at DESC);

-- 5. Tenant-Scoped Testing Instrument Readings (Multimeter, Pressure Gauge, Oscilloscope, Thermal Camera) (REQ-082, REQ-086)
CREATE TABLE IF NOT EXISTS public.instrument_readings (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id UUID NOT NULL REFERENCES public.tenants(id) ON DELETE CASCADE,
  machine_id UUID NOT NULL REFERENCES public.registered_machines(id) ON DELETE CASCADE,
  fault_id UUID REFERENCES public.detected_faults(id) ON DELETE SET NULL,
  recorded_by_user_id UUID NOT NULL REFERENCES public.users(id) ON DELETE RESTRICT,
  instrument_type VARCHAR(32) NOT NULL CHECK (instrument_type IN (
    'MULTIMETER',
    'PRESSURE_GAUGE',
    'OSCILLOSCOPE',
    'THERMAL_CAMERA',
    'CLAMP_METER',
    'VACUUM_GAUGE'
  )),
  capture_mode VARCHAR(24) NOT NULL DEFAULT 'MANUAL_ENTRY' CHECK (capture_mode IN ('MANUAL_ENTRY', 'HARDWARE_BRIDGE')),
  parameter_name VARCHAR(140) NOT NULL,
  measured_value NUMERIC(12, 3) NOT NULL,
  unit VARCHAR(32) NOT NULL,
  spec_min NUMERIC(12, 3),
  spec_max NUMERIC(12, 3),
  within_spec BOOLEAN,
  probe_location VARCHAR(180),
  wiring_diagram_id UUID REFERENCES public.knowledge_documents(id) ON DELETE SET NULL,
  waveform_or_thermal_payload JSONB NOT NULL DEFAULT '{}'::jsonb,
  notes TEXT,
  record_source VARCHAR(40) NOT NULL DEFAULT 'APPLICATION',
  app_environment VARCHAR(20) NOT NULL DEFAULT gbs_current_environment(),
  recorded_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_instr_read_tenant_machine ON public.instrument_readings(tenant_id, machine_id, recorded_at DESC);

-- 6. Expanded Fault Families Knowledge Base (REQ-084)
CREATE TABLE IF NOT EXISTS public.fault_family_profiles (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  family_code VARCHAR(64) NOT NULL UNIQUE,
  family_category VARCHAR(48) NOT NULL CHECK (family_category IN (
    'EMISSIONS_DPF_EGR_SCR',
    'BRAKING_ABS_AIR_STABILITY',
    'TURBO_COMPRESSION',
    'TRANSMISSION_CLUTCH_SOLENOID',
    'WIRING_HARNESS_CAN'
  )),
  title VARCHAR(180) NOT NULL,
  dtc_pattern_prefixes JSONB NOT NULL DEFAULT '[]'::jsonb,
  applicable_categories JSONB NOT NULL DEFAULT '[]'::jsonb,
  symptoms JSONB NOT NULL DEFAULT '[]'::jsonb,
  required_physical_tests JSONB NOT NULL DEFAULT '[]'::jsonb,
  recommended_instruments JSONB NOT NULL DEFAULT '[]'::jsonb,
  wiring_focus_circuits JSONB NOT NULL DEFAULT '[]'::jsonb,
  repair_advisory TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 7. Manufacturer & Model Coverage Matrix with Truthful Tested/Untested Status (REQ-090)
CREATE TABLE IF NOT EXISTS public.manufacturer_coverage_matrix (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  manufacturer_id UUID NOT NULL REFERENCES public.manufacturers(id) ON DELETE RESTRICT,
  model_name VARCHAR(160) NOT NULL,
  model_year_range VARCHAR(32) NOT NULL,
  vehicle_class VARCHAR(64) NOT NULL,
  supported_protocols JSONB NOT NULL DEFAULT '[]'::jsonb,
  coverage_status VARCHAR(32) NOT NULL CHECK (coverage_status IN (
    'TESTED_VERIFIED',
    'PARTIALLY_TESTED',
    'UNTESTED_PLANNED'
  )),
  supported_systems JSONB NOT NULL DEFAULT '[]'::jsonb,
  known_limitations TEXT NOT NULL,
  last_verified_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (manufacturer_id, model_name, model_year_range)
);

CREATE INDEX IF NOT EXISTS idx_mfr_coverage_status ON public.manufacturer_coverage_matrix(coverage_status, manufacturer_id);

-- 8. Ensure all newly added foreign keys are DEFERRABLE INITIALLY IMMEDIATE so atomic backup restores succeed cleanly
DO $$
DECLARE
  r RECORD;
BEGIN
  FOR r IN
    SELECT c.conname, cl.relname AS table_name
    FROM pg_constraint c
    JOIN pg_class cl ON cl.oid = c.conrelid
    JOIN pg_namespace n ON n.oid = cl.relnamespace
    WHERE n.nspname = 'public'
      AND c.contype = 'f'
      AND NOT c.condeferrable
  LOOP
    EXECUTE format(
      'ALTER TABLE public.%I ALTER CONSTRAINT %I DEFERRABLE INITIALLY IMMEDIATE',
      r.table_name, r.conname
    );
  END LOOP;
END $$;
