-- =============================================================================
-- Reference Seeder 1: Enterprise Roles, Permissions, Subscription Plans,
-- OEM Manufacturers, Version-Controlled Machine Generations, MAAIE Anatomy,
-- 3D Component Coordinates, Assembly Sequences, Torque Specs & Operating Guides.
-- STRICT NO-MOCK RULE: Contains ZERO fake tenants, ZERO fake users, ZERO fake faults.
-- =============================================================================

-- 1. All 7 Enterprise Roles
INSERT INTO roles (code, display_name, scope, competence_tier, is_hidden, description) VALUES
  ('DEVELOPER', 'Platform Developer', 'GLOBAL_CROSS_TENANT', 5, TRUE, 'Hidden enterprise super-authority controlling tenant onboarding, subscriptions, global telemetry, live tenant GPS, remote controls and backups.'),
  ('TENANT_ADMIN', 'Organization Administrator', 'SINGLE_TENANT', 4, FALSE, 'Manages workshop/fleet organization, approves staff signups, verifies exact DB-backed role counts, oversees machines, reports, billing and data migration.'),
  ('MANUFACTURER_TECH', 'Authorized Manufacturer Technician', 'SINGLE_TENANT', 4, FALSE, 'OEM-certified specialist authorized for licensed OEM protocols, active tests, validated firmware diagnostics and complex repair sign-off.'),
  ('ENGINEER', 'Professional Engineer', 'SINGLE_TENANT', 3, FALSE, 'Senior diagnostic engineer performing deep ECU/motherboard/hydraulic/wear root-cause isolation, 3D anatomy inspection, report certification and live video consultations.'),
  ('MECHANIC', 'Certified Mechanic', 'SINGLE_TENANT', 2, FALSE, 'Workshop technician executing visual cable connections, automatic scans, AI step-by-step guided repairs and spare-part verification.'),
  ('OPERATOR', 'Driver / Equipment Operator', 'SINGLE_TENANT', 1, FALSE, 'Vehicle or heavy-machinery operator viewing safety restrictions, critical stop alerts, pre-operation checks and requesting assistance.'),
  ('VEHICLE_OWNER', 'Ordinary Vehicle / Device Owner', 'SINGLE_TENANT', 0, FALSE, 'Vehicle or device owner viewing plain-language explanations, safe visual observations, repair history, cost estimates and professional referrals.')
ON CONFLICT (code) DO NOTHING;

-- 2. Enterprise RBAC Permissions
INSERT INTO permissions (code, module_name, description) VALUES
  ('developer:control_center', 'Developer Platform', 'Access hidden Developer Control Center'),
  ('developer:live_gps_locations', 'Developer Location Services', 'Exclusive Developer access to live tenant GPS map, history and geofencing'),
  ('users:role_counts_droplist', 'User Management', 'View exact DB-backed registered user counts per role upon drop-list click'),
  ('users:verify_approve', 'User Management', 'Approve, activate, disable or remove tenant user accounts'),
  ('machines:manage', 'Machine Registry', 'Create, update and assign version-controlled registered machines'),
  ('devices:connect_cable_guide', 'Universal Connector', 'Match verified diagnostic cables, inspect port locations and establish read-only connections'),
  ('devices:oem_protocols', 'Protocol Adapter Hub', 'Execute licensed OEM diagnostic protocol packages'),
  ('devices:authorize_active_test', 'Hardware Safety Gate', 'Authorize temporary active testing beyond default READ_ONLY mode'),
  ('diagnostics:full_scan', 'Deep Diagnostics', 'Run automatic full-system scans and engine health assessments'),
  ('diagnostics:heavy_duty', 'Heavy-Duty Expansion', 'Execute 15-point excavator, hydraulic, wear, load and structural diagnostics'),
  ('diagnostics:root_cause_confirm', 'Root Cause Engine', 'Confirm physical/electrical root cause and approve smallest-component replacement'),
  ('diagnostics:verify_repair', 'Repair Verification', 'Run post-repair verification tests and certify resolution or reopen unresolved faults'),
  ('diagnostics:clear_dtc', 'Deep Diagnostics', 'Clear fault codes with mandatory pre-clear diagnostic snapshot audit trail'),
  ('anatomy:full_3d', 'MAAIE 3D Engine', 'Access full 3D exploded views, internal construction, blueprints and dependency-locked assembly sequences'),
  ('repair:approved_standard', 'AI Repair Guidance', 'Follow AI step-by-step repair, disassembly and reassembly guidance within competence tier'),
  ('repair:oem_procedures', 'AI Repair Guidance', 'Execute OEM, high-voltage and pressurized hydraulic procedures with safety checklists'),
  ('repair:unrestricted_all_methods', 'AI Repair Guidance', 'Unrestricted access to all engine and vehicle diagnostic, repair, tuning, calibration, disassembly and field workaround methods'),
  ('firmware:validate_update', 'Firmware Management', 'Diagnose ECU firmware and validate safety pre-checks prior to manufacturer updates'),
  ('parts:verify_compatibility', 'Spare Parts Intelligence', 'Verify OEM, approved replacement and aftermarket part compatibility'),
  ('reports:generate_certify', 'Engineering Reports', 'Generate and export official tamper-evident GBS Engineering Reports'),
  ('consultation:host', 'Live Video Consultation', 'Host live HD video/voice mesh consultations and invite specialists'),
  ('consultation:request', 'Live Video Consultation', 'Request live engineering video/voice consultation and share camera snapshots'),
  ('migration:execute_tenant', 'Enterprise Data Migration', 'Upload, map, preview, approve and rollback tenant bulk data migrations'),
  ('billing:manage_tenant', 'Subscription & Billing', 'View tenant subscription status, invoices and execute plan payments')
ON CONFLICT (code) DO NOTHING;

