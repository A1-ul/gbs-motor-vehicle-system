'use strict';

/**
 * GBS UIMDES — Genuine SAE J1979 OBD-II / ELM327 / ISO-TP / SAE J2012 / SAE J1939 Heavy-Duty Protocol Parser
 * Decodes real raw hexadecimal frames from USB/Bluetooth/Wi-Fi ELM327, CAN, J1939 & J2534 adapters,
 * and provides comprehensive fault intelligence + step-by-step fix guidance for light vehicles,
 * heavy-duty trucks, excavators, industrial machinery, and hybrid/EV systems.
 * Zero simulated/mock frames — strictly parses actual bytes returned by a vehicle/machine ECU.
 */

const DTC_PREFIX_MAP = ['P', 'C', 'B', 'U'];

const DTC_KNOWLEDGE_CATALOG = {
  // === STANDARD POWERTRAIN / ENGINE / AIR / FUEL / COOLING ===
  P0087: {
    subsystem: 'Common-Rail Fuel Injection',
    severity: 'HIGH',
    title: 'Fuel Rail / System Pressure Too Low',
    check: 'Inspect primary/secondary fuel filters for clogging, check low-pressure lift pump delivery (4–6 bar), test fuel rail pressure sensor (FRP) 5V ref, and run injector back-leakage test.',
    safety: 'NEVER crack high-pressure common-rail fuel lines while engine is running (>250–2000 bar injection injury hazard). Wait 5 minutes after key-off and verify 0 bar via live scanner.',
    rootCauses: ['Plugged primary/secondary diesel fuel filter or water separator', 'Weak low-pressure transfer/lift pump or air ingress on suction line', 'Excessive injector return back-leakage or sticking pressure relief valve (PRV)', 'Faulty high-pressure pump suction control valve (SCV/IMV) or rail sensor drift'],
    tools: ['Common-Rail Diagnostic Scanner', 'Low-Pressure Fuel Gauge (0–10 bar)', 'Injector Leak-Off Bottle Kit', 'Digital Multimeter'],
    partsToInspect: ['Primary & Secondary Fuel Filters', 'Suction Control Valve (SCV/IMV)', 'Fuel Rail Pressure Relief Valve', 'High-Pressure Injectors'],
    fixSteps: [
      'Confirm zero high-pressure rail residual pressure on live telemetry before touching any fuel fitting.',
      'Drain water separator and inspect/replace primary and secondary fuel filters; inspect for metallic shavings.',
      'Measure low-pressure lift pump feed pressure during cranking and idle (nominal 3.5–6.0 bar) and inspect suction lines for air leaks.',
      'Perform injector return back-leakage test; any injector exceeding OEM return rate requires overhaul or replacement.',
      'Verify SCV/IMV coil resistance and PWM drive signal; bleed air thoroughly, clear DTC with snapshot, and load-test rail pressure vs target.'
    ]
  },
  P0088: {
    subsystem: 'Common-Rail Fuel Injection',
    severity: 'CRITICAL',
    title: 'Fuel Rail / System Pressure Too High',
    check: 'Check fuel pressure regulator (IMV/SCV) stuck open, blocked fuel return line to tank, or shorted fuel rail pressure sensor.',
    safety: 'CRITICAL HIGH-PRESSURE FUEL HAZARD: Stop engine safely if knocking or fuel mist is present. Depressurize rail before servicing.',
    rootCauses: ['Stuck-open fuel metering / suction control valve (SCV)', 'Kinked or obstructed fuel return line to tank', 'Fuel rail pressure sensor shorted high to 5V reference'],
    tools: ['Diagnostic Scanner', 'Digital Multimeter', 'Fuel Return Flow Meter'],
    partsToInspect: ['Fuel Pressure Regulator / Metering Valve', 'Fuel Rail Pressure Sensor', 'Fuel Return Line'],
    fixSteps: [
      'Key-on engine-off: compare rail pressure sensor reading to atmospheric (~0 bar); if >50 bar with engine off, inspect sensor/wiring.',
      'Check fuel return line back to tank for kinks, collapsed hoses, or blocked cooler.',
      'Test metering solenoid resistance and command duty cycle via active test; clean or replace sticking valve.',
      'Re-prime fuel system and verify actual vs commanded rail pressure across idle and 2000 RPM.'
    ]
  },
  P0101: {
    subsystem: 'Intake & Air Metering',
    severity: 'MEDIUM',
    title: 'Mass Air Flow (MAF) Circuit Range/Performance',
    check: 'Inspect MAF sensor connector, clean hot-wire element, check air filter and intake boot/intercooler piping for leaks.',
    safety: 'Turn ignition off before unplugging MAF sensor; use only dedicated MAF cleaner (never brake cleaner).',
    rootCauses: ['Contaminated MAF hot-wire element or oiled/clogged air filter', 'Post-MAF intake boot split or charge-air hose leak', 'Corroded MAF connector pins or weak 12V/5V reference supply'],
    tools: ['OBD/J1939 Scanner', 'Smoke Leak Tester', 'MAF Sensor Cleaner', 'Digital Multimeter'],
    partsToInspect: ['Air Filter Element', 'MAF Sensor & Harness', 'Intake Boot / Intercooler Hoses'],
    fixSteps: [
      'Inspect air filter box and intake ducts after the MAF sensor for cracks, loose clamps, or unmetered air leaks.',
      'Check MAF supply voltage, ground (<0.1V drop), and live g/s reading at warm idle.',
      'Clean hot-wire sensing element carefully with MAF cleaner and allow full air-dry before reinstalling.',
      'Smoke-test intake tract if trims remain out of spec; re-scan live MAF g/s vs calculated engine load.'
    ]
  },
  P0117: {
    subsystem: 'Engine Cooling System',
    severity: 'HIGH',
    title: 'Engine Coolant Temperature (ECT) Sensor Circuit Low',
    check: 'Inspect ECT harness for short to ground, test sensor NTC resistance at ambient/warm temp, and check coolant level.',
    safety: 'Allow engine to cool below 35°C before opening coolant cap or removing ECT sensor.',
    rootCauses: ['ECT signal wire chafed/shorted to chassis ground', 'Failed ECT thermistor internally shorted', 'Genuine severe overheating condition'],
    tools: ['Infrared Thermometer', 'Digital Multimeter', 'Diagnostic Scanner'],
    partsToInspect: ['ECT Sensor', 'ECT 2-Pin Harness Connector', 'Thermostat & Radiator'],
    fixSteps: [
      'Compare live scanner ECT reading against an infrared thermometer reading at the thermostat housing.',
      'Unplug ECT connector with key on: if reading jumps to -40°C, the sensor itself is internally shorted; if it stays >130°C, trace signal wire for short to ground.',
      'Replace verified faulty ECT sensor or repair chafed wire insulation and re-seal loom.',
      'Top up OEM coolant, bleed air pockets, and confirm normal 82–95°C operating curve.'
    ]
  },
  P0118: {
    subsystem: 'Engine Cooling System',
    severity: 'HIGH',
    title: 'Engine Coolant Temperature Sensor 1 Circuit High',
    check: 'Measure ECT sensor resistance & 5V reference voltage; inspect harness for open circuit or corroded plug.',
    safety: 'NEVER open a pressurized radiator cap when hot (>40°C). Allow cooling system to depressurize safely.',
    rootCauses: ['Unplugged or corroded ECT sensor connector', 'Open circuit in ECT signal or sensor ground wire', 'Internally open ECT thermistor'],
    tools: ['Digital Multimeter', 'Infrared Thermometer', 'Contact Cleaner'],
    partsToInspect: ['ECT Sensor', 'ECT Harness Connector & Pins', 'ECU Sensor Ground Splice'],
    fixSteps: [
      'Inspect ECT connector for loose locking tab, green pin corrosion, or broken wire right behind the plug.',
      'Measure 5V reference and ground continuity at the unplugged ECT harness connector with ignition ON.',
      'Measure ECT sensor resistance across pins and compare to temperature chart (~2.5 kΩ at 20°C, ~250 Ω at 90°C).',
      'Clean/repair wiring or replace confirmed open ECT sensor; verify live ECT stabilizes cleanly with infrared cross-check.'
    ]
  },
  P0128: {
    subsystem: 'Engine Cooling System',
    severity: 'MEDIUM',
    title: 'Coolant Thermostat Below Regulating Temperature',
    check: 'Verify coolant level, compare live ECT vs infrared thermometer at upper/lower radiator hoses, inspect stuck-open thermostat.',
    safety: 'Only open coolant reservoir/thermostat housing after engine cools below 35°C.',
    rootCauses: ['Thermostat stuck partially open or torn rubber seal', 'Low coolant level creating air pocket around ECT', 'Cooling fan stuck running continuously at cold start'],
    tools: ['Infrared Thermometer', 'Coolant Drain Pan', 'Torque Wrench', 'Diagnostic Scanner'],
    partsToInspect: ['Thermostat & Gasket', 'Coolant Level & Concentration', 'Radiator Fan Relay/Clutch'],
    fixSteps: [
      'Cold-start engine and monitor upper radiator hose temperature vs scanner ECT; immediate warming of radiator hose confirms stuck-open thermostat.',
      'Verify radiator fan is not locked ON at cold idle.',
      'Drain coolant below thermostat housing level, replace thermostat & gasket, and torque housing bolts to OEM spec.',
      'Refill with specified coolant, bleed air completely, and confirm steady 85–95°C regulation.'
    ]
  },
  P0171: {
    subsystem: 'Fuel & Air Metering',
    severity: 'MEDIUM',
    title: 'System Too Lean (Bank 1)',
    check: 'Smoke-test intake for vacuum leaks, measure fuel rail pressure and short/long-term fuel trims, inspect PCV valve and MAF.',
    safety: 'Keep ignition sources clear when testing fuel rail pressure.',
    rootCauses: ['Vacuum hose leak, cracked intake boot, or leaking PCV valve', 'Weak fuel pump or partially clogged fuel filter', 'Dirty MAF sensor under-reporting airflow', 'Exhaust leak upstream of Bank 1 O2 sensor'],
    tools: ['Smoke Machine', 'Fuel Pressure Gauge', 'Diagnostic Scanner'],
    partsToInspect: ['Vacuum Hoses & Intake Gasket', 'PCV Valve', 'MAF Sensor', 'Fuel Pump / Filter'],
    fixSteps: [
      'Check live Short-Term & Long-Term Fuel Trims at idle vs 2500 RPM (trims dropping at 2500 RPM strongly indicate a vacuum leak).',
      'Smoke-test intake manifold, PCV piping, and brake booster line to pinpoint exact air leak.',
      'Measure fuel rail pressure under load and inspect MAF live g/s reading.',
      'Repair confirmed leak or fuel restriction and verify combined fuel trims return within ±8%.'
    ]
  },
  P0172: {
    subsystem: 'Fuel & Air Metering',
    severity: 'MEDIUM',
    title: 'System Too Rich (Bank 1)',
    check: 'Inspect leaking fuel injectors, fuel pressure regulator, stuck-open EVAP purge valve, and upstream O2 sensor response.',
    safety: 'Check engine oil dipstick for fuel dilution before extended driving.',
    rootCauses: ['Stuck-open EVAP purge solenoid', 'Leaking fuel injector or high fuel rail pressure', 'Restricted air filter or skewed ECT/O2 sensor'],
    tools: ['Fuel Pressure Gauge', 'Diagnostic Scanner', 'Vacuum Pump'],
    partsToInspect: ['EVAP Purge Valve', 'Fuel Injectors', 'Air Filter', 'Upstream O2 Sensor'],
    fixSteps: [
      'Inspect air filter and verify live ECT sensor matches actual engine temperature.',
      'Pinch/test EVAP purge valve for vacuum leak with valve commanded closed.',
      'Perform fuel pressure leak-down test after key-off to detect dripping injector or failed regulator.',
      'Service verified fault and confirm fuel trims stabilize within ±8%.'
    ]
  },
  P0217: {
    subsystem: 'Engine Cooling System',
    severity: 'CRITICAL',
    title: 'Engine Coolant Overtemperature Condition',
    check: 'Verify coolant level after cool-down, pressure-test cooling system, inspect water pump flow, thermostat, radiator fins/airflow, and fan clutch/electric fan.',
    safety: 'CRITICAL STOP: Pull over / stop heavy operation safely and allow engine to cool completely before opening radiator cap. Continued operation risks head gasket failure or seized engine.',
    rootCauses: ['Coolant loss from burst hose, radiator leak, or failed water pump seal', 'Thermostat stuck closed or blocked radiator core / mud-packed heavy-duty fins', 'Failed cooling fan clutch, fan belt slip, or electric fan relay/motor', 'Combustion gas entering coolant (blown head gasket)'],
    tools: ['Cooling System Pressure Tester', 'Infrared Thermometer', 'Combustion Leak Block Tester', 'Belt Tension Gauge'],
    partsToInspect: ['Radiator & Cooling Fins', 'Water Pump & Drive Belt', 'Thermostat', 'Cooling Fan / Viscous Clutch', 'Coolant Hoses'],
    fixSteps: [
      'Stop operation safely and allow engine to cool below 35°C; inspect coolant reservoir and hoses for visible leaks.',
      'On heavy-duty equipment, blow out mud/debris packed inside radiator & oil-cooler fin cores with regulated air.',
      'Pressure-test cooling circuit to OEM cap rating (typically 0.9–1.1 bar) and inspect water pump weep hole and hose clamps.',
      'Check drive belt tension, fan engagement, and upper vs lower radiator hose temperature delta (stuck thermostat or poor circulation).',
      'Refill/bleed coolant, verify normal temperature under load, and run combustion-gas test if overheating recurs.'
    ]
  },
  P0234: {
    subsystem: 'Turbocharger & Boost Control',
    severity: 'HIGH',
    title: 'Turbocharger / Supercharger Overboost Condition',
    check: 'Inspect VGT actuator / wastegate linkage for sticking soot, boost control solenoid, vacuum lines, and MAP/boost pressure sensor.',
    safety: 'Avoid full-load acceleration until overboost is resolved to prevent piston/head-gasket damage.',
    rootCauses: ['Sticking variable-geometry turbo (VGT) vanes or seized wastegate actuator', 'Failed boost control solenoid or split wastegate reference hose', 'Biased MAP / boost pressure sensor'],
    tools: ['Diagnostic Scanner (Active VGT Test)', 'Hand Vacuum/Pressure Pump', 'Digital Multimeter'],
    partsToInspect: ['VGT Actuator / Wastegate Linkage', 'Boost Control Solenoid', 'MAP / Boost Sensor'],
    fixSteps: [
      'Compare MAP/boost pressure reading at key-on engine-off against barometric pressure (must match within ±3 kPa).',
      'Actuate VGT/wastegate rod mechanically or via scanner active test to confirm smooth full-travel motion without binding.',
      'Inspect wastegate reference hose and boost solenoid PWM control.',
      'Clean or service sticking actuator/solenoid and road/load-test actual vs commanded boost.'
    ]
  },
  P0299: {
    subsystem: 'Turbocharger & Boost Control',
    severity: 'HIGH',
    title: 'Turbocharger / Supercharger Underboost Condition',
    check: 'Pressure-test charge-air cooler & intercooler boots for splits, check air filter restriction, inspect VGT actuator travel, and check DPF/exhaust backpressure.',
    safety: 'Allow turbocharger housing to cool completely before touching exhaust side.',
    rootCauses: ['Split intercooler hose, loose T-bolt clamp, or cracked charge-air cooler', 'Severely clogged air filter or restricted exhaust/DPF', 'Sticking open EGR valve or sluggish VGT actuator', 'Worn turbocharger shaft/compressor wheel'],
    tools: ['Charge-Air Boost Leak Tester', 'Diagnostic Scanner', 'Inspection Mirror'],
    partsToInspect: ['Intercooler Hoses & Clamps', 'Charge-Air Cooler (CAC)', 'Air Filter', 'VGT Actuator', 'EGR Valve'],
    fixSteps: [
      'Inspect air filter restriction indicator and all turbo-to-intercooler-to-intake silicone boots and T-bolt clamps.',
      'Pressurize charge-air tract to 1.0–1.5 bar with soapy water to expose pinhole cracks in hoses or intercooler end tanks.',
      'Verify EGR valve closes fully under load and command VGT actuator sweep via scanner.',
      'Check compressor wheel axial/radial play if intake tract is leak-free; verify full boost recovery under load.'
    ]
  },
  P0300: {
    subsystem: 'Ignition & Combustion',
    severity: 'HIGH',
    title: 'Random/Multiple Cylinder Misfire Detected',
    check: 'Perform cylinder balance test, inspect spark plugs/coils, fuel delivery pressure, intake vacuum leaks, and cylinder compression.',
    safety: 'Avoid sustained driving with flashing MIL — raw unburnt fuel can overheat and destroy the catalytic converter.',
    rootCauses: ['Low fuel pressure or contaminated fuel', 'Large intake vacuum leak or faulty ignition coils/plugs', 'Timing chain/belt skip or low compression'],
    tools: ['Diagnostic Scanner', 'Compression Tester', 'Fuel Pressure Gauge', 'Spark Plug Socket Set'],
    partsToInspect: ['Spark Plugs & Ignition Coils', 'Fuel Pump & Injectors', 'Intake Manifold Gasket'],
    fixSteps: [
      'Review live misfire counters per cylinder and fuel trims to separate single-bank vs all-cylinder causes.',
      'Verify fuel rail pressure and inspect intake tract for vacuum leaks.',
      'Inspect spark plugs for fouling/gap wear and test ignition coil primary/secondary feeds.',
      'Perform compression test if misfire persists on specific cylinders; verify zero misfire counts after repair.'
    ]
  },
  P0301: { subsystem: 'Ignition & Combustion', severity: 'HIGH', title: 'Cylinder 1 Misfire Detected', check: 'Swap coil #1 to #2 to isolate ignition coil vs spark plug, injector, or compression.' },
  P0302: { subsystem: 'Ignition & Combustion', severity: 'HIGH', title: 'Cylinder 2 Misfire Detected', check: 'Inspect cylinder 2 coil pack, spark plug gap, injector pulse & compression reading.' },
  P0303: { subsystem: 'Ignition & Combustion', severity: 'HIGH', title: 'Cylinder 3 Misfire Detected', check: 'Inspect cylinder 3 ignition coil, spark plug, injector resistance & valve sealing.' },
  P0304: { subsystem: 'Ignition & Combustion', severity: 'HIGH', title: 'Cylinder 4 Misfire Detected', check: 'Inspect cylinder 4 ignition coil, spark plug, injector circuit & compression.' },
  P0401: {
    subsystem: 'Exhaust & Emissions (EGR)',
    severity: 'MEDIUM',
    title: 'Exhaust Gas Recirculation (EGR) Flow Insufficient',
    check: 'Inspect EGR valve pintle and EGR cooler passages for carbon/soot plugging; test EGR actuator position feedback and differential pressure sensor.',
    safety: 'Allow exhaust manifold and EGR cooler to cool before disassembly.',
    rootCauses: ['Carbon-plugged EGR valve or EGR cooler passages', 'Sticking EGR stepper/DC motor actuator', 'Blocked EGR differential pressure sensor tubes'],
    tools: ['Diagnostic Scanner (Active EGR Test)', 'Carbon Cleaning Brush Set', 'Digital Multimeter'],
    partsToInspect: ['EGR Valve', 'EGR Cooler Passages', 'EGR Differential Pressure Sensor & Hoses'],
    fixSteps: [
      'Command EGR valve 0% to 100% via diagnostic active test and compare commanded vs actual position.',
      'Remove EGR valve and inspect passages/cooler ports for heavy soot bridging.',
      'Clear carbon deposits carefully, verify EGR pressure sensor hoses are clear, and reinstall with new gasket.',
      'Perform EGR position relearn if required and confirm flow delta passes road test.'
    ]
  },
  P0420: { subsystem: 'Exhaust & Emissions', severity: 'LOW', title: 'Catalyst System Efficiency Below Threshold (Bank 1)', check: 'Compare Bank 1 upstream vs downstream O2 waveforms; check for exhaust leaks before catalytic converter.' },
  P0524: {
    subsystem: 'Engine Lubrication System',
    severity: 'CRITICAL',
    title: 'Engine Oil Pressure Too Low',
    check: 'Verify dipstick oil level/viscosity immediately, attach mechanical oil pressure gauge to confirm true pressure vs faulty oil pressure sensor, inspect oil filter bypass and pickup screen.',
    safety: 'IMMEDIATE ENGINE STOP: Do NOT continue running engine with confirmed low oil pressure — catastrophic crankshaft bearing seizure can occur within seconds.',
    rootCauses: ['Critically low engine oil level or fuel-diluted thin oil', 'Faulty oil pressure sending unit / shorted harness', 'Collapsed oil filter, stuck oil pressure relief valve, or worn oil pump / main bearings'],
    tools: ['Mechanical Oil Pressure Test Gauge', 'Oil Filter Wrench', 'Digital Multimeter'],
    partsToInspect: ['Engine Oil & Filter', 'Oil Pressure Sensor', 'Oil Relief Valve', 'Oil Pump & Pickup Screen'],
    fixSteps: [
      'Shut engine down safely immediately and check oil dipstick for level, coolant emulsification, or diesel fuel dilution.',
      'Remove oil pressure sensor and install a calibrated mechanical oil pressure gauge to verify true gallery pressure.',
      'If mechanical pressure is normal (e.g., >1.5 bar warm idle, >3.5 bar rated RPM), replace faulty oil pressure sensor or repair wiring.',
      'If mechanical pressure is confirmed low, inspect oil filter for collapse/metal debris, oil relief valve, and sump pickup screen before restarting.'
    ]
  },
  P0562: {
    subsystem: 'Electrical & Charging',
    severity: 'HIGH',
    title: 'System Voltage Low',
    check: 'Load-test battery (12V or dual 24V heavy-duty bank), verify alternator charging output (13.8–14.5V for 12V / 27.6–28.6V for 24V), and check main ground straps and fusible links.',
    safety: 'Disconnect negative battery terminal(s) before cleaning alternator B+ lug or starter cable.',
    rootCauses: ['Weak/sulfated battery or unbalanced cell in 24V series bank', 'Failed alternator rectifier/voltage regulator or slipping serpentine belt', 'High resistance (>0.2V drop) across corroded battery terminals or chassis ground strap'],
    tools: ['Carbon-Pile / Digital Battery Load Tester', 'Digital Multimeter', 'Wire Terminal Brush'],
    partsToInspect: ['Battery Bank (12V or Dual 24V)', 'Alternator & Drive Belt', 'Chassis & Engine Ground Straps'],
    fixSteps: [
      'Measure static battery voltage (12.6V for 12V system; 25.2V across dual 24V heavy-duty batteries) and load-test each battery individually.',
      'Start engine and measure charging voltage at alternator B+ post and at battery terminals (difference >0.3V proves cable/ground voltage drop).',
      'Inspect alternator belt tension, clean corroded battery lugs and engine-to-frame ground strap.',
      'Replace verified weak battery or alternator and confirm stable charging voltage under full electrical load.'
    ]
  },
  P0700: { subsystem: 'Transmission Control', severity: 'HIGH', title: 'Transmission Control System Malfunction (MIL Request)', check: 'Scan TCM module directly for specific gear/solenoid DTCs and inspect transmission fluid level/condition.' },
  P0A80: { subsystem: 'Hybrid/EV High-Voltage Battery', severity: 'CRITICAL', title: 'Replace Hybrid Battery Pack', check: 'Measure individual HV block voltages under load and inspect cooling fan & busbars (Class 0 HV insulated PPE required).' },
  P0A93: { subsystem: 'Hybrid Inverter Cooling', severity: 'CRITICAL', title: 'Inverter Cooling System Performance', check: 'Verify electric inverter water pump operation, bleed coolant loop & check pump relay/fuse.' },
  P2002: {
    subsystem: 'Aftertreatment / DPF System',
    severity: 'HIGH',
    title: 'Diesel Particulate Filter (DPF) Efficiency Below Threshold (Bank 1)',
    check: 'Inspect DPF differential pressure sensor hoses for melting/soot blockage, check exhaust leaks upstream of DPF, measure soot/ash load, and verify stationary regeneration conditions.',
    safety: 'During forced stationary DPF regeneration, park outdoors away from dry grass/flammables (exhaust tailpipe exceeds 600°C).',
    rootCauses: ['Melted, split, or soot-plugged DPF differential pressure sensor hoses', 'Cracked DPF ceramic substrate allowing soot pass-through (black soot inside tailpipe)', 'Excessive soot accumulation from interrupted regens, boost leak, or leaking injector'],
    tools: ['Diagnostic Scanner (DPF Regen & Diff Pressure)', 'Exhaust Backpressure Gauge', 'Compressed Air (Low Pressure)'],
    partsToInspect: ['DPF Differential Pressure Sensor & Tubes', 'DPF Core Substrate', 'DOC / Exhaust Temp Sensors'],
    fixSteps: [
      'Check tailpipe interior: heavy dry black soot indicates cracked DPF substrate; clean tailpipe points to differential pressure sensor or regen issue.',
      'Inspect rubber/silicone pressure sensor hoses for splits or soot clogging and verify live ΔP reads ~0 kPa at key-on engine-off.',
      'Check exhaust temperature sensors (EGT1–EGT4) for plausible ambient readings before initiating service regeneration.',
      'Fix upstream root cause (boost/EGR/injector), run controlled stationary DPF regeneration or professional DPF ash cleaning, and reset DPF learned values.'
    ]
  },
  P20EE: {
    subsystem: 'Aftertreatment / SCR & DEF',
    severity: 'HIGH',
    title: 'SCR NOx Catalyst Efficiency Below Threshold (Bank 1)',
    check: 'Test DEF/AdBlue concentration (must be 32.5% urea via refractometer), inspect DEF doser nozzle for urea crystal buildup, compare upstream vs downstream NOx sensors, and check SCR exhaust leaks.',
    safety: 'Wear eye protection when disconnecting DEF dosing lines; rinse urea crystallization with warm distilled water.',
    rootCauses: ['Contaminated, diluted, or aged DEF/AdBlue fluid', 'Crystallized/plugged DEF dosing injector nozzle or low DEF pump pressure', 'Drifting upstream or downstream NOx sensor', 'Exhaust leak between turbo and SCR catalyst'],
    tools: ['DEF Refractometer (32.5% Urea)', 'Diagnostic Scanner (DEF Dosing Quantity Test)', 'Warm Distilled Water'],
    partsToInspect: ['DEF Fluid Tank & Filter', 'DEF Dosing Injector', 'Upstream & Downstream NOx Sensors', 'SCR Catalyst'],
    fixSteps: [
      'Sample DEF fluid from tank and verify 32.5% ± 0.7% urea concentration with refractometer; flush and refill fresh ISO 22241 DEF if off-spec.',
      'Remove DEF dosing injector and inspect tip and mixing pipe for white urea crystal deposits; clean with warm water.',
      'Execute scanner DEF dosing quantity test into graduated cylinder and verify pump pressure (~5–9 bar depending on OEM).',
      'Compare upstream vs downstream NOx ppm during steady load; replace drifting NOx sensor if dosing quantity is on-spec.'
    ]
  },
  P2463: {
    subsystem: 'Aftertreatment / DPF System',
    severity: 'CRITICAL',
    title: 'Diesel Particulate Filter Restriction — Soot Accumulation',
    check: 'Check DPF soot percentage and differential pressure; resolve upstream boost/EGR/EGT faults before executing stationary regeneration or off-vehicle DPF kiln cleaning.',
    safety: 'Do NOT force repeated regens if soot load exceeds OEM thermal runaway threshold (>120–140%) — remove DPF for off-vehicle cleaning to prevent core meltdown/fire.',
    rootCauses: ['Interrupted passive/active regenerations from short-duty cycles', 'Failed EGT sensor, 7th/hydrocarbon doser injector, or EGR stuck open', 'Severely ash-loaded DPF requiring off-vehicle pneumatic/thermal cleaning'],
    tools: ['Heavy-Duty / OBD Diagnostic Scanner', 'Infrared Pyrometer', 'Backpressure Gauge'],
    partsToInspect: ['DPF Core', 'Hydrocarbon Doser / 7th Injector', 'EGT Sensors', 'DPF Differential Pressure Sensor'],
    fixSteps: [
      'Read actual DPF soot load %, ash load %, and live differential pressure at idle before clearing any codes.',
      'Verify no active EGR, turbo boost, injector, or EGT sensor faults are inhibiting regeneration.',
      'If soot load is within safe stationary-regen range, park in an open flame-safe area and execute commanded stationary DPF regeneration while monitoring EGTs.',
      'If soot load exceeds safe regeneration limit, remove DPF for professional cleaning/replacement, reset DPF soot/ash counters, and verify backpressure.'
    ]
  },
  C0035: { subsystem: 'ABS & Braking System', severity: 'HIGH', title: 'Left Front Wheel Speed Sensor Circuit', check: 'Measure wheel speed sensor resistance/AC waveform and inspect tone ring & harness.' },
  B0001: { subsystem: 'Airbag / SRS Safety', severity: 'CRITICAL', title: 'Driver Frontal Stage 1 Deployment Control', check: 'Follow OEM SRS disarm protocol (disconnect battery & wait 10+ min); inspect clock-spring continuity and SRS module connectors.' },
  U0100: {
    subsystem: 'CAN Bus / ECU Communications',
    severity: 'CRITICAL',
    title: 'Lost Communication With ECM/PCM A',
    check: 'Measure CAN-H/CAN-L termination resistance (60 Ω with battery disconnected), verify ECM ignition/constant power feeds and grounds, and inspect CAN bus waveform.',
    safety: 'Disconnect battery negative cable before measuring CAN bus resistance with an ohmmeter.',
    rootCauses: ['Blown ECM main relay or ignition power fuse', 'Corroded ECM ground lug or water-damaged ECM harness plug', 'Open/shorted CAN-H or CAN-L twisted pair (resistance ≠ 60 Ω)', 'Failed ECM transceiver'],
    tools: ['Digital Multimeter', '2-Channel Oscilloscope / Breakout Box', 'Wiring Diagram'],
    partsToInspect: ['ECM Main Relay & Fuses', 'CAN Terminating Resistors (120 Ω × 2)', 'ECM Power/Ground Harness'],
    fixSteps: [
      'Check ECM fuses and swap/test ECM main power relay; confirm battery voltage reaches ECM power pins under load.',
      'Disconnect battery and measure resistance between CAN-H and CAN-L at diagnostic port (healthy dual-terminated CAN reads 54–66 Ω; 120 Ω = open leg; <20 Ω = short).',
      'Reconnect battery (key ON) and measure CAN-H (~2.6–3.5V) and CAN-L (~1.5–2.4V); sum should equal ~5.0V.',
      'Repair open/shorted harness segment or corroded ECM pin, clear U-codes with snapshot, and verify full module tree communication.'
    ]
  },
  U0101: { subsystem: 'CAN Bus / ECU Communications', severity: 'HIGH', title: 'Lost Communication With TCM', check: 'Verify TCM fuses, ground integrity, and CAN bus waveform between ECM and TCM.' },

  // === HEAVY-DUTY SAE J1939 (SPN-FMI) & OEM HEAVY EQUIPMENT CODES ===
  'SPN100-FMI1': {
    subsystem: 'Heavy-Duty Engine Lubrication (J1939)',
    severity: 'CRITICAL',
    title: 'Engine Oil Pressure — Data Valid But Below Normal Operating Range (Most Severe)',
    check: 'STOP ENGINE IMMEDIATELY. Verify oil level/viscosity, test gallery pressure with mechanical gauge, inspect oil pump, relief valve, and oil pressure sensor.',
    safety: 'IMMEDIATE STOP: Lower excavator boom/attachments to ground and shut down engine immediately to prevent bearing seizure.',
    rootCauses: ['Critically low sump oil level or diesel dilution from leaking injector O-rings', 'Failed engine oil pressure sensor or shorted 5V reference', 'Worn oil pump, stuck relief valve, or plugged pickup screen'],
    tools: ['J1939 Heavy-Duty Scanner', 'Mechanical Oil Pressure Gauge (0–10 bar)', 'Digital Multimeter'],
    partsToInspect: ['Engine Oil & Spin-On Filters', 'J1939 Oil Pressure Sensor (3-pin)', 'Oil Cooler Bypass & Relief Valve'],
    fixSteps: [
      'Lower all hydraulic implements safely, shut down engine immediately, and inspect oil dipstick for level and fuel/coolant contamination.',
      'Install calibrated mechanical oil pressure gauge at main oil gallery test port and check cold/warm pressure.',
      'If mechanical pressure meets OEM spec (>1.5 bar idle / >3.5 bar rated), inspect 3-pin pressure sensor 5V ref, signal wire, and replace sensor.',
      'If mechanical pressure is confirmed low, cut open oil filter for bearing material and inspect relief valve, oil pump, and sump pickup.'
    ]
  },
  'SPN110-FMI0': {
    subsystem: 'Heavy-Duty Engine Cooling (J1939)',
    severity: 'CRITICAL',
    title: 'Engine Coolant Temperature — Data Valid But Above Normal Operating Range (Most Severe)',
    check: 'Idle down safely and shut off when safe; inspect mud-clogged radiator/hydraulic cooler cores, coolant level, fan drive belt/hydraulic fan motor, thermostat, and water pump.',
    safety: 'CRITICAL OVERHEAT: Never open pressurized coolant cap above 40°C. Stand clear of hydraulic cooling fan blades.',
    rootCauses: ['Radiator & oil-cooler fin stack packed with job-site dust/mud', 'Low coolant level or failed radiator pressure cap', 'Hydraulic cooling fan motor/solenoid stuck at low speed or broken fan belt', 'Stuck-closed thermostat or failing water pump impeller'],
    tools: ['Infrared Thermometer', 'Cooling System Pressure Tester', 'Regulated Air Wand', 'J1939 Diagnostic Interface'],
    partsToInspect: ['Radiator & Hydraulic Cooler Core', 'Fan Drive / Hydraulic Fan Solenoid', 'Thermostat', 'Water Pump'],
    fixSteps: [
      'Stop digging/hauling safely, lower implements, idle briefly if safe to stabilize turbo heat, then shut down and allow cool-down below 35°C.',
      'Inspect and clean external debris from radiator, charge-air cooler, and hydraulic oil cooler cores.',
      'Pressure-test cooling system, verify coolant level, and inspect fan drive belt or hydraulic fan speed solenoid.',
      'Compare upper vs lower radiator tank temps via IR thermometer; replace faulty thermostat/water pump and confirm steady <95°C under load.'
    ]
  },
  'SPN157-FMI18': {
    subsystem: 'Heavy-Duty Common-Rail Fuel (J1939)',
    severity: 'HIGH',
    title: 'Engine Injector Metering Rail 1 Pressure — Moderately Low',
    check: 'Replace clogged primary/secondary fuel filters, check water separator, verify lift pump pressure, and inspect injector return flow and rail relief valve.',
    safety: 'Depressurize common rail completely before opening any high-pressure line.',
    rootCauses: ['Plugged primary/secondary diesel filters', 'Air leak in fuel tank pickup or hand primer pump', 'Leaking rail pressure relief valve or excessive injector back-leak'],
    tools: ['J1939 Scanner', 'Fuel Transfer Pressure Gauge', 'Injector Return Test Bottles'],
    partsToInspect: ['Primary & Secondary Fuel Filters', 'Fuel Water Separator', 'Rail Pressure Relief Valve', 'Fuel Metering Unit (IMV)'],
    fixSteps: [
      'Check fuel tank level/vent and drain water separator; replace primary and secondary filters.',
      'Verify low-pressure supply pressure under load and inspect clear test line for air bubbles.',
      'Inspect rail pressure relief valve return port for leakage at idle (should be zero/minimal drips).',
      'Run injector cylinder cut-out and return flow test; verify commanded vs actual rail pressure on load test.'
    ]
  },
  'SPN168-FMI1': {
    subsystem: 'Heavy-Duty 24V Electrical & Charging (J1939)',
    severity: 'HIGH',
    title: 'Battery Potential / Power Input 1 — Low (24V Heavy-Duty Bus)',
    check: 'Load-test BOTH 12V series batteries individually, verify 24V alternator output (27.6–28.6V), and check master disconnect switch & chassis ground cables.',
    safety: 'Switch master battery disconnect OFF before servicing 24V starter/alternator lugs (high arc-flash current).',
    rootCauses: ['One failing 12V battery dragging down the 24V series bank', 'High resistance across master battery disconnect switch or frame ground', 'Failed 24V alternator regulator or loose belt'],
    tools: ['Heavy-Duty Battery Load Tester', 'Digital Multimeter', 'Clamp Ammeter'],
    partsToInspect: ['Dual 12V Batteries (24V Bank)', '24V Alternator & Belt', 'Master Disconnect Switch & Ground Straps'],
    fixSteps: [
      'Disconnect series bridge and test each 12V battery independently (replace mismatched/weak batteries as a matched pair).',
      'Measure voltage drop across the master battery disconnect switch and engine-to-chassis ground during cranking (<0.5V max).',
      'Verify alternator charging voltage at idle and 1500 RPM (nominal 27.6–28.6V on 24V heavy-duty machines).',
      'Clean all lugs, secure belt tension, and confirm stable ECM supply voltage via J1939 telemetry.'
    ]
  },
  'SPN3226-FMI2': {
    subsystem: 'Heavy-Duty Aftertreatment SCR/NOx (J1939)',
    severity: 'HIGH',
    title: 'Aftertreatment 1 Outlet NOx Sensor — Data Erratic / Incorrect',
    check: 'Inspect NOx sensor 24V power/ground and J1939 CAN stub wiring, check sensor probe for soot/urea fouling, and compare upstream vs downstream NOx readings.',
    safety: 'Allow exhaust system to cool below 50°C before unthreading NOx sensor.',
    rootCauses: ['Moisture/soot contamination of ceramic NOx sensing element', 'Corroded 4-pin/5-pin NOx module connector on chassis rail', 'Exhaust leak diluting outlet gas sample'],
    tools: ['J1939 Scanner', '22mm Sensor Wrench', 'Digital Multimeter'],
    partsToInspect: ['Outlet NOx Sensor & Control Module', 'Aftertreatment CAN Sub-Harness', 'Exhaust Clamps/Gaskets'],
    fixSteps: [
      'Inspect aftertreatment harness and NOx module connector for moisture ingress, chafing, or bent pins.',
      'Verify 24V (or 12V) power, ground, and 60 Ω CAN termination at the NOx sensor connector.',
      'Check exhaust clamps upstream of outlet NOx sensor for leaks and inspect sensor tip for heavy urea/soot buildup.',
      'Replace verified faulty NOx sensor, apply nickel anti-seize only to threads (never tip), reset NOx learned values, and verify SCR efficiency.'
    ]
  },
  'SPN3719-FMI0': {
    subsystem: 'Heavy-Duty Aftertreatment DPF (J1939)',
    severity: 'CRITICAL',
    title: 'Aftertreatment 1 DPF Soot Load Percent — Most Severe (Derate Active)',
    check: 'Verify soot/ash % and differential pressure immediately; inspect EGT sensors, doser injector, and EGR before performing stationary regen or off-machine DPF cleaning.',
    safety: 'CRITICAL THERMAL WARNING: Never force stationary regen if soot exceeds OEM thermal runaway ceiling — remove DPF for kiln cleaning.',
    rootCauses: ['Excessive idling / aborted regens', 'Plugged hydrocarbon doser injector or failed EGT sensor', 'Turbo boost leak or stuck-open EGR causing heavy soot'],
    tools: ['J1939 Heavy-Duty Scanner', 'Exhaust Backpressure Gauge', 'Infrared Thermometer'],
    partsToInspect: ['DPF Filter Core', 'DPF Diff Pressure Sensor & Tubes', 'HC Doser Injector', 'EGT Sensors'],
    fixSteps: [
      'Inspect all active engine/air/EGR faults first — fix any boost leak or injector fault creating excess soot.',
      'Verify DPF differential pressure sensor tubes are clear and EGT sensors read plausible values.',
      'If within OEM soot limit, park outdoors clear of combustibles and run commanded Stationary Regeneration.',
      'If above safe regen ceiling, remove DPF for certified ash/soot cleaning, reset DPF soot counters, and confirm nominal ΔP.'
    ]
  },
  'SPN5246-FMI0': {
    subsystem: 'Heavy-Duty SCR Inducement (J1939)',
    severity: 'CRITICAL',
    title: 'Aftertreatment SCR Operator Inducement Severity — Torque/Speed Derate Active',
    check: 'Read underlying SCR/DEF/NOx root DTCs (e.g. SPN 3226, SPN 1761, P20EE); resolve underlying DEF dosing/quality/NOx fault and execute OEM SCR Inducement Reset test.',
    safety: 'Machine is in speed/torque derate — move safely off active haul roads/work zones before servicing.',
    rootCauses: ['Empty or contaminated DEF/AdBlue tank', 'Failed DEF doser, pump, or NOx sensor triggering emissions inducement', 'Unresolved SCR efficiency fault'],
    tools: ['J1939 OEM Scanner', 'DEF Refractometer (32.5%)', 'Graduated Cylinder'],
    partsToInspect: ['DEF Tank & Quality Sensor', 'DEF Pump & Doser', 'Upstream/Downstream NOx Sensors'],
    fixSteps: [
      'Identify the primary root SCR/DEF/NOx fault code triggering SPN 5246 (SPN 5246 is the inducement consequence, not the physical part).',
      'Verify DEF tank level and 32.5% urea quality with refractometer; inspect doser nozzle for crystallization.',
      'Repair the verified physical SCR/NOx/DEF fault and clear codes with snapshot.',
      'Execute OEM SCR Inducement Verification Test / Stationary Regen so ECM confirms healthy NOx conversion and clears speed/torque derate.'
    ]
  },
  'SPN639-FMI2': {
    subsystem: 'Heavy-Duty J1939 CAN Data Link',
    severity: 'CRITICAL',
    title: 'SAE J1939 Network #1 Primary Vehicle Network — Data Erratic/Intermittent',
    check: 'Disconnect batteries and verify 60 Ω across J1939 Pins C (CAN-H) and D (CAN-L); inspect backbone terminating resistors (two 120 Ω resistors) and corroded cab/chassis pass-through plugs.',
    safety: 'Turn master battery disconnect OFF before measuring J1939 backbone resistance.',
    rootCauses: ['Missing or open 120 Ω J1939 terminating resistor (reading 120 Ω instead of 60 Ω)', 'Water/corrosion in cab bulkhead or chassis harness connector', 'Shorted CAN transceiver in a slave module (ABS, TCM, NOx, Display)'],
    tools: ['Digital Multimeter', 'Oscilloscope', '9-Pin J1939 Breakout Box'],
    partsToInspect: ['J1939 Backbone Twisted Pair (Yellow/Green)', '120 Ω Terminating Resistors', 'Cab/Chassis Bulkhead Connector'],
    fixSteps: [
      'Switch master disconnect OFF and measure resistance between 9-pin J1939 Pin C (Yellow/CAN-H) and Pin D (Green/CAN-L): spec is 54–66 Ω.',
      'Check Pin C and Pin D individually to chassis ground (Pin A) and power (Pin B) — must read open circuit (>10 kΩ).',
      'If bus is shorted or pulled down, unplug slave modules one by one (NOx, ABS, TCM, Cluster) until bus returns to 60 Ω / clean 2.5V bias.',
      'Repair damaged twisted pair maintaining twist pitch, re-verify clean J1939 waveform, and rescan all controllers.'
    ]
  },
  'SPN520192-FMI3': {
    subsystem: 'Heavy-Duty Main Hydraulic System',
    severity: 'HIGH',
    title: 'Main Hydraulic Pump Delivery Pressure Sensor — Voltage Above Normal',
    check: 'Inspect hydraulic pump pressure transducer 3-pin plug, 5V reference, signal return ground, and compare live pressure against mechanical hydraulic test gauge.',
    safety: 'HYDRAULIC INJECTION HAZARD: Lower boom, stick, and bucket to ground, shut off engine, cycle joysticks with key ON to bleed accumulator, and verify 0 bar before loosening any gauge port.',
    rootCauses: ['Open sensor ground or signal wire shorted to 5V/24V supply', 'Oil-contaminated or damaged 3-pin Deutsch connector on hydraulic pump', 'Failed main pump pressure transducer'],
    tools: ['Mechanical Hydraulic Test Gauge (0–400 bar)', 'Digital Multimeter', 'Deutsch Pin Tool'],
    partsToInspect: ['Main Pump Pressure Sensor', '3-Pin Deutsch Harness Connector', 'Main Hydraulic Relief Valve'],
    fixSteps: [
      'Lower all implements to ground, engage hydraulic safety lockout, and inspect the 3-pin pump pressure sensor plug for oil ingress or broken wires.',
      'Measure 5V reference, sensor ground (<0.1V), and signal voltage (nominal 0.5V at 0 bar to 4.5V at full pressure).',
      'Cross-check actual pump pressure using a calibrated 400-bar mechanical gauge on the pump test port.',
      'Repair open ground/short or replace verified faulty pressure sensor; verify smooth pressure tracking under boom-up relief check.'
    ]
  },
  'CAT-CID0110-FMI03': {
    subsystem: 'CAT Engine Cooling System (14-Pin)',
    severity: 'HIGH',
    title: 'CAT CID 0110 FMI 03 — Engine Coolant Temperature Sensor Voltage Above Normal',
    check: 'Inspect CAT 2-pin Deutsch ECT connector, verify 5V sensor pull-up and ground return to ECM J2, and measure ECT resistance.',
    safety: 'Allow CAT engine to cool below 35°C before removing ECT sensor.',
    rootCauses: ['Open circuit in ECT signal or return wire to CAT ECM', 'Corroded/backed-out Deutsch pin', 'Internally open CAT coolant temperature sensor'],
    tools: ['CAT 14-Pin Interface', 'Digital Multimeter', 'Deutsch Pin Extraction Tool'],
    partsToInspect: ['CAT Coolant Temp Sensor', '2-Pin Deutsch Connector', 'ECM J2 Harness Loom'],
    fixSteps: [
      'Verify coolant level and check live CAT ET / UIMDES coolant temp readout (-40°C confirms open circuit).',
      'Jumper the 2 harness pins briefly with key ON: if readout jumps to +140°C (FMI 04), wiring & ECM are good and the sensor is open.',
      'If readout stays open, trace wire continuity back to ECM J2 connector and repair broken conductor/pin.',
      'Install verified sensor, verify live ECT matches IR thermometer, and clear logged CAT event.'
    ]
  },
  'KOM-CA559': {
    subsystem: 'Komatsu Common-Rail Fuel System (12-Pin)',
    severity: 'HIGH',
    title: 'Komatsu CA559 — Common Rail Fuel Pressure Very Low (Stage 1)',
    check: 'Inspect Komatsu primary/secondary fuel filters, supply pump PCV1/PCV2 coils, fuel rail pressure limiter valve, and injector spill return.',
    safety: 'Wait minimum 5 minutes after key-off before inspecting Komatsu high-pressure fuel fittings.',
    rootCauses: ['Plugged fuel pre-filter or main filter', 'Sticking fuel rail pressure limiter valve dumping to return', 'Excessive injector return leakage or weak supply pump'],
    tools: ['Komatsu 12-Pin Interface', 'Injector Return Flow Kit', 'Digital Multimeter'],
    partsToInspect: ['Primary & Main Fuel Filters', 'Pressure Limiter Valve', 'Supply Pump PCV Solenoid', 'Injectors'],
    fixSteps: [
      'Drain water separator and replace Komatsu pre-filter and main fuel filter; bleed air using priming pump.',
      'Check fuel pressure limiter valve return fitting during cranking/idle — any continuous stream indicates a blown limiter valve.',
      'Perform Komatsu injector back-leak measurement over 1 minute at idle.',
      'Verify actual vs target rail pressure across low idle and boom-relief hydraulic load.'
    ]
  },
  'JCB-E001': {
    subsystem: 'JCB Hydraulic Pilot & Implement System',
    severity: 'HIGH',
    title: 'JCB Hydraulic Pilot Pressure Below Specification',
    check: 'Measure pilot charge pressure (nominal 35–42 bar), inspect pilot filter, hydraulic safety lockout solenoid, and pilot relief valve.',
    safety: 'Lower excavator boom/bucket to ground and bleed residual pilot accumulator pressure before opening pilot test port.',
    rootCauses: ['Clogged pilot hydraulic filter cartridge', 'Sticking hydraulic safety lockout solenoid valve or weak 12V/24V coil feed', 'Worn gear pilot pump or leaking pilot relief valve'],
    tools: ['Hydraulic Pressure Gauge (0–60 bar)', 'Digital Multimeter', 'Filter Wrench'],
    partsToInspect: ['Pilot Hydraulic Filter', 'Safety Lockout Solenoid Valve', 'Pilot Relief Valve', 'Pilot Gear Pump'],
    fixSteps: [
      'Lower implements safely and check hydraulic reservoir oil level and sight glass cleanliness.',
      'Connect 60-bar gauge to pilot manifold test port and verify pressure with safety lever disengaged (target 35–42 bar).',
      'Inspect pilot filter for debris and test voltage/resistance at the safety lockout solenoid coil.',
      'Clean/adjust pilot relief valve or replace worn pilot pump; re-verify smooth joystick response across all functions.'
    ]
  }
};

