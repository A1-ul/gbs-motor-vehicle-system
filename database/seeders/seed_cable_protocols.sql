-- =============================================================================
-- Reference Seeder 2: Communication Protocols, Manufacturer Protocol Profiles,
-- Verified Visual Diagnostic Cables & Vehicle Port Locations.
-- =============================================================================

-- 1. All 7 Standard Communication Protocols
INSERT INTO communication_protocols (code, standard_name, iso_or_sae_ref, baud_or_link_spec, applicable_domains, description) VALUES
  ('OBD_II_EOBD', 'On-Board Diagnostics II / EOBD', 'SAE J1979 / ISO 15031', '500 kbps CAN / K-Line', '["CAR","HYBRID_VEHICLE","ELECTRIC_VEHICLE","TRUCK"]'::jsonb, 'Standard emissions and powertrain diagnostic protocol for passenger cars and light commercial vehicles.'),
  ('CAN', 'Controller Area Network (Classical CAN 2.0B)', 'ISO 11898-1', '125 / 250 / 500 kbps', '["CAR","BUS","TRUCK","HYBRID_VEHICLE","INDUSTRIAL_MACHINE"]'::jsonb, 'Core multi-ECU vehicle communication bus connecting powertrain, ABS, body and chassis controllers.'),
  ('CAN_FD', 'CAN Flexible Data-Rate (CAN FD)', 'ISO 11898-1:2015', '500 kbps arbitration / up to 5 Mbps data', '["CAR","ELECTRIC_VEHICLE","HYBRID_VEHICLE","AUTONOMOUS_VEHICLE"]'::jsonb, 'High-bandwidth modern vehicle bus required for ADAS, EV BMS and high-rate telemetry.'),
  ('UDS_ISO_14229', 'Unified Diagnostic Services (UDS)', 'ISO 14229-1', 'Over CAN / CAN FD / DoIP', '["CAR","ELECTRIC_VEHICLE","HYBRID_VEHICLE","HEAVY_EXCAVATOR","TRUCK"]'::jsonb, 'Deep module-level diagnostic services for reading enhanced DTCs, live DIDs, ECU versions and authorized routines.'),
  ('DOIP_ISO_13400', 'Diagnostics over Internet Protocol (DoIP)', 'ISO 13400-2', '100BASE-TX Automotive Ethernet', '["ELECTRIC_VEHICLE","HYBRID_VEHICLE","AUTONOMOUS_VEHICLE","CAR"]'::jsonb, 'High-speed Ethernet diagnostic protocol used by modern European, EV and autonomous vehicle architectures.'),
  ('SAE_J1939', 'Heavy-Duty Commercial & Off-Highway J1939', 'SAE J1939-71 / J1939-73', '250 / 500 kbps 29-bit CAN', '["HEAVY_EXCAVATOR","BULLDOZER","WHEEL_LOADER","MINING_HAUL_TRUCK","TRUCK","BUS","AGRICULTURAL_TRACTOR"]'::jsonb, 'Primary heavy-duty SPN/FMI diagnostic standard for trucks, buses, excavators, mining and agricultural machinery.'),
  ('MANUFACTURER_PROPRIETARY', 'Licensed OEM Proprietary Protocol Package', 'OEM-Specific Licensed', 'Vendor Gateway / CDL / CAN / Ethernet', '["HEAVY_EXCAVATOR","ELECTRIC_VEHICLE","INDUSTRIAL_MACHINE","MEDICAL_LAB"]'::jsonb, 'Expandable licensed OEM packages (e.g., CAT Data Link, Komatsu VHMS, BMW ISTA/DoIP) requiring verified authorization.')
ON CONFLICT (code) DO NOTHING;