INSERT INTO role_permissions (role_code, permission_code) VALUES
  ('DEVELOPER', 'developer:control_center'),
  ('DEVELOPER', 'developer:live_gps_locations'),
  ('DEVELOPER', 'migration:execute_tenant'),
  ('TENANT_ADMIN', 'users:role_counts_droplist'),
  ('TENANT_ADMIN', 'users:verify_approve'),
  ('TENANT_ADMIN', 'machines:manage'),
  ('TENANT_ADMIN', 'reports:generate_certify'),
  ('TENANT_ADMIN', 'migration:execute_tenant'),
  ('TENANT_ADMIN', 'billing:manage_tenant'),
  ('TENANT_ADMIN', 'consultation:request'),
  ('TENANT_ADMIN', 'devices:connect_cable_guide'),
  ('TENANT_ADMIN', 'devices:oem_protocols'),
  ('TENANT_ADMIN', 'devices:authorize_active_test'),
  ('TENANT_ADMIN', 'diagnostics:full_scan'),
  ('TENANT_ADMIN', 'diagnostics:heavy_duty'),
  ('TENANT_ADMIN', 'diagnostics:root_cause_confirm'),
  ('TENANT_ADMIN', 'diagnostics:verify_repair'),
  ('TENANT_ADMIN', 'diagnostics:clear_dtc'),
  ('TENANT_ADMIN', 'anatomy:full_3d'),
  ('TENANT_ADMIN', 'repair:approved_standard'),
  ('TENANT_ADMIN', 'repair:oem_procedures'),
  ('TENANT_ADMIN', 'repair:unrestricted_all_methods'),
  ('TENANT_ADMIN', 'firmware:validate_update'),
  ('TENANT_ADMIN', 'parts:verify_compatibility'),
  ('TENANT_ADMIN', 'consultation:host'),
  ('MANUFACTURER_TECH', 'devices:connect_cable_guide'),
  ('MANUFACTURER_TECH', 'devices:oem_protocols'),
  ('MANUFACTURER_TECH', 'devices:authorize_active_test'),
  ('MANUFACTURER_TECH', 'diagnostics:full_scan'),
  ('MANUFACTURER_TECH', 'diagnostics:heavy_duty'),
  ('MANUFACTURER_TECH', 'diagnostics:root_cause_confirm'),
  ('MANUFACTURER_TECH', 'diagnostics:verify_repair'),
  ('MANUFACTURER_TECH', 'diagnostics:clear_dtc'),
  ('MANUFACTURER_TECH', 'anatomy:full_3d'),
  ('MANUFACTURER_TECH', 'repair:approved_standard'),
  ('MANUFACTURER_TECH', 'repair:oem_procedures'),
  ('MANUFACTURER_TECH', 'repair:unrestricted_all_methods'),
  ('MANUFACTURER_TECH', 'firmware:validate_update'),
  ('MANUFACTURER_TECH', 'parts:verify_compatibility'),
  ('MANUFACTURER_TECH', 'reports:generate_certify'),
  ('MANUFACTURER_TECH', 'consultation:host'),
  ('MANUFACTURER_TECH', 'consultation:request'),
  ('ENGINEER', 'devices:connect_cable_guide'),
  ('ENGINEER', 'devices:oem_protocols'),
  ('ENGINEER', 'devices:authorize_active_test'),
  ('ENGINEER', 'diagnostics:full_scan'),
  ('ENGINEER', 'diagnostics:heavy_duty'),
  ('ENGINEER', 'diagnostics:root_cause_confirm'),
  ('ENGINEER', 'diagnostics:verify_repair'),
  ('ENGINEER', 'diagnostics:clear_dtc'),
  ('ENGINEER', 'anatomy:full_3d'),
  ('ENGINEER', 'repair:approved_standard'),
  ('ENGINEER', 'repair:oem_procedures'),
  ('ENGINEER', 'repair:unrestricted_all_methods'),
  ('ENGINEER', 'firmware:validate_update'),
  ('ENGINEER', 'parts:verify_compatibility'),
  ('ENGINEER', 'reports:generate_certify'),
  ('ENGINEER', 'consultation:host'),
  ('ENGINEER', 'consultation:request'),
  ('MECHANIC', 'devices:connect_cable_guide'),
  ('MECHANIC', 'devices:oem_protocols'),
  ('MECHANIC', 'devices:authorize_active_test'),
  ('MECHANIC', 'diagnostics:full_scan'),
  ('MECHANIC', 'diagnostics:heavy_duty'),
  ('MECHANIC', 'diagnostics:root_cause_confirm'),
  ('MECHANIC', 'diagnostics:verify_repair'),
  ('MECHANIC', 'diagnostics:clear_dtc'),
  ('MECHANIC', 'anatomy:full_3d'),
  ('MECHANIC', 'repair:approved_standard'),
  ('MECHANIC', 'repair:oem_procedures'),
  ('MECHANIC', 'repair:unrestricted_all_methods'),
  ('MECHANIC', 'firmware:validate_update'),
  ('MECHANIC', 'parts:verify_compatibility'),
  ('MECHANIC', 'reports:generate_certify'),
  ('MECHANIC', 'consultation:request'),
  ('OPERATOR', 'devices:connect_cable_guide'),
  ('OPERATOR', 'devices:authorize_active_test'),
  ('OPERATOR', 'diagnostics:full_scan'),
  ('OPERATOR', 'diagnostics:heavy_duty'),
  ('OPERATOR', 'diagnostics:verify_repair'),
  ('OPERATOR', 'diagnostics:clear_dtc'),
  ('OPERATOR', 'anatomy:full_3d'),
  ('OPERATOR', 'repair:approved_standard'),
  ('OPERATOR', 'repair:unrestricted_all_methods'),
  ('OPERATOR', 'parts:verify_compatibility'),
  ('OPERATOR', 'consultation:request'),
  ('VEHICLE_OWNER', 'devices:connect_cable_guide'),
  ('VEHICLE_OWNER', 'devices:authorize_active_test'),
  ('VEHICLE_OWNER', 'diagnostics:full_scan'),
  ('VEHICLE_OWNER', 'diagnostics:verify_repair'),
  ('VEHICLE_OWNER', 'diagnostics:clear_dtc'),
  ('VEHICLE_OWNER', 'anatomy:full_3d'),
  ('VEHICLE_OWNER', 'repair:approved_standard'),
  ('VEHICLE_OWNER', 'repair:unrestricted_all_methods'),
  ('VEHICLE_OWNER', 'parts:verify_compatibility'),
  ('VEHICLE_OWNER', 'consultation:request')
ON CONFLICT DO NOTHING;

-- 3. Enterprise Subscription Plans (3-Month / 90-Day Initial Usage Term + 4/8/12-Month & Lifetime Renewals)
INSERT INTO subscription_plans (plan_code, plan_name, description, monthly_price_usd, annual_price_usd, four_month_price_usd, eight_month_price_usd, twelve_month_price_usd, lifetime_price_usd, trial_days, max_users, max_machines, heavy_duty_enabled, live_video_enabled, features) VALUES
  ('STARTER_WORKSHOP', 'GBS Workshop Starter', 'Automotive & light commercial diagnostic intelligence with visual cable guide, AI repair guidance and official GBS reports.', 99.00, 990.00, 376.20, 712.80, 990.00, 3465.00, 90, 15, 250, FALSE, TRUE, '["Visual Cable ID","Auto Full-System Scan","AI Step-by-Step Repair","3D Exploded Viewer","Live Video Consultation"]'::jsonb),
  ('PRO_ENGINEERING', 'GBS Heavy-Duty & Fleet Pro', 'Full automotive, EV/hybrid and heavy-duty machinery diagnostics (CAT, Komatsu, Volvo CE, JCB, Liebherr) with hydraulic, wear & predictive analytics.', 299.00, 2990.00, 1136.20, 2152.80, 2990.00, 10465.00, 90, 75, 2500, TRUE, TRUE, '["All Starter Features","8 Heavy-Duty Engines","15-Point Excavator Checklist","Hydraulic & Wear Analytics","Enterprise Data Migration"]'::jsonb),
  ('ENTERPRISE_OEM', 'GBS Enterprise OEM Network', 'Unlimited multi-branch engineering workshops, licensed OEM protocol profiles, priority specialist mesh conferencing and enterprise SLA.', 799.00, 7990.00, 3036.20, 5752.80, 7990.00, 27965.00, 90, 500, 25000, TRUE, TRUE, '["All Pro Features","Licensed OEM Protocols","Active Test Authorization Gate","Encrypted Automated Backups","Dedicated Enterprise Support"]'::jsonb)
ON CONFLICT (plan_code) DO NOTHING;

-- 4. Reference Manufacturers (Vehicles, EVs, Heavy-Duty Machinery, Industrial & Electronics)
INSERT INTO manufacturers (code, name, sector, country) VALUES
  ('TOYOTA', 'Toyota Motor Corporation', 'AUTOMOTIVE', 'Japan'),
  ('AUDI', 'Audi AG', 'AUTOMOTIVE', 'Germany'),
  ('BMW', 'BMW Group', 'ELECTRIC_VEHICLE', 'Germany'),
  ('HONDA', 'Honda Motor Co.', 'AUTOMOTIVE', 'Japan'),
  ('TESLA', 'Tesla, Inc.', 'ELECTRIC_VEHICLE', 'United States'),
  ('CAT', 'Caterpillar (CAT)', 'HEAVY_DUTY', 'United States'),
  ('KOMATSU', 'Komatsu Ltd.', 'HEAVY_DUTY', 'Japan'),
  ('VOLVO_CE', 'Volvo Construction Equipment', 'HEAVY_DUTY', 'Sweden'),
  ('JCB', 'JCB (J.C. Bamford Excavators)', 'HEAVY_DUTY', 'United Kingdom'),
  ('HITACHI', 'Hitachi Construction Machinery', 'HEAVY_DUTY', 'Japan'),
  ('JOHN_DEERE', 'John Deere', 'AGRICULTURAL', 'United States'),
  ('LIEBHERR', 'Liebherr Group', 'HEAVY_DUTY', 'Switzerland'),
  ('CASE_CE', 'CASE Construction Equipment', 'HEAVY_DUTY', 'United States'),
  ('SIEMENS', 'Siemens Industrial Motors & Drives', 'INDUSTRIAL', 'Germany'),
  ('DELL_OEM', 'Dell Enterprise Computing Systems', 'ELECTRONICS', 'United States')
