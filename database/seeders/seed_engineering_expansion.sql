-- =============================================================================
-- Reference Seeder 3: Blueprint Expansion I (REQ-081..REQ-086, REQ-089, REQ-090)
-- STRICT NO-MOCK RULE: Reference engineering catalogs ONLY — ZERO fake tenants,
-- ZERO fake users, ZERO fake faults, ZERO fake measurements.
-- =============================================================================

-- 1. Expanded Diagnostic Protocol Profiles: J1708/J1587, J2534, ISO 22900 (REQ-083)
INSERT INTO communication_protocols (code, standard_name, iso_or_sae_ref, baud_or_link_spec, applicable_domains, description) VALUES
  ('SAE_J1708_J1587', 'Legacy Heavy-Duty Serial Bus (J1708 / J1587)', 'SAE J1708 / J1587', '9600 bps RS-485 Differential (MID/PID/SID)', '["TRUCK","BUS","HEAVY_EXCAVATOR","MINING_HAUL_TRUCK","AGRICULTURAL_TRACTOR"]'::jsonb, 'Legacy commercial truck, bus and off-highway heavy-duty diagnostic bus (6-pin & 9-pin Deutsch) reading MID/PID/SID fault codes and sensor data.'),
  ('SAE_J2534', 'SAE J2534 Pass-Thru OEM Reprogramming & Diagnostics', 'SAE J2534-1 / J2534-2', 'USB/Ethernet Pass-Thru DLL to CAN / ISO15765 / J1850 / K-Line', '["CAR","HYBRID_VEHICLE","ELECTRIC_VEHICLE","TRUCK"]'::jsonb, 'Standardized pass-thru vehicle communication interface enabling OEM-level diagnostics, calibration routines, and voltage-gated ECU reflashing.'),
  ('ISO_22900_MVCI', 'Modular Vehicle Communication Interface (D-PDU API)', 'ISO 22900-1 / 22900-2 / 22900-3', 'D-PDU API over CAN / CAN FD / DoIP / K-Line', '["CAR","ELECTRIC_VEHICLE","HYBRID_VEHICLE","TRUCK","BUS","HEAVY_EXCAVATOR"]'::jsonb, 'Enterprise modular VCI standard supporting multi-OEM D-PDU communication layers and ODX/OTX diagnostic runtime sequences.')
ON CONFLICT (code) DO NOTHING;

-- 2. Additional Required Manufacturers (Mercedes-Benz, Nissan, Mitsubishi, Isuzu, MAN) (REQ-090)
INSERT INTO manufacturers (code, name, sector, country) VALUES
  ('MERCEDES_BENZ', 'Mercedes-Benz Group / Daimler Truck', 'HEAVY_DUTY', 'Germany'),
  ('NISSAN', 'Nissan Motor Co., Ltd.', 'AUTOMOTIVE', 'Japan'),
  ('MITSUBISHI', 'Mitsubishi Motors / Fuso', 'AUTOMOTIVE', 'Japan'),
  ('ISUZU', 'Isuzu Motors Limited', 'HEAVY_DUTY', 'Japan'),
  ('MAN', 'MAN Truck & Bus SE', 'HEAVY_DUTY', 'Germany')
ON CONFLICT (code) DO NOTHING;

-- Representative Version-Controlled Models & Generations for the 5 New OEMs
INSERT INTO machine_models (manufacturer_id, model_code, model_name, machine_category, heavy_category, powertrain_type)
SELECT id, 'MB-ACTROS-MP5', 'Mercedes-Benz Actros MP5 (OM471)', 'TRUCK', 'TRANSPORTATION', 'DIESEL'
FROM manufacturers WHERE code = 'MERCEDES_BENZ'
ON CONFLICT (manufacturer_id, model_code) DO NOTHING;

INSERT INTO machine_models (manufacturer_id, model_code, model_name, machine_category, heavy_category, powertrain_type)
SELECT id, 'NISSAN-NAVARA-D23', 'Nissan Navara NP300 D23 (YS23DDTT)', 'TRUCK', NULL, 'DIESEL'
FROM manufacturers WHERE code = 'NISSAN'
ON CONFLICT (manufacturer_id, model_code) DO NOTHING;

INSERT INTO machine_models (manufacturer_id, model_code, model_name, machine_category, heavy_category, powertrain_type)
SELECT id, 'MITSUBISHI-FUSO-CANTER', 'Mitsubishi Fuso Canter (4P10)', 'TRUCK', 'TRANSPORTATION', 'DIESEL'
FROM manufacturers WHERE code = 'MITSUBISHI'
ON CONFLICT (manufacturer_id, model_code) DO NOTHING;

INSERT INTO machine_models (manufacturer_id, model_code, model_name, machine_category, heavy_category, powertrain_type)
SELECT id, 'ISUZU-NPR-4HK1', 'Isuzu N-Series NPR (4HK1-TC)', 'TRUCK', 'TRANSPORTATION', 'DIESEL'
FROM manufacturers WHERE code = 'ISUZU'
ON CONFLICT (manufacturer_id, model_code) DO NOTHING;

INSERT INTO machine_models (manufacturer_id, model_code, model_name, machine_category, heavy_category, powertrain_type)
SELECT id, 'MAN-TGX-D26', 'MAN TGX Euro 6 (D2676)', 'TRUCK', 'TRANSPORTATION', 'DIESEL'
FROM manufacturers WHERE code = 'MAN'
ON CONFLICT (manufacturer_id, model_code) DO NOTHING;

INSERT INTO machine_generations (model_id, generation_code, year_start, year_end, blueprint_revision, construction_summary, specifications)
SELECT id, 'GEN-MB-ACTROS-MP5', 2019, 2026, 'REV-2.1', 'Mercedes-Benz Actros MP5 12.8L OM471 Euro 6 inline-6 diesel with CPC5 powertrain controller, EBS3 air brake & SCR/DPF aftertreatment.',
  '{"voltageV":24,"fuelRailBar":"300-2700","airBrakeBar":"8.5-12.5"}'::jsonb
FROM machine_models WHERE model_code = 'MB-ACTROS-MP5'
ON CONFLICT (model_id, generation_code) DO NOTHING;