-- 2. Manufacturer Protocol Profiles (Explicitly Disclosing Licensed & Unsupported Coverage)
INSERT INTO manufacturer_protocol_profiles (manufacturer_id, protocol_code, requires_oem_license, supported_functions, unsupported_functions_disclosure, package_version)
SELECT id, 'SAE_J1939', FALSE,
  '["Engine ECM SPN/FMI Read","Live Temperature & Oil Pressure","Fuel Rate & Operating Hours","Aftertreatment DPF/SCR Status"]'::jsonb,
  '["Proprietary CAT Hydraulic Calibration (Requires CAT Licensed Package)","ECM Flash Programming (Requires Authorized OEM License)"]'::jsonb, '2.4.0'
FROM manufacturers WHERE code = 'CAT'
ON CONFLICT (manufacturer_id, protocol_code) DO NOTHING;

INSERT INTO manufacturer_protocol_profiles (manufacturer_id, protocol_code, requires_oem_license, supported_functions, unsupported_functions_disclosure, package_version)
SELECT id, 'MANUFACTURER_PROPRIETARY', TRUE,
  '["CAT Data Link (CDL) Full Hydraulics","Main Pump Solenoid Diagnostics","Implement Valve Pressure Calibration","15-Point Excavator Deep Scan"]'::jsonb,
  '["Unlicensed Security Key Bypass (Permanently Prohibited)"]'::jsonb, '2.4.0'
FROM manufacturers WHERE code = 'CAT'
ON CONFLICT (manufacturer_id, protocol_code) DO NOTHING;

INSERT INTO manufacturer_protocol_profiles (manufacturer_id, protocol_code, requires_oem_license, supported_functions, unsupported_functions_disclosure, package_version)
SELECT id, 'CAN_FD', FALSE,
  '["Hybrid Synergy Drive Full Scan","HV Battery Cell Voltage & Temp Telemetry","Inverter Cooling Pump Diagnostics","UDS Enhanced DTC Read"]'::jsonb,
  '["Immobilizer Key Re-Coding (Requires Licensed OEM Credential)"]'::jsonb, '3.1.0'
FROM manufacturers WHERE code = 'TOYOTA'
ON CONFLICT (manufacturer_id, protocol_code) DO NOTHING;

INSERT INTO manufacturer_protocol_profiles (manufacturer_id, protocol_code, requires_oem_license, supported_functions, unsupported_functions_disclosure, package_version)
SELECT id, 'DOIP_ISO_13400', FALSE,
  '["High-Speed Gateway Auto-Scan","48V/400V Battery & Powertrain UDS","ADAS Camera & Radar Calibration Status","Full Topology Map"]'::jsonb,
  '["SFD2 Component Protection Unlock (Requires Authorized Audi OEM Token)"]'::jsonb, '2026.1'
FROM manufacturers WHERE code = 'AUDI'
ON CONFLICT (manufacturer_id, protocol_code) DO NOTHING;