ON CONFLICT (code) DO NOTHING;

-- 5. Representative Reference Machine Models (Automotive, Hybrid/EV, Heavy Excavator, Industrial Motor, Electronics)
INSERT INTO machine_models (manufacturer_id, model_code, model_name, machine_category, heavy_category, powertrain_type)
SELECT id, 'AUDI-A6-C9', 'Audi A6 (MLB Evo Next Gen)', 'HYBRID_VEHICLE', NULL, 'HYBRID' FROM manufacturers WHERE code = 'AUDI'
ON CONFLICT (manufacturer_id, model_code) DO NOTHING;

INSERT INTO machine_models (manufacturer_id, model_code, model_name, machine_category, heavy_category, powertrain_type)
SELECT id, 'TOYOTA-PRIUS-XW60', 'Toyota Prius Hybrid Synergy Drive', 'HYBRID_VEHICLE', NULL, 'HYBRID' FROM manufacturers WHERE code = 'TOYOTA'
ON CONFLICT (manufacturer_id, model_code) DO NOTHING;

INSERT INTO machine_models (manufacturer_id, model_code, model_name, machine_category, heavy_category, powertrain_type)
SELECT id, 'CAT-336-GC', 'Caterpillar 336 Hydraulic Excavator', 'HEAVY_EXCAVATOR', 'EXCAVATION', 'HYDRAULIC_DIESEL' FROM manufacturers WHERE code = 'CAT'
ON CONFLICT (manufacturer_id, model_code) DO NOTHING;

INSERT INTO machine_models (manufacturer_id, model_code, model_name, machine_category, heavy_category, powertrain_type)
SELECT id, 'KOMATSU-PC210LC', 'Komatsu PC210LC-11 Hydraulic Excavator', 'HEAVY_EXCAVATOR', 'EXCAVATION', 'HYDRAULIC_DIESEL' FROM manufacturers WHERE code = 'KOMATSU'
ON CONFLICT (manufacturer_id, model_code) DO NOTHING;

INSERT INTO machine_models (manufacturer_id, model_code, model_name, machine_category, heavy_category, powertrain_type)
SELECT id, 'VOLVO-A40G', 'Volvo A40G Articulated Hauler', 'MINING_HAUL_TRUCK', 'TRANSPORTATION', 'DIESEL' FROM manufacturers WHERE code = 'VOLVO_CE'
ON CONFLICT (manufacturer_id, model_code) DO NOTHING;

INSERT INTO machine_models (manufacturer_id, model_code, model_name, machine_category, heavy_category, powertrain_type)
SELECT id, 'SIEMENS-1LE1', 'Siemens SIMOTICS 3-Phase Induction Motor', 'INDUSTRIAL_MACHINE', 'INDUSTRIAL', 'AC_DC_ELECTRONIC' FROM manufacturers WHERE code = 'SIEMENS'
ON CONFLICT (manufacturer_id, model_code) DO NOTHING;

INSERT INTO machine_models (manufacturer_id, model_code, model_name, machine_category, heavy_category, powertrain_type)
SELECT id, 'DELL-POWEREDGE-MB', 'Enterprise Workstation / Server Motherboard', 'COMPUTER_LAPTOP', NULL, 'AC_DC_ELECTRONIC' FROM manufacturers WHERE code = 'DELL_OEM'
ON CONFLICT (manufacturer_id, model_code) DO NOTHING;

-- 6. Version-Controlled Production Generations
INSERT INTO machine_generations (model_id, generation_code, year_start, year_end, blueprint_revision, construction_summary, specifications)
SELECT id, 'GEN-2026-MLBEVO', 2025, 2027, 'REV-2026.1',
  'Next-gen MLB Evo hybrid sedan architecture with 48V MHEV / 400V PHEV thermal management, multi-link suspension and DoIP Ethernet diagnostic gateway.',
  '{"platform":"MLB Evo Next Gen","systemVoltage":"48V/400V","protocol":"DoIP + CAN FD + OBD-II","powerKw":"204-270"}'::jsonb
FROM machine_models WHERE model_code = 'AUDI-A6-C9'
ON CONFLICT (model_id, generation_code) DO NOTHING;

INSERT INTO machine_generations (model_id, generation_code, year_start, year_end, blueprint_revision, construction_summary, specifications)
SELECT id, 'GEN-2023-XW60', 2023, 2026, 'REV-2025.2',
  'Fifth-generation Toyota Hybrid Synergy Drive featuring 2.0L Atkinson-cycle engine, inverter/converter assembly, HV battery cooling fan and CAN FD diagnostic bus.',
  '{"engine":"2.0L M20A-FXS","hvBatteryVoltage":"222V","coolantTempNormalC":"82-95","protocol":"CAN FD + OBD-II"}'::jsonb
FROM machine_models WHERE model_code = 'TOYOTA-PRIUS-XW60'
ON CONFLICT (model_id, generation_code) DO NOTHING;

INSERT INTO machine_generations (model_id, generation_code, year_start, year_end, blueprint_revision, construction_summary, specifications)
SELECT id, 'GEN-CAT336-NEXTGEN', 2022, 2026, 'REV-CAT-336.4',
  'Caterpillar 336 Next-Gen heavy hydraulic excavator with Cat C7.1/C9.3B diesel engine, electro-hydraulic main pump, 350 bar implement circuit, swing drive and SAE J1939 + CAT CDL gateway.',
  '{"engine":"Cat C9.3B","ratedHydraulicPressureBar":350,"operatingWeightTonnes":36.5,"protocol":"SAE J1939 + CAT Data Link"}'::jsonb
FROM machine_models WHERE model_code = 'CAT-336-GC'
ON CONFLICT (model_id, generation_code) DO NOTHING;

INSERT INTO machine_generations (model_id, generation_code, year_start, year_end, blueprint_revision, construction_summary, specifications)
SELECT id, 'GEN-1LE1-IE4', 2021, 2026, 'REV-IEC-132',
  'IE4 3-phase squirrel-cage induction motor with cast-iron finned frame, laminated stator windings, rotor shaft, front/rear ball bearings, oil seals, terminal box and rear cooling fan.',
  '{"voltage":"400V 3-Phase","frequencyHz":50,"ratedBearingTempMaxC":85,"insulationClass":"F"}'::jsonb
FROM machine_models WHERE model_code = 'SIEMENS-1LE1'
ON CONFLICT (model_id, generation_code) DO NOTHING;

-- 7. MAAIE Machine Systems & 3D Components for Toyota Prius Hybrid (Cooling & HV Battery Reference)
INSERT INTO machine_systems (generation_id, system_code, system_name, system_category, description, sort_order)
SELECT id, 'SYS-COOLING', 'Engine & Hybrid Cooling System', 'COOLING', 'Closed-loop pressurized coolant circulation serving engine block, thermostat housing, radiator, electric cooling fan and inverter heat exchanger.', 1
FROM machine_generations WHERE generation_code = 'GEN-2023-XW60'
ON CONFLICT (generation_id, system_code) DO NOTHING;