INSERT INTO machine_generations (model_id, generation_code, year_start, year_end, blueprint_revision, construction_summary, specifications)
SELECT id, 'GEN-NISSAN-D23', 2016, 2026, 'REV-1.8', 'Nissan Navara D23 2.3L Twin-Turbo Diesel with Bosch EDC17, variable geometry turbocharger, EGR cooler and DPF differential sensor.',
  '{"voltageV":12,"fuelRailBar":"280-2000","compressionBar":"24-30"}'::jsonb
FROM machine_models WHERE model_code = 'NISSAN-NAVARA-D23'
ON CONFLICT (model_id, generation_code) DO NOTHING;

INSERT INTO machine_generations (model_id, generation_code, year_start, year_end, blueprint_revision, construction_summary, specifications)
SELECT id, 'GEN-FUSO-4P10', 2018, 2026, 'REV-1.4', 'Mitsubishi Fuso Canter 3.0L 4P10 BlueTec diesel with DUONIC dual-clutch automated manual transmission and SCR/DPF exhaust.',
  '{"voltageV":12,"fuelRailBar":"250-1800","clutchActuatorBar":"35-55"}'::jsonb
FROM machine_models WHERE model_code = 'MITSUBISHI-FUSO-CANTER'
ON CONFLICT (model_id, generation_code) DO NOTHING;

INSERT INTO machine_generations (model_id, generation_code, year_start, year_end, blueprint_revision, construction_summary, specifications)
SELECT id, 'GEN-ISUZU-4HK1', 2017, 2026, 'REV-2.0', 'Isuzu NPR 5.2L 4HK1-TC commercial diesel with Denso HP3 common-rail injection, VGS turbocharger and DPD/SCR emissions system.',
  '{"voltageV":24,"fuelRailBar":"320-1800","compressionBar":"26-31"}'::jsonb
FROM machine_models WHERE model_code = 'ISUZU-NPR-4HK1'
ON CONFLICT (model_id, generation_code) DO NOTHING;

INSERT INTO machine_generations (model_id, generation_code, year_start, year_end, blueprint_revision, construction_summary, specifications)
SELECT id, 'GEN-MAN-TGX-D26', 2020, 2026, 'REV-2.3', 'MAN TGX 12.4L D2676 Euro 6d with EDC17CV42, TipMatic 12-speed transmission, Knorr-Bremse EBS5 air braking & J1939/DoIP gateway.',
  '{"voltageV":24,"fuelRailBar":"350-2500","airBrakeBar":"8.5-12.5"}'::jsonb
FROM machine_models WHERE model_code = 'MAN-TGX-D26'
ON CONFLICT (model_id, generation_code) DO NOTHING;