function sanitizeHexPayload(raw) {
  return String(raw || '')
    .toUpperCase()
    .replace(/SEARCHING\.\.\./g, '')
    .replace(/NO DATA/g, '')
    .replace(/UNABLE TO CONNECT/g, '')
    .replace(/BUS INIT[^A-F0-9]*/g, '')
    .replace(/>/g, '')
    .replace(/[^0-9A-F]/g, '');
}

function hexToBytes(hexStr) {
  const clean = sanitizeHexPayload(hexStr);
  const bytes = [];
  for (let i = 0; i + 1 < clean.length; i += 2) {
    bytes.push(parseInt(clean.slice(i, i + 2), 16));
  }
  return bytes;
}

/**
 * Decodes a 2-byte SAE J2012 DTC pair into standard 5-character code (e.g. P0300, U0100).
 */
function decodeTwoByteDtc(b1, b2) {
  if (b1 === 0 && b2 === 0) return null;
  const prefix = DTC_PREFIX_MAP[(b1 >> 6) & 0x03];
  const d2 = (b1 >> 4) & 0x03;
  const d3 = (b1 & 0x0f).toString(16).toUpperCase();
  const d4 = ((b2 >> 4) & 0x0f).toString(16).toUpperCase();
  const d5 = (b2 & 0x0f).toString(16).toUpperCase();
  return `${prefix}${d2}${d3}${d4}${d5}`;
}

