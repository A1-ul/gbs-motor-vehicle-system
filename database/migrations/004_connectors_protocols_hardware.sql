-- =============================================================================
-- Migration 004: Visual Diagnostic Cables, Port Locations, Protocols, Hardware & Motherboard
-- =============================================================================

-- 1. Verified Diagnostic Cables (Visual Cable & Connector Identification System)
CREATE TABLE diagnostic_cables (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  cable_code VARCHAR(60) NOT NULL UNIQUE,
  cable_name VARCHAR(160) NOT NULL,
  vehicle_end_connector VARCHAR(120) NOT NULL,
  diagnostic_tool_end_connector VARCHAR(120) NOT NULL,
  cable_image_url TEXT NOT NULL,
  vehicle_end_closeup_url TEXT NOT NULL,
  tool_end_closeup_url TEXT NOT NULL,
  supported_protocols JSONB NOT NULL DEFAULT '[]'::jsonb,
  supported_machine_categories JSONB NOT NULL DEFAULT '[]'::jsonb,
  electrical_isolation_kv NUMERIC(5, 2) NOT NULL DEFAULT 2.5,
  step_by_step_connection JSONB NOT NULL DEFAULT '[]'::jsonb,
  incompatibility_warning TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 2. Vehicle / Machine Diagnostic Port Locations
CREATE TABLE vehicle_port_locations (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  generation_id UUID NOT NULL REFERENCES machine_generations(id) ON DELETE RESTRICT,
  cable_id UUID NOT NULL REFERENCES diagnostic_cables(id) ON DELETE RESTRICT,
  socket_type VARCHAR(100) NOT NULL,
  port_zone VARCHAR(160) NOT NULL,
  exact_position_guide TEXT NOT NULL,
  socket_image_url TEXT NOT NULL,
  access_notes TEXT,
  UNIQUE (generation_id, cable_id)
);

-- 3. Communication Protocols (OBD-II/EOBD, CAN, CAN FD, UDS, DoIP, J1939, OEM)
CREATE TABLE communication_protocols (
  code VARCHAR(40) PRIMARY KEY CHECK (code IN (
    'OBD_II_EOBD', 'CAN', 'CAN_FD', 'UDS_ISO_14229', 'DOIP_ISO_13400', 'SAE_J1939', 'MANUFACTURER_PROPRIETARY'
  )),
  standard_name VARCHAR(140) NOT NULL,
  iso_or_sae_ref VARCHAR(60) NOT NULL,
  baud_or_link_spec VARCHAR(100) NOT NULL,
  applicable_domains JSONB NOT NULL DEFAULT '[]'::jsonb,
  description TEXT NOT NULL
);

-- 4. Expandable Manufacturer Protocol Compatibility Profiles
CREATE TABLE manufacturer_protocol_profiles (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  manufacturer_id UUID NOT NULL REFERENCES manufacturers(id) ON DELETE RESTRICT,
  protocol_code VARCHAR(40) NOT NULL REFERENCES communication_protocols(code) ON DELETE RESTRICT,
  requires_oem_license BOOLEAN NOT NULL DEFAULT FALSE,
  supported_functions JSONB NOT NULL DEFAULT '[]'::jsonb,
  unsupported_functions_disclosure JSONB NOT NULL DEFAULT '[]'::jsonb,
  package_version VARCHAR(32) NOT NULL DEFAULT '1.0.0',
  UNIQUE (manufacturer_id, protocol_code)
);

-- 5. GBS 5-Category Diagnostic Hardware Registry (Electrical Isolation + READ_ONLY Default)
CREATE TABLE hardware_devices (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id UUID NOT NULL REFERENCES tenants(id) ON DELETE RESTRICT,
  hardware_category VARCHAR(48) NOT NULL CHECK (hardware_category IN (
    'UNIVERSAL_DIAGNOSTIC_INTERFACE',
    'INTELLIGENT_SIGNAL_ANALYZER',
    'ELECTRONIC_TESTING_UNIT',
    'PROTOCOL_ADAPTER_HUB',
    'ENGINEERING_WORKSTATION'
  )),
  serial_number VARCHAR(100) NOT NULL,
  firmware_version VARCHAR(40) NOT NULL,
  electrical_isolation_verified BOOLEAN NOT NULL DEFAULT TRUE,
  overvoltage_protection_verified BOOLEAN NOT NULL DEFAULT TRUE,
  operation_mode VARCHAR(24) NOT NULL DEFAULT 'READ_ONLY' CHECK (operation_mode IN ('READ_ONLY', 'AUTHORIZED_ACTIVE_TEST')),
  connection_state VARCHAR(32) NOT NULL DEFAULT 'AWAITING_HARDWARE_INTERFACE' CHECK (connection_state IN (
    'AWAITING_HARDWARE_INTERFACE', 'CONNECTED_VERIFIED', 'COMMUNICATION_ERROR', 'UNSUPPORTED_INTERFACE'
  )),
  last_calibration_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (tenant_id, serial_number)
);

-- 6. Verified Machine Connection Sessions
CREATE TABLE device_connections (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id UUID NOT NULL REFERENCES tenants(id) ON DELETE RESTRICT,
  machine_id UUID NOT NULL REFERENCES registered_machines(id) ON DELETE RESTRICT,
  initiated_by_user_id UUID NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
  cable_id UUID REFERENCES diagnostic_cables(id) ON DELETE SET NULL,
  hardware_device_id UUID REFERENCES hardware_devices(id) ON DELETE SET NULL,
  protocol_code VARCHAR(40) REFERENCES communication_protocols(code) ON DELETE SET NULL,
  cable_compatibility_verified BOOLEAN NOT NULL DEFAULT FALSE,
  wrong_cable_blocked BOOLEAN NOT NULL DEFAULT FALSE,
  handshake_verified BOOLEAN NOT NULL DEFAULT FALSE,
  connection_status VARCHAR(32) NOT NULL CHECK (connection_status IN (
    'CABLE_MISMATCH_BLOCKED', 'AWAITING_HANDSHAKE', 'CONNECTED_READ_ONLY', 'UNSUPPORTED_INTERFACE', 'DISCONNECTED'
  )),
  feedback_message TEXT NOT NULL,
  connected_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  disconnected_at TIMESTAMPTZ
);

CREATE INDEX idx_dev_conn_tenant_machine ON device_connections(tenant_id, machine_id, connected_at DESC);

-- 7. Motherboard & ECU Signal Intelligence
CREATE TABLE motherboard_readings (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id UUID NOT NULL REFERENCES tenants(id) ON DELETE RESTRICT,
  machine_id UUID NOT NULL REFERENCES registered_machines(id) ON DELETE RESTRICT,
  connection_id UUID REFERENCES device_connections(id) ON DELETE SET NULL,
  board_identifier VARCHAR(120) NOT NULL,
  voltage_v NUMERIC(8, 3),
  expected_voltage_min_v NUMERIC(8, 3),
  expected_voltage_max_v NUMERIC(8, 3),
  current_a NUMERIC(8, 3),
  resistance_ohm NUMERIC(10, 3),
  board_temp_c NUMERIC(6, 2),
  bus_integrity_status VARCHAR(24) NOT NULL CHECK (bus_integrity_status IN ('NORMAL', 'INTERMITTENT', 'SHORT_CIRCUIT', 'OPEN_CIRCUIT', 'COMM_TIMEOUT')),
  findings JSONB NOT NULL DEFAULT '{}'::jsonb,
  recorded_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE signal_captures (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id UUID NOT NULL REFERENCES tenants(id) ON DELETE RESTRICT,
  machine_id UUID NOT NULL REFERENCES registered_machines(id) ON DELETE RESTRICT,
  channel_name VARCHAR(80) NOT NULL,
  sample_rate_hz INTEGER NOT NULL CHECK (sample_rate_hz > 0),
  peak_voltage_v NUMERIC(8, 3),
  frequency_hz NUMERIC(12, 3),
  waveform_summary JSONB NOT NULL DEFAULT '{}'::jsonb,
  anomaly_detected BOOLEAN NOT NULL DEFAULT FALSE,
  captured_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 8. Explicit Active Test Authorization Gate (Read-Only Default Override)
CREATE TABLE active_test_authorizations (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id UUID NOT NULL REFERENCES tenants(id) ON DELETE RESTRICT,
  machine_id UUID NOT NULL REFERENCES registered_machines(id) ON DELETE RESTRICT,
  hardware_device_id UUID REFERENCES hardware_devices(id) ON DELETE SET NULL,
  authorized_by_user_id UUID NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
  test_procedure_code VARCHAR(80) NOT NULL,
  oem_procedure_reference VARCHAR(120) NOT NULL,
  safety_isolation_confirmed BOOLEAN NOT NULL CHECK (safety_isolation_confirmed = TRUE),
  expires_at TIMESTAMPTZ NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