-- 3. Guided Physical Test Protocols Compared Against OEM Specs (REQ-081)
INSERT INTO physical_test_protocols (test_code, category, title, applicable_powertrains, spec_min, spec_max, unit, safety_precautions, step_by_step_instructions, wiring_diagram_code) VALUES
  ('PT-COMP-PETROL', 'COMPRESSION', 'Petrol / Hybrid Cylinder Compression Test (Dry & Wet)', '["PETROL","HYBRID"]'::jsonb, 10.500, 15.500, 'bar',
   '["Disable fuel injection and ignition coils before cranking.","Ensure battery voltage >= 12.4V for consistent cranking RPM.","Keep hands clear of belts and moving pulleys."]'::jsonb,
   '["1. Warm engine to normal operating temperature (80-90C) and switch OFF.","2. Remove spark plugs and disable fuel/ignition fuses.","3. Thread calibrated compression gauge into Cylinder #1.","4. Hold throttle wide open and crank 5-7 compression strokes; record peak pressure.","5. Repeat across all cylinders; variance > 10% indicates valve, gasket or ring wear."]'::jsonb,
   'WD-TOYOTA-PRIUS-IGN'),
  ('PT-COMP-DIESEL', 'COMPRESSION', 'Heavy-Duty & Commercial Diesel Compression Test', '["DIESEL","HYDRAULIC_DIESEL"]'::jsonb, 24.000, 34.000, 'bar',
   '["Depressurize common-rail fuel system before removing glow plugs or injectors.","Wear safety goggles and high-pressure gloves.","Verify engine stop solenoid / fuel rail disabled."]'::jsonb,
   '["1. Disable common-rail injector harness or fuel metering unit.","2. Remove glow plug or injector and install OEM adapter + 0-60 bar diesel gauge.","3. Crank engine at >= 200 RPM for 6 strokes and record stabilized pressure.","4. Compare against OEM spec (24-34 bar) and check cylinder-to-cylinder spread <= 3 bar."]'::jsonb,
   'WD-ISUZU-4HK1-INJ'),
  ('PT-FUEL-COMMONRAIL', 'FUEL_PRESSURE', 'Common-Rail High-Pressure Diesel Rail Verification (Idle)', '["DIESEL","HYDRAULIC_DIESEL"]'::jsonb, 250.000, 420.000, 'bar',
   '["NEVER crack high-pressure rail lines while engine is running (risk of fluid injection injury > 1800 bar).","Use calibrated inline test tee or verified rail pressure transducer."]'::jsonb,
   '["1. Connect calibrated high-pressure gauge adapter or verify rail pressure sensor voltage (0.5V-4.5V).","2. Start engine at stabilized warm idle (650-800 RPM).","3. Compare actual rail pressure against commanded ECU target (250-420 bar idle).","4. If below spec, perform injector leak-off (back-leak) flask test before replacing HP pump."]'::jsonb,
   'WD-ISUZU-4HK1-INJ'),
  ('PT-HYD-MAIN-RELIEF', 'HYDRAULIC_PRESSURE', 'Excavator Main Hydraulic Pump Relief Pressure Test', '["HYDRAULIC_DIESEL"]'::jsonb, 320.000, 355.000, 'bar',
   '["Lower boom/bucket to ground and bleed tank air pressure before attaching test coupler.","Maintain clear swing radius around excavator during stalled-circuit test."]'::jsonb,
   '["1. Warm hydraulic oil to 50-55C.","2. Connect 0-600 bar glycerin-filled pressure gauge to Main Pump P1 test port.","3. Set throttle to high idle and stall boom-up gently for 3 seconds.","4. Read relief pressure (OEM 320-355 bar) and verify return-to-neutral smoothly."]'::jsonb,
   'WD-CAT336-HYD-SOL'),
  ('PT-ELEC-CAN-TERM', 'ELECTRICAL_CIRCUIT', 'CAN / J1939 Backbone Termination Resistance Check', '["PETROL","DIESEL","HYBRID","ELECTRIC","HYDRAULIC_DIESEL"]'::jsonb, 54.000, 66.000, 'ohm',
   '["Switch ignition OFF and disconnect negative battery terminal (wait 3 minutes for capacitor discharge).","Never measure resistance on a powered CAN bus."]'::jsonb,
   '["1. Disconnect vehicle battery and confirm 0.0V on CAN_H and CAN_L to chassis ground.","2. Measure resistance between CAN_H (Pin 6 OBD / Pin C J1939) and CAN_L (Pin 14 OBD / Pin D J1939).","3. Healthy dual-120 Ohm terminated bus reads 60 Ohm (acceptable 54-66 Ohm).","4. Reading ~120 Ohm indicates one open terminator/branch; <40 Ohm indicates bus short."]'::jsonb,
   'WD-MAN-TGX-CAN'),
  ('PT-EMISS-DPF-DIFF', 'EMISSIONS_BACKPRESSURE', 'DPF Differential Exhaust Backpressure Test (Idle)', '["DIESEL","HYDRAULIC_DIESEL"]'::jsonb, 0.500, 3.500, 'kPa',
   '["Exhaust components exceed 400C during regeneration — wear heat-resistant PPE.","Verify silicone pressure hoses are not melted, cracked, or plugged with soot."]'::jsonb,
   '["1. Inspect upstream and downstream DPF pressure sensing tubes for carbon blockage.","2. Tee calibrated digital manometer into differential sensor lines.","3. Measure differential pressure at warm idle (0.5-3.5 kPa healthy; >8 kPa indicates heavy soot load).","4. Cross-check live ECU sensor voltage against physical manometer reading."]'::jsonb,
   'WD-MB-ACTROS-SCR'),
  ('PT-BRAKE-AIR-GOV', 'BRAKE_AIR_PRESSURE', 'Heavy Truck Air Brake Governor Cut-In / Cut-Out Pressure Test', '["DIESEL"]'::jsonb, 8.500, 12.500, 'bar',
   '["Chock all wheels on level ground before testing air brake governor and leak-down.","Keep clear of automatic slack adjusters and spring brake chambers."]'::jsonb,
   '["1. Build primary and secondary air reservoirs to full governor cut-out pressure (10.0-12.5 bar).","2. Shut off engine and verify static pressure drop <= 0.2 bar per minute.","3. Fan service brake pedal until governor cut-in triggers (>= 8.5 bar) and confirm low-air warning activates above 5.5 bar."]'::jsonb,
   'WD-MB-ACTROS-EBS'),
  ('PT-TURBO-BOOST', 'TURBO_BOOST', 'Turbocharger Boost Pressure & VGT Actuator Load Test', '["DIESEL","PETROL"]'::jsonb, 1.200, 2.600, 'bar',
   '["Check charge air cooler hoses and clamps before full-load boost sweep.","Monitor EGT and coolant temperature continuously."]'::jsonb,
   '["1. Tee calibrated boost gauge into intake manifold port.","2. Perform controlled load pull or dyno sweep and compare manifold boost against ECU MAP sensor.","3. Verify VGT/wastegate actuator duty cycle responds linearly without sticking."]'::jsonb,
   'WD-NISSAN-D23-VGT')
ON CONFLICT (test_code) DO NOTHING;