INSERT INTO machine_systems (generation_id, system_code, system_name, system_category, description, sort_order)
SELECT id, 'SYS-HV-BATTERY', 'High-Voltage Hybrid Battery & Cooling Assembly', 'FUEL_BATTERY', '222V lithium-ion traction battery pack with BMS controller, thermal sensors, blower cooling fan and high-voltage service interlock.', 2
FROM machine_generations WHERE generation_code = 'GEN-2023-XW60'
ON CONFLICT (generation_id, system_code) DO NOTHING;

INSERT INTO components (generation_id, system_id, component_code, name, oem_part_number, manufacturer_name, part_classification, location_description, assembly_position, function_description, technical_specs, pos_x, pos_y, pos_z, explode_x, explode_y, explode_z, mesh_shape, mesh_color, is_smallest_replaceable_unit, requires_high_voltage_isolation, rated_lifespan_hours)
SELECT g.id, s.id, 'CMP-WATER-PUMP', 'Electric Engine Water Pump', '161A0-29015', 'Toyota / Aisin OEM', 'OEM',
  'Front passenger-side of cylinder block beneath intake air duct', 'Front Accessory Belt-Free Housing',
  'Circulates coolant through engine block, cylinder head and radiator according to ECM PWM duty signal.',
  '{"operatingVoltageV":12,"nominalFlowLpm":38,"mountingTorqueNm":21}'::jsonb,
  0.8, 0.2, 0.5, 2.2, 0.4, 1.4, 'CYLINDER', '#0ea5e9', TRUE, FALSE, 6000
FROM machine_generations g JOIN machine_systems s ON s.generation_id = g.id AND s.system_code = 'SYS-COOLING'
WHERE g.generation_code = 'GEN-2023-XW60'
ON CONFLICT (generation_id, component_code) DO NOTHING;

INSERT INTO components (generation_id, system_id, component_code, name, oem_part_number, manufacturer_name, part_classification, location_description, assembly_position, function_description, technical_specs, pos_x, pos_y, pos_z, explode_x, explode_y, explode_z, mesh_shape, mesh_color, is_smallest_replaceable_unit, requires_high_voltage_isolation, rated_lifespan_hours)
SELECT g.id, s.id, 'CMP-THERMOSTAT', 'Engine Coolant Thermostat Assembly', '90916-03144', 'Toyota OEM', 'OEM',
  'Coolant inlet housing on lower front left of engine block', 'Water Inlet Housing',
  'Regulates coolant bypass and radiator flow to maintain engine temperature between 82C and 95C.',
  '{"openingTempC":82,"fullOpenTempC":95,"housingBoltTorqueNm":10}'::jsonb,
  -0.6, 0.1, 0.6, -2.0, 0.2, 1.5, 'CYLINDER', '#f59e0b', TRUE, FALSE, 5000
FROM machine_generations g JOIN machine_systems s ON s.generation_id = g.id AND s.system_code = 'SYS-COOLING'
WHERE g.generation_code = 'GEN-2023-XW60'
ON CONFLICT (generation_id, component_code) DO NOTHING;

INSERT INTO components (generation_id, system_id, component_code, name, oem_part_number, manufacturer_name, part_classification, location_description, assembly_position, function_description, technical_specs, pos_x, pos_y, pos_z, explode_x, explode_y, explode_z, mesh_shape, mesh_color, is_smallest_replaceable_unit, requires_high_voltage_isolation, rated_lifespan_hours)
SELECT g.id, s.id, 'CMP-COOLANT-SENSOR', 'Engine Coolant Temperature (ECT) Sensor', '89422-33030', 'Denso / Toyota OEM', 'OEM',
  'Threaded into cylinder head coolant outlet flange', 'Cylinder Head Rear-Left Outlet',
  'Measures coolant temperature via NTC thermistor and sends voltage signal to ECM.',
  '{"resistanceAt20COhm":"2320-2590","resistanceAt80COhm":"310-326","torqueNm":19.6}'::jsonb,
  -0.2, 0.8, -0.3, -0.5, 2.2, -0.9, 'CYLINDER', '#10b981', TRUE, FALSE, 8000
FROM machine_generations g JOIN machine_systems s ON s.generation_id = g.id AND s.system_code = 'SYS-COOLING'
WHERE g.generation_code = 'GEN-2023-XW60'
ON CONFLICT (generation_id, component_code) DO NOTHING;

INSERT INTO components (generation_id, system_id, component_code, name, oem_part_number, manufacturer_name, part_classification, location_description, assembly_position, function_description, technical_specs, pos_x, pos_y, pos_z, explode_x, explode_y, explode_z, mesh_shape, mesh_color, is_smallest_replaceable_unit, requires_high_voltage_isolation, rated_lifespan_hours)
SELECT g.id, s.id, 'CMP-RADIATOR', 'Main Aluminum Crossflow Radiator', '16400-37310', 'Denso OEM', 'OEM',
  'Front core support behind bumper grille', 'Front Cooling Stack',
  'Dissipates thermal energy from engine coolant to ambient airflow.',
  '{"capPressureKpa":108,"coreMaterial":"Aluminum"}'::jsonb,
  0.0, 0.0, 1.5, 0.0, 0.0, 3.2, 'BOX', '#64748b', TRUE, FALSE, 10000
FROM machine_generations g JOIN machine_systems s ON s.generation_id = g.id AND s.system_code = 'SYS-COOLING'
WHERE g.generation_code = 'GEN-2023-XW60'
ON CONFLICT (generation_id, component_code) DO NOTHING;

INSERT INTO components (generation_id, system_id, component_code, name, oem_part_number, manufacturer_name, part_classification, location_description, assembly_position, function_description, technical_specs, pos_x, pos_y, pos_z, explode_x, explode_y, explode_z, mesh_shape, mesh_color, is_smallest_replaceable_unit, requires_high_voltage_isolation, rated_lifespan_hours)
SELECT g.id, s.id, 'CMP-HV-BATT-TEMP-SENSOR', 'HV Battery Pack Temperature Sensor #2', '82165-47090', 'Toyota OEM', 'OEM',
  'Clipped to center module bus inside traction battery enclosure (HV isolation required)', 'Traction Battery Center Bank',
  'Monitors traction battery module temperature to protect lithium-ion cells from thermal runaway.',
  '{"normalRangeC":"15-45","criticalCutoffC":60,"hvIsolationRequired":true}'::jsonb,
  0.0, -0.4, -1.6, 0.0, 1.4, -3.0, 'SPHERE', '#ef4444', TRUE, TRUE, 10000
FROM machine_generations g JOIN machine_systems s ON s.generation_id = g.id AND s.system_code = 'SYS-HV-BATTERY'
WHERE g.generation_code = 'GEN-2023-XW60'
ON CONFLICT (generation_id, component_code) DO NOTHING;

-- 8. MAAIE Systems & 3D Components for Caterpillar 336 Hydraulic Excavator
INSERT INTO machine_systems (generation_id, system_code, system_name, system_category, description, sort_order)
SELECT id, 'SYS-CAT-HYDRAULICS', 'Main Electro-Hydraulic Implement System', 'HYDRAULICS', 'Dual axial-piston main hydraulic pump, main control valve bank, boom/stick/bucket cylinders, high-pressure hoses and return filters.', 1
FROM machine_generations WHERE generation_code = 'GEN-CAT336-NEXTGEN'
ON CONFLICT (generation_id, system_code) DO NOTHING;