/**
 * Decodes Mode 03 (response header 0x43) or Mode 07 (response header 0x47) hex frame(s) into unique DTCs.
 */
function decodeDtcHexResponse(rawResponse, expectedHeaderByte = 0x43) {
  const text = String(rawResponse || '').toUpperCase();
  if (!text || text.includes('NO DATA') || text.includes('UNABLE TO CONNECT')) {
    return [];
  }

  const lines = text.split(/[\r\n]+/).map((l) => l.trim()).filter(Boolean);
  const dtcs = new Set();

  for (const line of lines) {
    const bytes = hexToBytes(line);
    const headerIdx = bytes.indexOf(expectedHeaderByte);
    if (headerIdx === -1) continue;
    let payload = bytes.slice(headerIdx + 1);
    if (payload.length % 2 === 1 && payload.length >= 3) {
      payload = payload.slice(1);
    }
    for (let i = 0; i + 1 < payload.length; i += 2) {
      const code = decodeTwoByteDtc(payload[i], payload[i + 1]);
      if (code) dtcs.add(code);
    }
  }

  return Array.from(dtcs);
}

/**
 * Decodes genuine SAE J1939 DM1 (PGN 65226 / 0xFECA) hex payloads into SPN-FMI fault codes.
 * Format: [Lamp1, Lamp2, SPN_LSB, SPN_MID, (SPN_MSB<<5)|FMI, (CM<<7)|OC, ...]
 */