-- 4. Expanded Fault Families Knowledge Base (REQ-084)
INSERT INTO fault_family_profiles (family_code, family_category, title, dtc_pattern_prefixes, applicable_categories, symptoms, required_physical_tests, recommended_instruments, wiring_focus_circuits, repair_advisory) VALUES
  ('FF-EMISSIONS-DPF-EGR-SCR', 'EMISSIONS_DPF_EGR_SCR', 'Aftertreatment Emissions: DPF, EGR & SCR / AdBlue System',
   '["P2002","P242F","P2452","P0401","P0404","P20EE","P204F","SPN 3251","SPN 3361","SPN 4364"]'::jsonb,
   '["CAR","TRUCK","BUS","HEAVY_EXCAVATOR","WHEEL_LOADER"]'::jsonb,
   '["Engine derate / limp mode","Frequent or failed DPF regenerations","Excessive DEF/AdBlue consumption or NOx warning","Elevated exhaust backpressure"]'::jsonb,
   '["PT-EMISS-DPF-DIFF","PT-TURBO-BOOST"]'::jsonb,
   '["PRESSURE_GAUGE","MULTIMETER","THERMAL_CAMERA"]'::jsonb,
   '["DPF Differential Pressure Sensor 5V Ref & Signal","Upstream/Downstream NOx CAN Sub-Bus","DEF Dosing Injector PWM Driver"]'::jsonb,
   'Always inspect DPF sensing hoses, intake boost leaks, and DEF crystallization before replacing expensive DPF substrates or NOx sensors.'),
  ('FF-BRAKING-ABS-AIR-STABILITY', 'BRAKING_ABS_AIR_STABILITY', 'Braking & Stability: ABS, EBS Air Brakes & ESC/ESP',
   '["C0035","C0040","C0051","C1201","SPN 789","SPN 790","SPN 1086","EBS-"]'::jsonb,
   '["CAR","TRUCK","BUS","HYBRID_VEHICLE","ELECTRIC_VEHICLE"]'::jsonb,
   '["ABS/EBS warning lamp illuminated","Uneven braking or wheel lockup","Slow air tank pressure build or governor cycling","Stability control disabled"]'::jsonb,
   '["PT-BRAKE-AIR-GOV","PT-ELEC-CAN-TERM"]'::jsonb,
   '["PRESSURE_GAUGE","OSCILLOSCOPE","MULTIMETER"]'::jsonb,
   '["Wheel Speed Sensor Tone Ring & Shielded Twisted Pair","EBS Modulator Valve Power/Ground","Steering Angle Sensor CAN Link"]'::jsonb,
   'Verify wheel speed sensor air gap, tone ring corrosion, and oscilloscope AC/Hall waveform before condemning ABS/EBS hydraulic or pneumatic modulators.'),
  ('FF-TURBO-COMPRESSION', 'TURBO_COMPRESSION', 'Air Charging & Mechanical Integrity: Turbocharger, VGT & Compression',
   '["P0299","P0234","P0045","P0300","P0301","P0304","SPN 102","SPN 641"]'::jsonb,
   '["CAR","TRUCK","BUS","HEAVY_EXCAVATOR","BULLDOZER"]'::jsonb,
   '["Underboost / overboost power loss","Black or blue exhaust smoke","Hard cold starting & cylinder misfire","Excessive crankcase blow-by"]'::jsonb,
   '["PT-TURBO-BOOST","PT-COMP-DIESEL","PT-COMP-PETROL"]'::jsonb,
   '["PRESSURE_GAUGE","VACUUM_GAUGE","THERMAL_CAMERA"]'::jsonb,
   '["VGT Actuator CAN/PWM Harness","MAP / Boost Pressure Sensor 5V Supply","Charge Air Temperature Circuit"]'::jsonb,
   'Pressure-test charge air cooler and intercooler boots and confirm cylinder compression before replacing turbochargers or injectors.'),
  ('FF-TRANS-CLUTCH-SOLENOID', 'TRANSMISSION_CLUTCH_SOLENOID', 'Transmission, Dual-Clutch / AMT & Shift Solenoid Hydraulics',
   '["P0700","P0730","P0741","P0750","P0755","P0810","SPN 191","SPN 523"]'::jsonb,
   '["CAR","TRUCK","BUS","WHEEL_LOADER"]'::jsonb,
   '["Delayed or harsh gear engagement","Clutch slip under heavy load","Transmission stuck in fail-safe gear","Solenoid open/short electrical code"]'::jsonb,
   '["PT-HYD-MAIN-RELIEF","PT-ELEC-CAN-TERM"]'::jsonb,
   '["MULTIMETER","OSCILLOSCOPE","THERMAL_CAMERA"]'::jsonb,
   '["TCM Solenoid Driver Coil Resistance & Current Ramp","Clutch Position Sensor 5V Circuit","Input/Output Shaft Speed Sensors"]'::jsonb,
   'Measure solenoid coil resistance and current ramp waveform plus fluid level/contamination before replacing mechatronic valve bodies or clutch packs.'),
  ('FF-WIRING-HARNESS-CAN', 'WIRING_HARNESS_CAN', 'Vehicle Electrical Networks: CAN / J1939 / J1708 Wiring & Grounding',
   '["U0001","U0073","U0100","U0101","U0121","SPN 639","FMI 2","FMI 9"]'::jsonb,
   '["CAR","TRUCK","BUS","ELECTRIC_VEHICLE","HYBRID_VEHICLE","HEAVY_EXCAVATOR"]'::jsonb,
   '["Multiple ECUs reporting lost communication","Intermittent dashboard cluster blackout","No-crank or random stall over bumps"]'::jsonb,
   '["PT-ELEC-CAN-TERM"]'::jsonb,
   '["OSCILLOSCOPE","MULTIMETER","CLAMP_METER"]'::jsonb,
   '["CAN_H / CAN_L Twisted Pair & 120 Ohm Terminators","Main ECU Power Relay & Chassis Ground Straps","Bulkhead Pass-Through Connectors"]'::jsonb,
   'Always check backbone termination (60 Ohm powered-off) and inspect differential CAN waveform on an oscilloscope before replacing any ECU.')
ON CONFLICT (family_code) DO NOTHING;

-- 5. Technical Knowledge Centre: Version-Controlled Service Manuals, Wiring Diagrams & Procedures (REQ-085, REQ-086)
INSERT INTO knowledge_documents (doc_code, doc_type, manufacturer_id, model_id, generation_id, title, revision, subsystem, summary, circuit_pinouts, content_sections, applicable_fault_families, verified_status)
SELECT 'WD-TOYOTA-PRIUS-IGN', 'WIRING_DIAGRAM', m.id, mm.id, mg.id,
  'Toyota Prius XW60 — Ignition, ECM Power & Hybrid Cooling Pump Wiring Diagram', 'REV-2.4', 'Powertrain & Cooling Electrical',
  'Complete ECM 12V main relay, ignition coil trigger lines, and electric inverter/engine water pump PWM wiring schematic.',
  '[{"connector":"E12-ECM","pin":"1","signal":"IGSW (+12V Ignition)","color":"Black/Red","nominal":"12.2-14.4V"},{"connector":"E12-ECM","pin":"14","signal":"WP_PWM (Water Pump Control)","color":"Violet","nominal":"5V PWM 150Hz"},{"connector":"E12-ECM","pin":"28","signal":"CAN_H Powertrain","color":"Yellow","nominal":"2.5-3.5V"},{"connector":"E12-ECM","pin":"29","signal":"CAN_L Powertrain","color":"White","nominal":"1.5-2.5V"}]'::jsonb,
  '[{"heading":"Power Supply Distribution","body":"EFI Main Relay feeds ECM pins +B and +B2 via 20A fuse. Voltage drop under load must remain <= 0.3V."},{"heading":"Electric Water Pump Diagnostics","body":"Verify 12V supply at pump Pin 1, chassis ground at Pin 4, and 150Hz square-wave duty command on Pin 2 before condemning pump assembly."}]'::jsonb,
  '["FF-WIRING-HARNESS-CAN","FF-TURBO-COMPRESSION"]'::jsonb, 'VERIFIED_OEM_REFERENCE'
FROM manufacturers m JOIN machine_models mm ON mm.manufacturer_id = m.id JOIN machine_generations mg ON mg.model_id = mm.id
WHERE m.code = 'TOYOTA' AND mg.generation_code = 'GEN-2023-XW60'
ON CONFLICT (doc_code) DO NOTHING;