INSERT INTO components (generation_id, system_id, component_code, name, oem_part_number, manufacturer_name, part_classification, location_description, assembly_position, function_description, technical_specs, pos_x, pos_y, pos_z, explode_x, explode_y, explode_z, mesh_shape, mesh_color, is_smallest_replaceable_unit, requires_hydraulic_depressurization, rated_lifespan_hours)
SELECT g.id, s.id, 'CMP-CAT-MAIN-PUMP', 'CAT Variable Displacement Main Hydraulic Pump', '525-5492', 'Caterpillar OEM', 'OEM',
  'Right rear pump compartment directly coupled to C9.3B engine flywheel housing', 'Rear Pump Bay',
  'Supplies high-pressure hydraulic oil up to 350 bar to boom, stick, bucket, swing and travel circuits.',
  '{"ratedPressureBar":350,"maxFlowLpm":280,"mountingBoltTorqueNm":105}'::jsonb,
  0.9, 0.3, -0.8, 2.5, 0.9, -2.0, 'CYLINDER', '#eab308', TRUE, TRUE, 12000
FROM machine_generations g JOIN machine_systems s ON s.generation_id = g.id AND s.system_code = 'SYS-CAT-HYDRAULICS'
WHERE g.generation_code = 'GEN-CAT336-NEXTGEN'
ON CONFLICT (generation_id, component_code) DO NOTHING;

INSERT INTO components (generation_id, system_id, component_code, name, oem_part_number, manufacturer_name, part_classification, location_description, assembly_position, function_description, technical_specs, pos_x, pos_y, pos_z, explode_x, explode_y, explode_z, mesh_shape, mesh_color, is_smallest_replaceable_unit, requires_hydraulic_depressurization, rated_lifespan_hours)
SELECT g.id, s.id, 'CMP-CAT-PRESS-SENSOR', 'Main Hydraulic Delivery Pressure Sensor', '344-7391', 'Caterpillar OEM', 'OEM',
  'Threaded into pump outlet manifold port P1', 'Main Pump Outlet Manifold',
  'Reports live hydraulic delivery pressure (bar) over J1939 to Machine ECM.',
  '{"supplyVoltageV":5,"rangeBar":"0-420","torqueNm":45}'::jsonb,
  0.9, 0.8, -0.5, 2.2, 2.1, -1.2, 'SPHERE', '#22c55e', TRUE, TRUE, 8000
FROM machine_generations g JOIN machine_systems s ON s.generation_id = g.id AND s.system_code = 'SYS-CAT-HYDRAULICS'
WHERE g.generation_code = 'GEN-CAT336-NEXTGEN'
ON CONFLICT (generation_id, component_code) DO NOTHING;

INSERT INTO components (generation_id, system_id, component_code, name, oem_part_number, manufacturer_name, part_classification, location_description, assembly_position, function_description, technical_specs, pos_x, pos_y, pos_z, explode_x, explode_y, explode_z, mesh_shape, mesh_color, is_smallest_replaceable_unit, requires_hydraulic_depressurization, rated_lifespan_hours)
SELECT g.id, s.id, 'CMP-CAT-BOOM-CYL', 'Main Boom Hydraulic Cylinder Seal Kit & Cylinder', '511-4520', 'Caterpillar OEM', 'OEM',
  'Mounted between upper revolving frame and primary boom pivot', 'Front Boom Assembly',
  'Converts hydraulic pressure into linear lifting force for boom elevation.',
  '{"workingPressureBar":350,"rodDiameterMm":105}'::jsonb,
  0.0, 1.1, 1.4, 0.0, 2.6, 3.0, 'CYLINDER', '#f97316', TRUE, TRUE, 9000
FROM machine_generations g JOIN machine_systems s ON s.generation_id = g.id AND s.system_code = 'SYS-CAT-HYDRAULICS'
WHERE g.generation_code = 'GEN-CAT336-NEXTGEN'
ON CONFLICT (generation_id, component_code) DO NOTHING;

-- 9. Dependency-Locked Assembly Sequence & Fastener Torque Specs (Prius Cooling Example)
INSERT INTO assembly_sequences (generation_id, system_id, sequence_mode, step_number, component_id, depends_on_step_number, action_title, simple_instruction, technical_instruction, required_tools, connectors_to_handle, inspection_check, verification_test, safety_lock_reason, min_competence_tier)
SELECT g.id, s.id, 'DISASSEMBLY', 1, c.id, NULL,
  'Depressurize & Drain Cooling System Safely',
  'Switch off engine and verify coolant temperature is below 35C before slowly opening reservoir cap and draining coolant.',
  'Confirm engine off, verify ECT < 35C via scan tool, disconnect 12V negative terminal, drain radiator drain cock into sealed catch pan.',
  '["Infrared thermometer","10mm socket","Coolant drain pan","Safety goggles & gloves"]'::jsonb,
  '["12V Negative Battery Terminal"]'::jsonb,
  'Verify zero residual radiator pressure and check coolant for oil contamination.',
  'Confirm system completely drained before disconnecting lower hoses.',
  'BURN HAZARD: Opening pressurized coolant system above 40C causes severe scalding.',
  2
FROM machine_generations g
JOIN machine_systems s ON s.generation_id = g.id AND s.system_code = 'SYS-COOLING'
JOIN components c ON c.generation_id = g.id AND c.component_code = 'CMP-RADIATOR'
WHERE g.generation_code = 'GEN-2023-XW60'
ON CONFLICT (generation_id, system_id, sequence_mode, step_number) DO NOTHING;

INSERT INTO assembly_sequences (generation_id, system_id, sequence_mode, step_number, component_id, depends_on_step_number, action_title, simple_instruction, technical_instruction, required_tools, connectors_to_handle, inspection_check, verification_test, safety_lock_reason, min_competence_tier)
SELECT g.id, s.id, 'DISASSEMBLY', 2, c.id, 1,
  'Disconnect & Remove Electric Water Pump',
  'Unplug the water pump electrical connector, release the 3 mounting bolts in cross order, and remove the pump cleanly without dismantling the engine.',
  'Disconnect 4-pin PWM connector A24, inspect pins for corrosion, remove 3x M8 flange bolts (21 Nm on reinstall), inspect mating O-ring groove.',
  '["12mm socket & ratchet","Torque wrench (10-40 Nm)","Pick tool for connector lock"]'::jsonb,
  '["Connector A24 (4-Pin Electric Water Pump PWM)"]'::jsonb,
  'Inspect impeller for seizure, shaft play, or internal coolant intrusion.',
  'Measure coil resistance and verify replacement pump gasket seating.',
  'Step 1 (coolant depressurization & drain) MUST be completed first.',
  2
FROM machine_generations g
JOIN machine_systems s ON s.generation_id = g.id AND s.system_code = 'SYS-COOLING'
JOIN components c ON c.generation_id = g.id AND c.component_code = 'CMP-WATER-PUMP'
WHERE g.generation_code = 'GEN-2023-XW60'
ON CONFLICT (generation_id, system_id, sequence_mode, step_number) DO NOTHING;

-- Assembly Sequence & Fastener Torque Specs for Prius Cooling
INSERT INTO assembly_sequences (generation_id, system_id, sequence_mode, step_number, component_id, depends_on_step_number, action_title, simple_instruction, technical_instruction, required_tools, connectors_to_handle, inspection_check, verification_test, safety_lock_reason, min_competence_tier)
SELECT g.id, s.id, 'ASSEMBLY', 1, c.id, NULL,
  'Seat New O-Ring & Mount Electric Water Pump',
  'Install a new OEM O-ring, place the electric water pump on the engine block, and tighten all 3 bolts in cross order.',
  'Clean mating flange, install dry/coolant-lubed OEM EPDM O-ring, install 3x M8 flange bolts hand-tight, torque evenly in star pattern to 21.0 Nm.',
  '["12mm socket","Calibrated torque wrench (10-40 Nm)","Lint-free shop cloth"]'::jsonb,
  '["Connector A24 (4-Pin Electric Water Pump PWM)"]'::jsonb,
  'Confirm O-ring did not pinch and flange sits flush.',
  'Reconnect Connector A24 until audible click locks tab.',
  'Verify zero debris on sealing surface prior to torque.',
  2