-- 3. Verified Visual Diagnostic Cables (Local Real-Life Image Paths Generated in Phase 10)
INSERT INTO diagnostic_cables (cable_code, cable_name, vehicle_end_connector, diagnostic_tool_end_connector, cable_image_url, vehicle_end_closeup_url, tool_end_closeup_url, supported_protocols, supported_machine_categories, electrical_isolation_kv, step_by_step_connection, incompatibility_warning) VALUES
  ('GBS-CBL-OBD2-16P', 'GBS Universal OBD-II / CAN-FD 16-Pin Diagnostic Cable',
   '16-Pin Trapezoidal SAE J1962 Male Plug (Vehicle Side)',
   'DB26 Shielded Industrial Connector / USB-C Isolated (Diagnostic Device Side)',
   '/assets/images/cable-obd2-connector.png',
   '/assets/images/cable-obd2-connector.png',
   '/assets/images/dashboard-automotive.png',
   '["OBD_II_EOBD","CAN","CAN_FD","UDS_ISO_14229","DOIP_ISO_13400"]'::jsonb,
   '["CAR","HYBRID_VEHICLE","ELECTRIC_VEHICLE","AUTONOMOUS_VEHICLE","TRUCK"]'::jsonb,
   2.50,
   '["1. Switch ignition OFF and verify vehicle parking brake is engaged.","2. Locate the 16-pin J1962 socket under the driver-side lower dashboard.","3. Align the trapezoidal J1962 end of cable GBS-CBL-OBD2-16P and insert firmly without forcing pins.","4. Connect the shielded DB26/USB-C end to the GBS Universal Diagnostic Interface.","5. Turn ignition to ON (engine off) and click Verify Handshake before starting scan."]'::jsonb,
   'WARNING: Do NOT force this 16-pin passenger OBD-II plug into heavy-duty 9-pin Deutsch or 14-pin CAT sockets. Use GBS-CBL-J1939-9P or GBS-CBL-CAT-14P for heavy equipment.'),
  ('GBS-CBL-J1939-9P', 'GBS Heavy-Duty Deutsch 9-Pin (Type 2 Green) J1939 Cable',
   '9-Pin Circular Deutsch HD10-9-1939P Twist-Lock Plug (Heavy Machine Side)',
   'DB26 Ruggedized Twist-Lock Connector (GBS Protocol Adapter Hub Side)',
   '/assets/images/cable-j1939-heavy.png',
   '/assets/images/cable-j1939-heavy.png',
   '/assets/images/dashboard-heavy-excavator.png',
   '["SAE_J1939","CAN","UDS_ISO_14229","MANUFACTURER_PROPRIETARY"]'::jsonb,
   '["HEAVY_EXCAVATOR","BULLDOZER","WHEEL_LOADER","MINING_HAUL_TRUCK","TRUCK","BUS","AGRICULTURAL_TRACTOR","CRANE"]'::jsonb,
   5.00,
   '["1. Lower all hydraulic attachments to the ground and engage hydraulic lockout lever.","2. Locate the 9-pin circular Deutsch diagnostic port inside the operator cab fuse panel.","3. Match the keyway notch on the green Type 2 9-pin plug and twist locking collar clockwise until it clicks.","4. Connect the opposite DB26 end into the GBS Protocol Adapter Hub (READ_ONLY isolation LED must glow green).","5. Turn machine key switch to ON (do not crank) and click Verify Handshake."]'::jsonb,
   'WARNING: Compatible ONLY with 250k/500k J1939 9-pin Deutsch ports. Verify 24V electrical isolation LED before connecting to mining or excavator cabs.'),
  ('GBS-CBL-PCB-SIG', 'GBS Isolated Motherboard & ECU Signal Probe Harness',
   'ESD-Safe Kelvin Oscilloscope & Logic Test Clips (Board / ECU Bench Side)',
   'BNC / Isolated Multi-Channel Plug (GBS Intelligent Signal Analyzer Side)',
   '/assets/images/dashboard-motherboard-ecu.png',
   '/assets/images/dashboard-motherboard-ecu.png',
   '/assets/images/login-engineer.png',
   '["MANUFACTURER_PROPRIETARY","CAN"]'::jsonb,
   '["COMPUTER_LAPTOP","SMARTPHONE_TABLET","ELECTRONIC_EQUIPMENT","INDUSTRIAL_MACHINE","MEDICAL_LAB"]'::jsonb,
   3.00,
   '["1. Wear grounded ESD wrist strap and verify board power supply is isolated before attaching clips.","2. Connect ground reference clip to designated PCB GND test point first.","3. Attach Channel 1/2 probes to verified test points per Manufacturing Blueprint.","4. Confirm Signal Analyzer shows READ_ONLY high-impedance mode before powering rail."]'::jsonb,
   'WARNING: NEVER probe high-voltage EV orange busbars (>60V DC) with standard low-voltage PCB leads. High-voltage CAT III 1000V probes and certified isolation are mandatory.'),
  ('GBS-CBL-CAT-14P', 'GBS Caterpillar 14-Pin Heavy-Duty / CDL Diagnostic Cable',
   '14-Pin Caterpillar Service Port Plug (Heavy Machine Cab Side)',
   'DB26 Ruggedized Twist-Lock Connector (GBS Protocol Adapter Hub Side)',
   '/assets/images/cable-j1939-heavy.png',
   '/assets/images/cable-j1939-heavy.png',
   '/assets/images/dashboard-heavy-excavator.png',
   '["MANUFACTURER_PROPRIETARY","SAE_J1939","CAN"]'::jsonb,
   '["HEAVY_EXCAVATOR","BULLDOZER","WHEEL_LOADER","MOTOR_GRADER","MINING_HAUL_TRUCK","BACKHOE_LOADER"]'::jsonb,
   5.00,
   '["1. Park heavy equipment on level ground, lower boom/blade/bucket and raise hydraulic safety lockout lever.","2. Locate the 14-pin CAT service receptacle in the cab diagnostic panel.","3. Align the 14-pin circular keying tab and rotate locking ring until seated.","4. Connect opposite DB26 end to GBS Protocol Adapter Hub in READ_ONLY isolated mode.","5. Turn key switch ON and verify CAT Data Link / J1939 handshake before scanning."]'::jsonb,
   'WARNING: Dedicated to 14-pin Caterpillar CDL/J1939 heavy-equipment receptacles. Do NOT force onto 9-pin Deutsch or 16-pin OBD-II sockets.')