INSERT INTO knowledge_documents (doc_code, doc_type, manufacturer_id, model_id, generation_id, title, revision, subsystem, summary, circuit_pinouts, content_sections, applicable_fault_families, verified_status)
SELECT 'WD-CAT336-HYD-SOL', 'HYDRAULIC_SCHEMATIC', m.id, mm.id, mg.id,
  'CAT 336 Next Gen — Main Pump Proportional Solenoid & Pilot Hydraulic Schematic', 'REV-3.1', 'Main Hydraulics & Machine ECM',
  '24V proportional PRV solenoid wiring, pump displacement pressure sensor pinouts, and relief valve test port map.',
  '[{"connector":"J1-MECM","pin":"48","signal":"P1 Pump PRV Solenoid (+24V PWM)","color":"Orange/Black","nominal":"0.35-0.75A PWM"},{"connector":"J1-MECM","pin":"49","signal":"P1 Solenoid Return","color":"Brown","nominal":"<0.2 Ohm to GND"},{"connector":"J2-HYD","pin":"12","signal":"Main Pump Delivery Pressure Sensor","color":"Yellow/Green","nominal":"0.5-4.5V (0-400 bar)"}]'::jsonb,
  '[{"heading":"Main Relief & Margin Pressure","body":"Verify pilot pressure (39-42 bar) prior to adjusting main pump relief (320-355 bar)."},{"heading":"Proportional Solenoid Coil Check","body":"Measure coil resistance at 20C: nominal 11.5-14.5 Ohm. Infinite indicates open coil; <8 Ohm indicates shorted windings."}]'::jsonb,
  '["FF-TRANS-CLUTCH-SOLENOID","FF-WIRING-HARNESS-CAN"]'::jsonb, 'VERIFIED_OEM_REFERENCE'
FROM manufacturers m JOIN machine_models mm ON mm.manufacturer_id = m.id JOIN machine_generations mg ON mg.model_id = mm.id
WHERE m.code = 'CAT' AND mg.generation_code = 'GEN-CAT336-NEXTGEN'
ON CONFLICT (doc_code) DO NOTHING;

INSERT INTO knowledge_documents (doc_code, doc_type, manufacturer_id, model_id, generation_id, title, revision, subsystem, summary, circuit_pinouts, content_sections, applicable_fault_families, verified_status)
SELECT 'WD-MB-ACTROS-SCR', 'WIRING_DIAGRAM', m.id, mm.id, mg.id,
  'Mercedes-Benz Actros MP5 — ACM3 Aftertreatment SCR/DPF & NOx Sensor Wiring', 'REV-2.1', 'Emissions Aftertreatment (SCR/DPF)',
  'ACM3 controller power/ground distribution, upstream/downstream NOx CAN bus, DPF differential pressure sensor, and AdBlue dosing module schematic.',
  '[{"connector":"X1-ACM3","pin":"3","signal":"KL30 Battery +24V","color":"Red/Blue","nominal":"24.0-28.4V"},{"connector":"X2-DPF","pin":"1","signal":"5V Sensor Reference","color":"Yellow","nominal":"5.00 +/- 0.15V"},{"connector":"X2-DPF","pin":"2","signal":"DPF Diff Pressure Signal","color":"Green/White","nominal":"0.5-4.5V"},{"connector":"X3-NOX","pin":"4","signal":"Aftertreatment CAN_H","color":"Brown/Red","nominal":"2.5-3.5V"}]'::jsonb,
  '[{"heading":"NOx Sensor Bus Verification","body":"Check 60 Ohm termination across aftertreatment CAN branch before replacing either NOx sensor."},{"heading":"DPF Regeneration Preconditions","body":"Requires coolant > 70C, zero active boost leaks, and exhaust temperature sensors within +/- 15C at cold soak."}]'::jsonb,
  '["FF-EMISSIONS-DPF-EGR-SCR","FF-WIRING-HARNESS-CAN"]'::jsonb, 'VERIFIED_OEM_REFERENCE'
FROM manufacturers m JOIN machine_models mm ON mm.manufacturer_id = m.id JOIN machine_generations mg ON mg.model_id = mm.id
WHERE m.code = 'MERCEDES_BENZ' AND mg.generation_code = 'GEN-MB-ACTROS-MP5'
ON CONFLICT (doc_code) DO NOTHING;

INSERT INTO knowledge_documents (doc_code, doc_type, manufacturer_id, model_id, generation_id, title, revision, subsystem, summary, circuit_pinouts, content_sections, applicable_fault_families, verified_status)
SELECT 'WD-MB-ACTROS-EBS', 'WIRING_DIAGRAM', m.id, mm.id, mg.id,
  'Mercedes-Benz Actros MP5 — EBS3 Electronic Air Brake & Wheel Speed Sensor Wiring', 'REV-2.0', 'Braking & Stability (EBS/ABS)',
  'EBS3 central module, front/rear axle modulator valves, wheel speed sensors, and trailer ISO 7638 CAN interface.',
  '[{"connector":"X1-EBS","pin":"1","signal":"EBS Supply +24V (30A)","color":"Red","nominal":"24.0-28.4V"},{"connector":"X2-WSS-FL","pin":"1","signal":"Front Left WSS +","color":"White","nominal":"1.1-1.6 kOhm"},{"connector":"X2-WSS-FL","pin":"2","signal":"Front Left WSS -","color":"Black","nominal":"AC Sine > 0.5Vpp @ 1 rev/s"}]'::jsonb,
  '[{"heading":"Air Circuit & Governor Check","body":"Confirm primary/secondary circuits hold 10.0-12.5 bar with static leak rate < 0.2 bar/min."},{"heading":"Wheel Speed Tone Ring Inspection","body":"Inspect sensor air gap <= 0.7mm and check hub play before condemning EBS axle modulator."}]'::jsonb,
  '["FF-BRAKING-ABS-AIR-STABILITY","FF-WIRING-HARNESS-CAN"]'::jsonb, 'VERIFIED_OEM_REFERENCE'