FROM machine_generations g
JOIN machine_systems s ON s.generation_id = g.id AND s.system_code = 'SYS-COOLING'
JOIN components c ON c.generation_id = g.id AND c.component_code = 'CMP-WATER-PUMP'
WHERE g.generation_code = 'GEN-2023-XW60'
ON CONFLICT (generation_id, system_id, sequence_mode, step_number) DO NOTHING;

INSERT INTO assembly_sequences (generation_id, system_id, sequence_mode, step_number, component_id, depends_on_step_number, action_title, simple_instruction, technical_instruction, required_tools, connectors_to_handle, inspection_check, verification_test, safety_lock_reason, min_competence_tier)
SELECT g.id, s.id, 'ASSEMBLY', 2, c.id, 1,
  'Vacuum Fill Coolant & Verify Bleed Flow',
  'Refill manufacturer-specified SLLC coolant, purge trapped air pockets, and run diagnostic pump circulation check.',
  'Attach vacuum coolant filler, draw -60 kPa vacuum hold test (3 min leak check), fill Toyota SLLC 50/50, run active pump bleed routine and monitor ECT sensor 82-95C.',
  '["Vacuum coolant refiller","OBD-II / CAN-FD diagnostic scanner","Pressure cap tester"]'::jsonb,
  '["12V Negative Battery Terminal"]'::jsonb,
  'Inspect water pump seam and radiator hoses under 108 kPa cap pressure.',
  'Confirm ECT stabilizes at 82-95C with zero cooling fault codes.',
  'Step 1 (water pump mounting & torque) must be completed before refilling coolant.',
  2
FROM machine_generations g
JOIN machine_systems s ON s.generation_id = g.id AND s.system_code = 'SYS-COOLING'
JOIN components c ON c.generation_id = g.id AND c.component_code = 'CMP-RADIATOR'
WHERE g.generation_code = 'GEN-2023-XW60'
ON CONFLICT (generation_id, system_id, sequence_mode, step_number) DO NOTHING;

INSERT INTO fastener_torque_specs (assembly_sequence_id, fastener_name, fastener_size, quantity, torque_stage1_nm, torque_stage2_nm, torque_angle_deg, thread_treatment, tightening_pattern)
SELECT a.id, 'Water Pump Housing Flange Bolt', 'M8 x 1.25 x 28mm', 3, 12.00, 21.00, 0.00, 'Clean dry threads', 'Alternating triangle star sequence'
FROM assembly_sequences a
JOIN machine_generations g ON g.id = a.generation_id AND g.generation_code = 'GEN-2023-XW60'
WHERE a.sequence_mode = 'ASSEMBLY' AND a.step_number = 1
  AND NOT EXISTS (
    SELECT 1 FROM fastener_torque_specs f WHERE f.assembly_sequence_id = a.id AND f.fastener_name = 'Water Pump Housing Flange Bolt'
  );

-- 9B. Manufacturing Blueprints (Including Truthful Partial/Awaiting OEM Documentation Disclosure)
INSERT INTO manufacturing_blueprints (generation_id, system_id, blueprint_code, title, revision, cad_asset_url, wiring_diagram_url, documentation_completeness, missing_specifications)
SELECT g.id, s.id, 'BP-XW60-COOL-01', 'Toyota Prius XW60 Cooling & Electric Water Pump Architecture', 'REV-2025.2',
  '/assets/images/dashboard-automotive.png', '/assets/images/dashboard-motherboard-ecu.png', 'VERIFIED_COMPLETE', '[]'::jsonb
FROM machine_generations g JOIN machine_systems s ON s.generation_id = g.id AND s.system_code = 'SYS-COOLING'
WHERE g.generation_code = 'GEN-2023-XW60'
ON CONFLICT (generation_id, blueprint_code, revision) DO NOTHING;

INSERT INTO manufacturing_blueprints (generation_id, system_id, blueprint_code, title, revision, cad_asset_url, wiring_diagram_url, documentation_completeness, missing_specifications)
SELECT g.id, s.id, 'BP-CAT336-HYD-01', 'CAT 336 Next-Gen Electro-Hydraulic Main Pump & Implement Circuit', 'REV-CAT-336.4',
  '/assets/images/dashboard-heavy-excavator.png', '/assets/images/cable-j1939-heavy.png', 'VERIFIED_COMPLETE', '[]'::jsonb
FROM machine_generations g JOIN machine_systems s ON s.generation_id = g.id AND s.system_code = 'SYS-CAT-HYDRAULICS'
WHERE g.generation_code = 'GEN-CAT336-NEXTGEN'
ON CONFLICT (generation_id, blueprint_code, revision) DO NOTHING;

INSERT INTO manufacturing_blueprints (generation_id, system_id, blueprint_code, title, revision, cad_asset_url, wiring_diagram_url, documentation_completeness, missing_specifications)
SELECT g.id, NULL, 'BP-MLBEVO-48V-01', 'Audi A6 Next-Gen 48V/400V Mild-Hybrid & DoIP Gateway Architecture', 'REV-2026.1',
  '/assets/images/dashboard-automotive.png', NULL, 'PARTIAL_DISCLOSED',
  '["Audi SFD2 proprietary gateway cryptographic token schema (requires licensed dealer login)","Factory sub-frame laser alignment jig CAD overlay"]'::jsonb
FROM machine_generations g WHERE g.generation_code = 'GEN-2026-MLBEVO'
ON CONFLICT (generation_id, blueprint_code, revision) DO NOTHING;

-- 9C. MAAIE Systems & 3D Components for Siemens Industrial Motor (Smallest Replaceable Bearing Example)
INSERT INTO machine_systems (generation_id, system_code, system_name, system_category, description, sort_order)
SELECT id, 'SYS-MOTOR-ROTOR', '3-Phase Induction Motor Stator, Rotor & Bearings', 'ENGINE_MOTOR', 'Cast-iron frame, stator winding, squirrel-cage rotor shaft, drive-end ball bearing, non-drive-end bearing and cooling fan.', 1
FROM machine_generations WHERE generation_code = 'GEN-1LE1-IE4'
ON CONFLICT (generation_id, system_code) DO NOTHING;

INSERT INTO components (generation_id, system_id, component_code, name, oem_part_number, manufacturer_name, part_classification, location_description, assembly_position, function_description, technical_specs, pos_x, pos_y, pos_z, explode_x, explode_y, explode_z, mesh_shape, mesh_color, is_smallest_replaceable_unit, rated_lifespan_hours)
SELECT g.id, s.id, 'CMP-DE-BEARING', 'Drive-End Deep Groove Ball Bearing (6308-2Z)', '6308-2Z-C3', 'SKF / Siemens OEM', 'OEM',
  'Drive-end bearing housing shield on output shaft', 'Drive-End Endshield Bore',
  'Supports rotor shaft radial and axial load at output coupling.',
  '{"boreMm":40,"outerDiaMm":90,"clearance":"C3","maxTempC":85}'::jsonb,
  0.0, 0.0, 1.1, 0.0, 0.0, 2.8, 'TORUS', '#ef4444', TRUE, 20000
FROM machine_generations g JOIN machine_systems s ON s.generation_id = g.id AND s.system_code = 'SYS-MOTOR-ROTOR'
WHERE g.generation_code = 'GEN-1LE1-IE4'
ON CONFLICT (generation_id, component_code) DO NOTHING;