function decodeJ1939Dm1Hex(rawResponse) {
  const bytes = hexToBytes(rawResponse);
  if (bytes.length < 6) return [];
  const dtcs = new Set();
  for (let i = 2; i + 3 < bytes.length; i += 4) {
    const b3 = bytes[i];
    const b4 = bytes[i + 1];
    const b5 = bytes[i + 2];
    const spn = b3 | (b4 << 8) | (((b5 >> 5) & 0x07) << 16);
    const fmi = b5 & 0x1f;
    if (spn > 0 && spn < 524287 && fmi <= 31) {
      dtcs.add(`SPN${spn}-FMI${fmi}`);
    }
  }
  return Array.from(dtcs);
}

/**
 * Decodes genuine SAE J1979 Mode 01 PID hex response into engineering units.
 */
function decodeMode01Pid(pidHex, rawResponse) {
  const pid = String(pidHex || '').toUpperCase().replace(/^01/, '');
  const bytes = hexToBytes(rawResponse);
  const targetPidByte = parseInt(pid, 16);

  let idx = -1;
  for (let i = 0; i < bytes.length - 1; i += 1) {
    if (bytes[i] === 0x41 && bytes[i + 1] === targetPidByte) {
      idx = i + 2;
      break;
    }
  }
  if (idx === -1 || idx >= bytes.length) return null;

  const A = bytes[idx];
  const B = idx + 1 < bytes.length ? bytes[idx + 1] : 0;

  switch (pid) {
    case '04':
      return { pid: '0104', sensorName: 'Calculated Engine Load', value: Number(((A * 100) / 255).toFixed(1)), unit: '%', minNormal: 0, maxNormal: 95 };
    case '05':
      return { pid: '0105', sensorName: 'Engine Coolant Temperature', value: A - 40, unit: '°C', minNormal: -20, maxNormal: 105 };
    case '0B':
      return { pid: '010B', sensorName: 'Intake Manifold Absolute Pressure (MAP)', value: A, unit: 'kPa', minNormal: 20, maxNormal: 255 };
    case '0C':
      return { pid: '010C', sensorName: 'Engine RPM', value: Number((((A * 256) + B) / 4).toFixed(0)), unit: 'RPM', minNormal: 0, maxNormal: 6500 };
    case '0D':
      return { pid: '010D', sensorName: 'Vehicle Speed', value: A, unit: 'km/h', minNormal: 0, maxNormal: 240 };
    case '0F':
      return { pid: '010F', sensorName: 'Intake Air Temperature', value: A - 40, unit: '°C', minNormal: -30, maxNormal: 70 };
    case '10':
      return { pid: '0110', sensorName: 'MAF Air Flow Rate', value: Number((((A * 256) + B) / 100).toFixed(2)), unit: 'g/s', minNormal: 0, maxNormal: 250 };
    case '11':
      return { pid: '0111', sensorName: 'Throttle Position', value: Number(((A * 100) / 255).toFixed(1)), unit: '%', minNormal: 0, maxNormal: 100 };
    case '23':
      return { pid: '0123', sensorName: 'Fuel Rail Gauge Pressure (Diesel/GDI)', value: Number(((((A * 256) + B) * 10) / 100).toFixed(1)), unit: 'bar', minNormal: 200, maxNormal: 2200 };
    case '42':
      return { pid: '0142', sensorName: 'Control Module Voltage', value: Number((((A * 256) + B) / 1000).toFixed(2)), unit: 'V', minNormal: 11.8, maxNormal: 15.0 };
    case '5C':
      return { pid: '015C', sensorName: 'Engine Oil Temperature', value: A - 40, unit: '°C', minNormal: -20, maxNormal: 125 };
    default:
      return null;
  }
}