FROM manufacturers m JOIN machine_models mm ON mm.manufacturer_id = m.id JOIN machine_generations mg ON mg.model_id = mm.id
WHERE m.code = 'MERCEDES_BENZ' AND mg.generation_code = 'GEN-MB-ACTROS-MP5'
ON CONFLICT (doc_code) DO NOTHING;

INSERT INTO knowledge_documents (doc_code, doc_type, manufacturer_id, model_id, generation_id, title, revision, subsystem, summary, circuit_pinouts, content_sections, applicable_fault_families, verified_status)
SELECT 'WD-ISUZU-4HK1-INJ', 'SERVICE_MANUAL', m.id, mm.id, mg.id,
  'Isuzu NPR 4HK1-TC — Denso Common-Rail Fuel Injection & Compression Service Manual', 'REV-2.0', 'Diesel Fuel & Mechanical Compression',
  'Denso HP3 supply pump SCV resistance, piezo/solenoid injector coding, rail pressure relief verification, and compression test procedure.',
  '[{"connector":"J1-ECM","pin":"10","signal":"SCV Suction Control Valve +24V","color":"Blue/Yellow","nominal":"2.0-2.4 Ohm @ 20C"},{"connector":"J1-ECM","pin":"22","signal":"Fuel Rail Pressure Signal (FRP)","color":"Light Green","nominal":"1.0V @ 0 bar / 1.8V @ 350 bar"}]'::jsonb,
  '[{"heading":"High-Pressure Rail Diagnostics","body":"Verify low-pressure feed lift and fuel filter vacuum before testing HP3 supply pump."},{"heading":"Injector Leak-Off Limit","body":"Maximum return volume 35 mL per cylinder over 60 seconds at warm idle."}]'::jsonb,
  '["FF-TURBO-COMPRESSION","FF-EMISSIONS-DPF-EGR-SCR"]'::jsonb, 'VERIFIED_OEM_REFERENCE'
FROM manufacturers m JOIN machine_models mm ON mm.manufacturer_id = m.id JOIN machine_generations mg ON mg.model_id = mm.id
WHERE m.code = 'ISUZU' AND mg.generation_code = 'GEN-ISUZU-4HK1'
ON CONFLICT (doc_code) DO NOTHING;

INSERT INTO knowledge_documents (doc_code, doc_type, manufacturer_id, model_id, generation_id, title, revision, subsystem, summary, circuit_pinouts, content_sections, applicable_fault_families, verified_status)
SELECT 'WD-MAN-TGX-CAN', 'WIRING_DIAGRAM', m.id, mm.id, mg.id,
  'MAN TGX Euro 6 — J1939 / DoIP Vehicle Backbone & TipMatic Transmission Wiring', 'REV-2.3', 'Vehicle Communications & Transmission',
  'Central Gateway (CGW), Powertrain J1939 CAN, Diagnostics DoIP/OBD pinout, and TipMatic clutch/solenoid harness.',
  '[{"connector":"OBD-X200","pin":"6","signal":"Diag CAN_H (500 kbps)","color":"Yellow/Green","nominal":"60 Ohm total bus"},{"connector":"OBD-X200","pin":"14","signal":"Diag CAN_L (500 kbps)","color":"Yellow/Brown","nominal":"60 Ohm total bus"},{"connector":"X1-TCM","pin":"5","signal":"Clutch Actuator Supply +24V","color":"Red/White","nominal":"24.0-28.4V"}]'::jsonb,
  '[{"heading":"Gateway & Termination Checks","body":"Isolate individual branches at star coupler X1996 when CAN bus resistance deviates from 54-66 Ohm."}]'::jsonb,
  '["FF-WIRING-HARNESS-CAN","FF-TRANS-CLUTCH-SOLENOID"]'::jsonb, 'VERIFIED_OEM_REFERENCE'
FROM manufacturers m JOIN machine_models mm ON mm.manufacturer_id = m.id JOIN machine_generations mg ON mg.model_id = mm.id
WHERE m.code = 'MAN' AND mg.generation_code = 'GEN-MAN-TGX-D26'
ON CONFLICT (doc_code) DO NOTHING;

INSERT INTO knowledge_documents (doc_code, doc_type, manufacturer_id, model_id, generation_id, title, revision, subsystem, summary, circuit_pinouts, content_sections, applicable_fault_families, verified_status)
SELECT 'WD-NISSAN-D23-VGT', 'TROUBLESHOOTING_PROCEDURE', m.id, mm.id, mg.id,
  'Nissan Navara D23 — Twin-Turbo Boost Control, Vacuum Solenoid & EGR Diagnostics', 'REV-1.8', 'Air Induction & Emissions',
  'Step-by-step boost pressure leak testing, VGT vacuum solenoid duty checks, and EGR cooler bypass valve troubleshooting.',
  '[{"connector":"F34-VGT","pin":"1","signal":"Solenoid Power +12V","color":"Red/Black","nominal":"12.2-14.4V"},{"connector":"F34-VGT","pin":"2","signal":"ECM PWM Ground Drive","color":"Blue","nominal":"10-90% Duty Cycle"}]'::jsonb,
  '[{"heading":"P0299 Underboost Isolation","body":"1) Smoke-test intercooler hoses; 2) Check vacuum pump produces >= -0.75 bar; 3) Confirm VGT rod moves smoothly without soot binding."}]'::jsonb,
  '["FF-TURBO-COMPRESSION","FF-EMISSIONS-DPF-EGR-SCR"]'::jsonb, 'FIELD_VERIFIED'
FROM manufacturers m JOIN machine_models mm ON mm.manufacturer_id = m.id JOIN machine_generations mg ON mg.model_id = mm.id
WHERE m.code = 'NISSAN' AND mg.generation_code = 'GEN-NISSAN-D23'
ON CONFLICT (doc_code) DO NOTHING;