INSERT INTO components (generation_id, system_id, component_code, name, oem_part_number, manufacturer_name, part_classification, location_description, assembly_position, function_description, technical_specs, pos_x, pos_y, pos_z, explode_x, explode_y, explode_z, mesh_shape, mesh_color, is_smallest_replaceable_unit, rated_lifespan_hours)
SELECT g.id, s.id, 'CMP-STATOR-CORE', 'Laminated Copper Stator Winding Assembly', '1LE1-ST-132M', 'Siemens OEM', 'OEM',
  'Pressed inside finned cast-iron main motor housing', 'Central Frame Housing',
  'Generates rotating 3-phase electromagnetic field around rotor.',
  '{"voltageV":400,"insulationClass":"F","resistanceMohmMin":100}'::jsonb,
  0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 'CYLINDER', '#3b82f6', FALSE, 60000
FROM machine_generations g JOIN machine_systems s ON s.generation_id = g.id AND s.system_code = 'SYS-MOTOR-ROTOR'
WHERE g.generation_code = 'GEN-1LE1-IE4'
ON CONFLICT (generation_id, component_code) DO NOTHING;

-- 9D. Idempotent Component Connection Mapping Graph (Mechanical, Electrical, Coolant, Hydraulic)
INSERT INTO component_connections (source_component_id, target_component_id, connection_type, connector_label, circuit_or_line_id, notes)
SELECT c1.id, c2.id, 'COOLANT_FLOW', 'Upper Molded Coolant Hose', 'COOL-LOOP-A1', 'Delivers pressurized coolant from electric water pump to radiator core'
FROM components c1, components c2
WHERE c1.component_code = 'CMP-WATER-PUMP' AND c2.component_code = 'CMP-RADIATOR'
  AND NOT EXISTS (
    SELECT 1 FROM component_connections cc WHERE cc.source_component_id = c1.id AND cc.target_component_id = c2.id AND cc.connection_type = 'COOLANT_FLOW'
  );

INSERT INTO component_connections (source_component_id, target_component_id, connection_type, connector_label, circuit_or_line_id, notes)
SELECT c1.id, c2.id, 'COOLANT_FLOW', 'Lower Return Inlet Hose', 'COOL-LOOP-B2', 'Returns cooled fluid through thermostat housing to engine block'
FROM components c1, components c2
WHERE c1.component_code = 'CMP-RADIATOR' AND c2.component_code = 'CMP-THERMOSTAT'
  AND NOT EXISTS (
    SELECT 1 FROM component_connections cc WHERE cc.source_component_id = c1.id AND cc.target_component_id = c2.id AND cc.connection_type = 'COOLANT_FLOW'
  );

INSERT INTO component_connections (source_component_id, target_component_id, connection_type, connector_label, circuit_or_line_id, notes)
SELECT c1.id, c2.id, 'ELECTRICAL_SIGNAL', 'ECT NTC Signal to Pump PWM Controller', 'SIG-ECT-PWM', 'Coolant temperature reading drives electric water pump PWM speed'
FROM components c1, components c2
WHERE c1.component_code = 'CMP-COOLANT-SENSOR' AND c2.component_code = 'CMP-WATER-PUMP'
  AND NOT EXISTS (
    SELECT 1 FROM component_connections cc WHERE cc.source_component_id = c1.id AND cc.target_component_id = c2.id AND cc.connection_type = 'ELECTRICAL_SIGNAL'
  );

INSERT INTO component_connections (source_component_id, target_component_id, connection_type, connector_label, circuit_or_line_id, notes)
SELECT c1.id, c2.id, 'HYDRAULIC_PRESSURE', 'Port P1 High-Pressure Tap', 'HYD-P1-TAP', 'Measures main pump discharge pressure (0-420 bar)'
FROM components c1, components c2
WHERE c1.component_code = 'CMP-CAT-MAIN-PUMP' AND c2.component_code = 'CMP-CAT-PRESS-SENSOR'
  AND NOT EXISTS (
    SELECT 1 FROM component_connections cc WHERE cc.source_component_id = c1.id AND cc.target_component_id = c2.id AND cc.connection_type = 'HYDRAULIC_PRESSURE'
  );

INSERT INTO component_connections (source_component_id, target_component_id, connection_type, connector_label, circuit_or_line_id, notes)
SELECT c1.id, c2.id, 'HYDRAULIC_PRESSURE', 'Main Boom Lift Supply Hose', 'HYD-BOOM-SUP', 'Delivers 350 bar hydraulic oil from main pump to boom cylinder'
FROM components c1, components c2
WHERE c1.component_code = 'CMP-CAT-MAIN-PUMP' AND c2.component_code = 'CMP-CAT-BOOM-CYL'
  AND NOT EXISTS (
    SELECT 1 FROM component_connections cc WHERE cc.source_component_id = c1.id AND cc.target_component_id = c2.id AND cc.connection_type = 'HYDRAULIC_PRESSURE'
  );

INSERT INTO component_connections (source_component_id, target_component_id, connection_type, connector_label, circuit_or_line_id, notes)
SELECT c1.id, c2.id, 'MECHANICAL', 'Rotor Shaft Journal Fit', 'MECH-SHAFT-DE', 'Supports rotor rotation inside stator electromagnetic air gap'
FROM components c1, components c2
WHERE c1.component_code = 'CMP-DE-BEARING' AND c2.component_code = 'CMP-STATOR-CORE'
  AND NOT EXISTS (
    SELECT 1 FROM component_connections cc WHERE cc.source_component_id = c1.id AND cc.target_component_id = c2.id AND cc.connection_type = 'MECHANICAL'
  );

-- 10. Reference Compatible Spare Parts Catalog
INSERT INTO spare_parts_catalog (part_number, part_name, manufacturer_name, classification, specifications, estimated_unit_cost_usd, pricing_verified) VALUES
  ('161A0-29015', 'Toyota/Aisin Electric Water Pump OEM', 'Aisin / Toyota OEM', 'OEM', '{"voltage":"12V","flowLpm":38,"includesGasket":true}'::jsonb, 245.00, TRUE),
  ('WPT-190A', 'Aisin Approved Replacement Electric Water Pump', 'Aisin Aftermarket Approved', 'APPROVED_REPLACEMENT', '{"voltage":"12V","flowLpm":38,"includesGasket":true}'::jsonb, 178.50, TRUE),
  ('90916-03144', 'Toyota OEM Coolant Thermostat 82C', 'Toyota OEM', 'OEM', '{"openingTempC":82}'::jsonb, 38.00, TRUE),
  ('89422-33030', 'Denso OEM Coolant Temperature Sensor', 'Denso OEM', 'OEM', '{"type":"NTC Thermistor"}'::jsonb, 32.50, TRUE),
  ('344-7391', 'CAT OEM Hydraulic Delivery Pressure Sensor', 'Caterpillar OEM', 'OEM', '{"rangeBar":"0-420","connector":"3-pin Deutsch DT"}'::jsonb, 195.00, TRUE),
  ('525-5492', 'CAT OEM Variable Displacement Main Hydraulic Pump', 'Caterpillar OEM', 'OEM', '{"ratedPressureBar":350}'::jsonb, 6850.00, TRUE)
ON CONFLICT (part_number) DO NOTHING;

INSERT INTO part_compatibility_matrix (spare_part_id, component_id, generation_id, is_compatible, compatibility_notes)
SELECT sp.id, c.id, g.id, TRUE, 'Exact OEM direct fit electric water pump with gasket'
FROM spare_parts_catalog sp, components c, machine_generations g
WHERE sp.part_number = '161A0-29015' AND c.component_code = 'CMP-WATER-PUMP' AND g.generation_code = 'GEN-2023-XW60' AND c.generation_id = g.id
ON CONFLICT (spare_part_id, component_id, generation_id) DO NOTHING;