function decodeVoltageResponse(rawResponse) {
  const match = String(rawResponse || '').match(/(\d+(?:\.\d+)?)\s*V/i);
  return match ? Number(match[1]) : null;
}

function decodeVinHexResponse(rawResponse) {
  const bytes = hexToBytes(rawResponse);
  const idx = bytes.findIndex((b, i) => b === 0x49 && bytes[i + 1] === 0x02);
  if (idx === -1) return null;
  const asciiBytes = bytes.slice(idx + 3).filter((b) => b >= 0x30 && b <= 0x5A);
  const vin = Buffer.from(asciiBytes).toString('ascii').replace(/[^A-HJ-NPR-Z0-9]/g, '').slice(0, 17);
  return vin.length === 17 ? vin : null;
}

const J1939_FMI_DESCRIPTIONS = {
  0: 'Data Valid But Above Normal Operating Range — Most Severe',
  1: 'Data Valid But Below Normal Operating Range — Most Severe',
  2: 'Data Erratic, Intermittent, or Incorrect',
  3: 'Voltage Above Normal, or Shorted to High Source',
  4: 'Voltage Below Normal, or Shorted to Low Source',
  5: 'Current Below Normal or Open Circuit',
  6: 'Current Above Normal or Grounded Circuit',
  7: 'Mechanical System Not Responding or Out of Adjustment',
  9: 'Abnormal Update Rate (CAN Communication Timeout)',
  12: 'Bad Intelligent Device or Component',
  14: 'Special Instructions / Threshold Exceeded',
  15: 'Data Valid But Above Normal Operating Range — Least Severe',
  16: 'Data Valid But Above Normal Operating Range — Moderately Severe',
  18: 'Data Valid But Below Normal Operating Range — Moderately Severe'
};