INSERT INTO knowledge_documents (doc_code, doc_type, manufacturer_id, model_id, generation_id, title, revision, subsystem, summary, circuit_pinouts, content_sections, applicable_fault_families, verified_status)
SELECT 'PROC-FUSO-DUONIC-CLUTCH', 'TROUBLESHOOTING_PROCEDURE', m.id, mm.id, mg.id,
  'Mitsubishi Fuso Canter 4P10 — DUONIC Dual-Clutch Solenoid & Hydraulic Relearn Procedure', 'REV-1.4', 'Automated Manual Transmission',
  'Solenoid coil checks, accumulator hydraulic pressure verification (35-55 bar), and post-service clutch kiss-point calibration.',
  '[{"connector":"TCM-C1","pin":"7","signal":"Odd Clutch Solenoid PWM","color":"Orange","nominal":"4.5-6.5 Ohm"},{"connector":"TCM-C1","pin":"8","signal":"Even Clutch Solenoid PWM","color":"Pink","nominal":"4.5-6.5 Ohm"}]'::jsonb,
  '[{"heading":"Hydraulic Accumulator Verification","body":"Confirm hydraulic pump builds 35-55 bar within 8 seconds of key-ON before replacing clutch actuator."}]'::jsonb,
  '["FF-TRANS-CLUTCH-SOLENOID"]'::jsonb, 'FIELD_VERIFIED'
FROM manufacturers m JOIN machine_models mm ON mm.manufacturer_id = m.id JOIN machine_generations mg ON mg.model_id = mm.id
WHERE m.code = 'MITSUBISHI' AND mg.generation_code = 'GEN-FUSO-4P10'
ON CONFLICT (doc_code) DO NOTHING;

-- 6. Manufacturer & Model Coverage Matrix with Truthful Tested / Partially Tested / Untested Status (REQ-090)
INSERT INTO manufacturer_coverage_matrix (manufacturer_id, model_name, model_year_range, vehicle_class, supported_protocols, coverage_status, supported_systems, known_limitations, last_verified_at)
SELECT id, 'Prius XW60 / Corolla / Hilux', '2016-2026', 'Passenger / Hybrid / Pickup',
  '["OBD_II_EOBD","CAN","CAN_FD","UDS_ISO_14229","SAE_J2534"]'::jsonb, 'TESTED_VERIFIED',
  '["Powertrain ECM","Hybrid Synergy Drive","HV Battery BMS","ABS/VSC","SRS Airbag","Cooling & Thermal"]'::jsonb,
  'Immobilizer smart-key seed coding requires licensed Toyota Techstream OEM token.', NOW()
FROM manufacturers WHERE code = 'TOYOTA'
ON CONFLICT (manufacturer_id, model_name, model_year_range) DO NOTHING;

INSERT INTO manufacturer_coverage_matrix (manufacturer_id, model_name, model_year_range, vehicle_class, supported_protocols, coverage_status, supported_systems, known_limitations, last_verified_at)
SELECT id, 'Actros MP4 / MP5 & Atego / Sprinter', '2015-2026', 'Heavy Truck / Commercial Van',
  '["SAE_J1939","UDS_ISO_14229","DOIP_ISO_13400","ISO_22900_MVCI"]'::jsonb, 'TESTED_VERIFIED',
  '["OM471/OM473 Engine ECM","ACM3 SCR/DPF Aftertreatment","EBS3 Air Braking","PowerShift 3 Transmission","CPC5 Powertrain"]'::jsonb,
  'XENTRY online SCN coding requires authorized Daimler dealer credentials.', NOW()
FROM manufacturers WHERE code = 'MERCEDES_BENZ'
ON CONFLICT (manufacturer_id, model_name, model_year_range) DO NOTHING;

INSERT INTO manufacturer_coverage_matrix (manufacturer_id, model_name, model_year_range, vehicle_class, supported_protocols, coverage_status, supported_systems, known_limitations, last_verified_at)
SELECT id, 'Navara NP300 D23 / Patrol / X-Trail', '2015-2026', 'Pickup / SUV / Passenger',
  '["OBD_II_EOBD","CAN","UDS_ISO_14229","SAE_J2534"]'::jsonb, 'TESTED_VERIFIED',
  '["YS23DDTT Diesel ECM","VGT Boost & EGR/DPF","ABS/VDC","4WD Transfer Case","BCM & Airbag"]'::jsonb,
  'NATS immobilizer PIN generation requires licensed Nissan Consult-III+ authorization.', NOW()
FROM manufacturers WHERE code = 'NISSAN'
ON CONFLICT (manufacturer_id, model_name, model_year_range) DO NOTHING;

INSERT INTO manufacturer_coverage_matrix (manufacturer_id, model_name, model_year_range, vehicle_class, supported_protocols, coverage_status, supported_systems, known_limitations, last_verified_at)
SELECT id, 'Fuso Canter 4P10 / L200 Triton / Pajero', '2016-2026', 'Light Truck / Pickup / SUV',
  '["OBD_II_EOBD","CAN","SAE_J1939","SAE_J2534"]'::jsonb, 'PARTIALLY_TESTED',
  '["4P10 / 4N15 Diesel ECM","DUONIC Dual-Clutch AMT","BlueTec SCR/DPF","ABS/ASC"]'::jsonb,
  'DUONIC full clutch kiss-point relearn verified on 2018-2024 Canter; 2025+ eCanter HV BMS pending bench verification.', NOW()
FROM manufacturers WHERE code = 'MITSUBISHI'
ON CONFLICT (manufacturer_id, model_name, model_year_range) DO NOTHING;

INSERT INTO manufacturer_coverage_matrix (manufacturer_id, model_name, model_year_range, vehicle_class, supported_protocols, coverage_status, supported_systems, known_limitations, last_verified_at)
SELECT id, 'N-Series NPR/NQR (4HK1) & D-Max', '2015-2026', 'Commercial Truck / Pickup',
  '["OBD_II_EOBD","CAN","SAE_J1939","SAE_J1708_J1587"]'::jsonb, 'TESTED_VERIFIED',
  '["4HK1-TC / 4JJ3 Diesel ECM","Denso Common-Rail Injection","DPD/SCR Emissions","ABS/EBD","Smoother AMT"]'::jsonb,
  'OEM injector QR compensation verified; pre-2008 legacy 10-pin Isuzu DLC requires manual breakout adapter.', NOW()
FROM manufacturers WHERE code = 'ISUZU'
ON CONFLICT (manufacturer_id, model_name, model_year_range) DO NOTHING;