ON CONFLICT (cable_code) DO NOTHING;

-- 4. Verified Vehicle & Heavy-Machine Port Locations
INSERT INTO vehicle_port_locations (generation_id, cable_id, socket_type, port_zone, exact_position_guide, socket_image_url, access_notes)
SELECT g.id, c.id, '16-Pin SAE J1962 Female Socket', 'Driver Footwell — Lower Left Dash Trim',
  'Located beneath the steering column on the left-hand lower trim panel, approximately 15 cm above the dead pedal facing downward.',
  '/assets/images/cable-obd2-connector.png', 'No trim removal required; direct unobstructed access.'
FROM machine_generations g, diagnostic_cables c
WHERE g.generation_code = 'GEN-2023-XW60' AND c.cable_code = 'GBS-CBL-OBD2-16P'
ON CONFLICT (generation_id, cable_id) DO NOTHING;

INSERT INTO vehicle_port_locations (generation_id, cable_id, socket_type, port_zone, exact_position_guide, socket_image_url, access_notes)
SELECT g.id, c.id, '16-Pin SAE J1962 + DoIP Ethernet Pinout', 'Driver Footwell — Left Kick Panel Recess',
  'Pink/purple 16-pin J1962 DoIP socket recessed inside driver-side footwell directly above hood release lever.',
  '/assets/images/cable-obd2-connector.png', 'Supports high-speed DoIP Ethernet (Pins 3, 11, 12, 13 + Pin 8 activation).'
FROM machine_generations g, diagnostic_cables c
WHERE g.generation_code = 'GEN-2026-MLBEVO' AND c.cable_code = 'GBS-CBL-OBD2-16P'
ON CONFLICT (generation_id, cable_id) DO NOTHING;

INSERT INTO vehicle_port_locations (generation_id, cable_id, socket_type, port_zone, exact_position_guide, socket_image_url, access_notes)
SELECT g.id, c.id, '9-Pin Deutsch J1939 + CAT Service Connector', 'Operator Cab — Behind Left Seat Fuse Console',
  'Open the hinged fuse-box door immediately behind the left-hand operator seat console; remove dust cap from the circular 9-pin diagnostic receptacle.',
  '/assets/images/cable-j1939-heavy.png', '24V nominal system; ensure hydraulic lockout lever is raised before entering cab.'
FROM machine_generations g, diagnostic_cables c
WHERE g.generation_code = 'GEN-CAT336-NEXTGEN' AND c.cable_code = 'GBS-CBL-J1939-9P'
ON CONFLICT (generation_id, cable_id) DO NOTHING;