function enrichDtcMetadata(dtcCode, isPending = false) {
  const rawCode = String(dtcCode || '').trim().toUpperCase();
  const normalized = rawCode.replace(/\s+/g, '-').replace(/\/+/g, '-');
  const known = DTC_KNOWLEDGE_CATALOG[normalized] || DTC_KNOWLEDGE_CATALOG[rawCode];

  // Dynamic J1939 SPN-FMI intelligence when exact SPN-FMI is not explicitly in catalog
  const spnMatch = normalized.match(/^SPN[-_]?(\d+)(?:[-_]FMI[-_]?(\d+))?$/);
  if (!known && spnMatch) {
    const spn = Number(spnMatch[1]);
    const fmi = spnMatch[2] !== undefined ? Number(spnMatch[2]) : null;
    const fmiText = fmi !== null ? (J1939_FMI_DESCRIPTIONS[fmi] || `FMI ${fmi}`) : 'Diagnostic Alert';
    const isSevere = fmi === 0 || fmi === 1 || fmi === 12;
    const subsystem =
      spn === 100 || spn === 175 ? 'Heavy-Duty Engine Lubrication (J1939)'
        : spn === 110 || spn === 111 ? 'Heavy-Duty Engine Cooling (J1939)'
          : spn === 157 || spn === 94 || spn === 97 ? 'Heavy-Duty Fuel Injection (J1939)'
            : spn === 168 || spn === 158 ? 'Heavy-Duty 24V Electrical & Charging (J1939)'
              : spn === 639 || spn === 2000 ? 'Heavy-Duty J1939 CAN Data Link'
                : spn >= 3200 && spn <= 5400 ? 'Heavy-Duty Aftertreatment (DPF/SCR/DEF)'
                  : spn >= 520000 ? 'OEM Heavy-Duty Hydraulic / Implement Controller'
                    : 'Heavy-Duty J1939 Powertrain & Controls';

    return {
      dtcCode: normalized,
      protocolFamily: 'SAE_J1939',
      subsystemName: subsystem,
      severity: isPending ? 'MEDIUM' : (isSevere ? 'CRITICAL' : 'HIGH'),
      title: `J1939 SPN ${spn}${fmi !== null ? ` / FMI ${fmi}` : ''} — ${fmiText}`,
      recommendedCheck: `Verify J1939 SPN ${spn} live telemetry, inspect 24V/5V sensor supply & ground, check Deutsch connector pins, and confirm with mechanical/electrical gauge before part replacement.`,
      safetyInstruction: isSevere
        ? 'CRITICAL HEAVY-DUTY ALERT: Stop operation safely, lower all hydraulic attachments to ground, and engage lockout before inspecting.'
        : 'Park heavy equipment on level ground, apply parking brake/lockout, and inspect affected circuit safely.',
      rootCauses: [
        `Sensor or actuator circuit fault matching ${fmiText}`,
        'Corroded or moisture-contaminated Deutsch/OEM harness plug',
        'Mechanical pressure, temperature, or fluid condition outside heavy-duty specification'
      ],
      tools: ['J1939 Heavy-Duty Diagnostic Interface', 'Digital Multimeter', 'Mechanical Pressure/Temp Test Gauge'],
      partsToInspect: [`SPN ${spn} Sensor/Actuator`, 'OEM Harness & Deutsch Pins', 'Supply/Ground Circuit'],
      fixSteps: [
        `Park equipment safely, lower attachments, and capture live J1939 SPN ${spn} snapshot and 24V bus voltage.`,
        `Inspect the SPN ${spn} sensor/actuator connector and harness loom for chafing, oil soak, or loose pins.`,
        `Measure sensor 5V/24V supply, ground drop (<0.1V), and cross-check physical value with a calibrated mechanical gauge.`,
        'Repair confirmed wiring/mechanical defect or install verified compatible OEM component.',
        'Clear DTC with pre-clear snapshot, run operational load test, and submit post-repair verification measurements.'
      ],
      classification: isPending ? 'SUSPECTED_FAULT' : 'CONFIRMED_HARDWARE_FAULT'
    };
  }

  const prefix = normalized.charAt(0);
  const isOemHeavy = /^(CAT|KOM|VOL|JCB|MAN|ISU|MB)-/.test(normalized);
  const fallbackSubsystem = isOemHeavy
    ? 'OEM Heavy-Duty Machine Control System'
    : prefix === 'P' ? 'Powertrain / Engine ECU'
      : prefix === 'C' ? 'Chassis / ABS / Steering'
        : prefix === 'B' ? 'Body / Cabin / SRS'
          : 'Network / CAN Communications';

  const title = known?.title || `ECU Diagnostic Trouble Code ${normalized}${isPending ? ' (Pending)' : ''}`;
  const recommendedCheck = known?.check || `Inspect ${fallbackSubsystem} harness, live sensor values, power/ground integrity, and OEM pinpoint test for ${normalized}.`;
  const severity = isPending ? 'MEDIUM' : (known?.severity || 'HIGH');

  return {
    dtcCode: normalized,
    protocolFamily: isOemHeavy ? 'OEM_HEAVY_DUTY' : (normalized.startsWith('SPN') ? 'SAE_J1939' : 'OBD_II_EOBD'),
    subsystemName: known?.subsystem || fallbackSubsystem,
    severity,
    title,
    recommendedCheck,
    safetyInstruction: known?.safety || (
      severity === 'CRITICAL'
        ? 'CRITICAL SAFETY ALERT: Stop operating safely per manufacturer procedure, isolate ignition/hydraulics, and do not continue heavy load operation until inspected.'
        : 'Park on level ground, apply parking brake, verify safe temperature/pressure, and record live baseline readings before servicing.'
    ),
    rootCauses: known?.rootCauses || [
      `Electrical open, short, or high resistance in ${known?.subsystem || fallbackSubsystem} circuit`,
      'Corroded connector pins or weak sensor ground reference',
      'Worn or out-of-spec mechanical/electronic component'
    ],
    tools: known?.tools || ['GBS Diagnostic Interface', 'Digital Multimeter', 'Basic Hand Tools & Torque Wrench'],
    partsToInspect: known?.partsToInspect || [`${known?.subsystem || fallbackSubsystem} Sensor/Actuator`, 'Wiring Harness & Connector', 'Power/Ground Fuse & Relay'],
    fixSteps: known?.fixSteps || [
      `Safety prep: park safely, verify battery/bus voltage, and capture freeze-frame & live telemetry for ${normalized}.`,
      `Visual & circuit check: ${recommendedCheck}`,
      'Confirm defect physically or electrically before condemning expensive modules or assemblies.',
      'Repair wiring/clean contacts or install verified compatible replacement part to OEM torque specification.',
      'Clear DTC with audit snapshot, test under normal operating load, and record post-repair verification measurements.'
    ],
    classification: isPending ? 'SUSPECTED_FAULT' : 'CONFIRMED_HARDWARE_FAULT'
  };
}

module.exports = {
  DTC_KNOWLEDGE_CATALOG,
  sanitizeHexPayload,
  hexToBytes,
  decodeTwoByteDtc,
  decodeDtcHexResponse,
  decodeJ1939Dm1Hex,
  decodeMode01Pid,
  decodeVoltageResponse,
  decodeVinHexResponse,
  enrichDtcMetadata
};