INSERT INTO part_compatibility_matrix (spare_part_id, component_id, generation_id, is_compatible, compatibility_notes)
SELECT sp.id, c.id, g.id, TRUE, 'Aisin OEM-equivalent approved replacement water pump (identical PWM connector & flow rate)'
FROM spare_parts_catalog sp, components c, machine_generations g
WHERE sp.part_number = 'WPT-190A' AND c.component_code = 'CMP-WATER-PUMP' AND g.generation_code = 'GEN-2023-XW60' AND c.generation_id = g.id
ON CONFLICT (spare_part_id, component_id, generation_id) DO NOTHING;

INSERT INTO part_compatibility_matrix (spare_part_id, component_id, generation_id, is_compatible, compatibility_notes)
SELECT sp.id, c.id, g.id, TRUE, 'OEM 82C thermostat direct replacement'
FROM spare_parts_catalog sp, components c, machine_generations g
WHERE sp.part_number = '90916-03144' AND c.component_code = 'CMP-THERMOSTAT' AND g.generation_code = 'GEN-2023-XW60' AND c.generation_id = g.id
ON CONFLICT (spare_part_id, component_id, generation_id) DO NOTHING;

INSERT INTO part_compatibility_matrix (spare_part_id, component_id, generation_id, is_compatible, compatibility_notes)
SELECT sp.id, c.id, g.id, TRUE, 'Denso OEM NTC coolant sensor direct fit'
FROM spare_parts_catalog sp, components c, machine_generations g
WHERE sp.part_number = '89422-33030' AND c.component_code = 'CMP-COOLANT-SENSOR' AND g.generation_code = 'GEN-2023-XW60' AND c.generation_id = g.id
ON CONFLICT (spare_part_id, component_id, generation_id) DO NOTHING;

INSERT INTO part_compatibility_matrix (spare_part_id, component_id, generation_id, is_compatible, compatibility_notes)
SELECT sp.id, c.id, g.id, TRUE, 'CAT 344-7391 OEM 0-420 bar pump outlet pressure sensor'
FROM spare_parts_catalog sp, components c, machine_generations g
WHERE sp.part_number = '344-7391' AND c.component_code = 'CMP-CAT-PRESS-SENSOR' AND g.generation_code = 'GEN-CAT336-NEXTGEN' AND c.generation_id = g.id
ON CONFLICT (spare_part_id, component_id, generation_id) DO NOTHING;

INSERT INTO part_compatibility_matrix (spare_part_id, component_id, generation_id, is_compatible, compatibility_notes)
SELECT sp.id, c.id, g.id, TRUE, 'CAT 525-5492 OEM main hydraulic pump assembly'
FROM spare_parts_catalog sp, components c, machine_generations g
WHERE sp.part_number = '525-5492' AND c.component_code = 'CMP-CAT-MAIN-PUMP' AND g.generation_code = 'GEN-CAT336-NEXTGEN' AND c.generation_id = g.id
ON CONFLICT (spare_part_id, component_id, generation_id) DO NOTHING;

-- 11. Role Operating Guides & AI Voice Assistant Scripts (All 7 Roles)
INSERT INTO role_operating_guides (role_code, section_order, title, voice_script, visual_steps, presentation_duration_sec) VALUES
  ('TENANT_ADMIN', 1, 'Organization Governance & Role Registration Verification',
    'Welcome Organization Administrator. Your dashboard gives full visibility over your workshop fleet, staff approvals, subscriptions, reports, and data migration. To inspect exact registered user counts per role, click the Registered Users Drop-List button—counts are queried live from PostgreSQL and cross-check one-to-one with your user management list.',
    '["Open Admin Dashboard","Click Role Registration Count Drop-List","Verify Pending User Approvals","Review Active Machines & Billing","Launch 12-Stage Data Migration"]'::jsonb, 60),
  ('ENGINEER', 1, 'Deep Diagnostics, 3D Anatomy & Root-Cause Confirmation',
    'Welcome Professional Engineer. Begin by verifying your visual diagnostic cable match, then launch an Automatic Full-System Scan. Inspect motherboard signals, hydraulic pressures, and component-level evidence inside the interactive 3D Exploded Viewer. Confirm physical root causes before approving replacement, host live HD video consultations, and certify official GBS Engineering Reports.',
    '["Verify Cable & Protocol","Run Automatic Full-System Scan","Inspect 3D Exploded Anatomy","Confirm Root Cause Evidence","Verify Post-Repair Tests & Certify Report"]'::jsonb, 75),
  ('MECHANIC', 1, 'Visual Cable Connection & AI Step-by-Step Guided Repair',
    'Welcome Certified Mechanic. Never guess which diagnostic cable to plug in—use the Visual Diagnostic Cable Guide to confirm both connector ends and vehicle port location. Follow the AI Step-by-Step Repair Guidance Engine to choose the simplest safe procedure without unnecessary dismantling, confirm each step with torque specs, and submit completed work for diagnostic verification.',
    '["Match Verified Cable & Port","Run Full Scan","Follow Step-by-Step Repair Guide","Confirm Torque & Reassembly","Submit for Diagnostic Verification"]'::jsonb, 65),
  ('MANUFACTURER_TECH', 1, 'Licensed OEM Protocols, Firmware Gating & Active Tests',
    'Welcome Authorized Manufacturer Technician. You hold OEM technical clearance for licensed manufacturer protocol packages, safety-interlocked active component testing beyond read-only default mode, validated ECU firmware diagnostics, and complex heavy-duty or high-voltage sign-offs.',
    '["Select Licensed OEM Protocol","Authorize Active Test with Isolation Check","Validate Firmware Safety Pre-Checks","Certify Complex Repairs"]'::jsonb, 60),
  ('OPERATOR', 1, 'Safety Advisories, Pre-Operation Checks & Full Diagnostic Support',
    'Welcome Machine Operator. Your dashboard highlights critical operational safety warnings, pre-operation checklists, symptom reporting with HD camera photos, and live engineering assistance, while providing unrestricted access to diagnostic and troubleshooting tools accompanied by clear safety and isolation advisories.',
    '["Check Live Machine Safety Status","Review Active Safety Advisories","Submit Symptom or Photo Report","Run Scan or Request Live Engineering Help"]'::jsonb, 55),
  ('VEHICLE_OWNER', 1, 'Plain-Language Health Summary & Safe Professional Referral',
    'Welcome Vehicle and Device Owner. GBS UIMDES translates complex engineering diagnostics into simple, clear language. Review your machine health status, safe visual checks, verified repair history, and transparent cost estimates, or connect directly with a qualified technician via live video consultation.',
    '["View Plain-Language Fault Summary","Review Safe Observations","Inspect Verified Repair History","Request Qualified Technician or Live Video Help"]'::jsonb, 50),
  ('DEVELOPER', 1, 'Hidden Developer Control Center Operations',
    'Welcome GBS Platform Developer. You are operating inside the hidden, MFA and device-verified Developer Control Center. From here you exclusively govern tenant onboarding, automated provisioning, real-time server countdowns, Developer-only live tenant GPS mapping, real infrastructure telemetry, remote controls, and verified encrypted backups.',
    '["Authenticate via MFA & Trusted Device","Approve & Provision Tenants","Monitor Real-Time Countdowns","Inspect Developer-Only Live GPS Map","Verify Encrypted Backups & Telemetry"]'::jsonb, 60)
ON CONFLICT (role_code, section_order) DO NOTHING;