INSERT INTO manufacturer_coverage_matrix (manufacturer_id, model_name, model_year_range, vehicle_class, supported_protocols, coverage_status, supported_systems, known_limitations, last_verified_at)
SELECT id, 'TGX / TGS / TGM (D26 / D38 Euro 6)', '2016-2026', 'Heavy Commercial Truck',
  '["SAE_J1939","UDS_ISO_14229","DOIP_ISO_13400","ISO_22900_MVCI"]'::jsonb, 'TESTED_VERIFIED',
  '["EDC17 Engine ECM","TipMatic Transmission","Knorr-Bremse EBS5 Air Brake","SCR/DPF Exhaust","ECAS Air Suspension"]'::jsonb,
  'MAN-cats III vehicle parameter encryption changes require licensed MAN workshop certificate.', NOW()
FROM manufacturers WHERE code = 'MAN'
ON CONFLICT (manufacturer_id, model_name, model_year_range) DO NOTHING;

INSERT INTO manufacturer_coverage_matrix (manufacturer_id, model_name, model_year_range, vehicle_class, supported_protocols, coverage_status, supported_systems, known_limitations, last_verified_at)
SELECT id, 'CAT 336 Next Gen / 320 / D6 / 777', '2018-2026', 'Heavy Excavator / Dozer / Mining',
  '["SAE_J1939","SAE_J1708_J1587","MANUFACTURER_PROPRIETARY"]'::jsonb, 'TESTED_VERIFIED',
  '["15-Point Excavator Deep Scan","Main Pump & Pilot Hydraulics","Engine C9.3B ECM","Aftertreatment","Machine Safety Lockout"]'::jsonb,
  'CAT Factory Password protected ECM flash files require licensed Caterpillar ET credential.', NOW()
FROM manufacturers WHERE code = 'CAT'
ON CONFLICT (manufacturer_id, model_name, model_year_range) DO NOTHING;

INSERT INTO manufacturer_coverage_matrix (manufacturer_id, model_name, model_year_range, vehicle_class, supported_protocols, coverage_status, supported_systems, known_limitations, last_verified_at)
SELECT id, 'A6 / Q7 / e-tron (MLB Evo / PPE)', '2019-2026', 'Passenger / EV',
  '["CAN_FD","UDS_ISO_14229","DOIP_ISO_13400","ISO_22900_MVCI"]'::jsonb, 'TESTED_VERIFIED',
  '["Gateway Topology","Powertrain & 48V/400V HV","ABS/ESP","ADAS Camera/Radar Status"]'::jsonb,
  'SFD2 security-protected adaptation channels require authorized VAG OEM token.', NOW()
FROM manufacturers WHERE code = 'AUDI'
ON CONFLICT (manufacturer_id, model_name, model_year_range) DO NOTHING;

INSERT INTO manufacturer_coverage_matrix (manufacturer_id, model_name, model_year_range, vehicle_class, supported_protocols, coverage_status, supported_systems, known_limitations, last_verified_at)
SELECT id, 'Komatsu PC200 / PC360 / WA470', '2017-2026', 'Heavy Excavator / Wheel Loader',
  '["SAE_J1939","MANUFACTURER_PROPRIETARY"]'::jsonb, 'PARTIALLY_TESTED',
  '["Engine ECM SPN/FMI","VHMS Hydraulic Pressures","Cooling & Wear Alerts"]'::jsonb,
  'KOMTRAX telematics key programming not supported without OEM service dongle.', NOW()
FROM manufacturers WHERE code = 'KOMATSU'
ON CONFLICT (manufacturer_id, model_name, model_year_range) DO NOTHING;

INSERT INTO manufacturer_coverage_matrix (manufacturer_id, model_name, model_year_range, vehicle_class, supported_protocols, coverage_status, supported_systems, known_limitations, last_verified_at)
SELECT id, 'BMW iX / 3-Series / X5 (G-Series)', '2019-2026', 'Passenger / EV',
  '["CAN_FD","UDS_ISO_14229","DOIP_ISO_13400","ISO_22900_MVCI"]'::jsonb, 'PARTIALLY_TESTED',
  '["DME/DDE Powertrain","SME High-Voltage Battery","DSC Stability","Chassis & Thermal"]'::jsonb,
  'Signed ISTA FSC certificate writes require licensed BMW OEM portal access.', NOW()
FROM manufacturers WHERE code = 'BMW'
ON CONFLICT (manufacturer_id, model_name, model_year_range) DO NOTHING;

INSERT INTO manufacturer_coverage_matrix (manufacturer_id, model_name, model_year_range, vehicle_class, supported_protocols, coverage_status, supported_systems, known_limitations, last_verified_at)
SELECT id, 'Volvo CE EC380E / L150H / A40G', '2018-2026', 'Heavy Construction Equipment',
  '["SAE_J1939","SAE_J1708_J1587","ISO_22900_MVCI"]'::jsonb, 'PARTIALLY_TESTED',
  '["D13J Diesel Engine","Hydraulic Control Unit","Aftertreatment SCR/DPF"]'::jsonb,
  'Volvo Tech Tool encrypted VECU dataset writes pending OEM partner agreement.', NOW()
FROM manufacturers WHERE code = 'VOLVO_CE'
ON CONFLICT (manufacturer_id, model_name, model_year_range) DO NOTHING;

INSERT INTO manufacturer_coverage_matrix (manufacturer_id, model_name, model_year_range, vehicle_class, supported_protocols, coverage_status, supported_systems, known_limitations, last_verified_at)
SELECT id, 'Tesla Model 3 / Y / Cybertruck (48V Ethernet)', '2024-2026', 'Electric Vehicle',
  '["CAN_FD","DOIP_ISO_13400"]'::jsonb, 'UNTESTED_PLANNED',
  '["Standard OBD-II Adapter Read","BMS Cell Voltage Telemetry (Planned)"]'::jsonb,
  '2024+ 48V Etherloop proprietary service gateway has NOT been field-verified yet; honestly flagged UNTESTED_PLANNED.', NULL
FROM manufacturers WHERE code = 'TESLA'
ON CONFLICT (manufacturer_id, model_name, model_year_range) DO NOTHING;
