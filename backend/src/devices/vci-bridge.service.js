'use strict';

const { query } = require('../config/database');
const { recordAuditLog } = require('../audit/audit.service');
const diagnosticsService = require('../diagnostics/diagnostics.service');
const {
  decodeDtcHexResponse,
  decodeJ1939Dm1Hex,
  decodeMode01Pid,
  enrichDtcMetadata
} = require('../../../workshop-bridge/obd2-protocol');

const HEAVY_24V_CATEGORIES = new Set([
  'HEAVY_EQUIPMENT', 'TRUCK', 'BUS', 'INDUSTRIAL', 'MINING', 'AGRICULTURE', 'CONSTRUCTION', 'EARTHMOVING'
]);

function httpError(statusCode, code, message) {
  const err = new Error(message);
  err.statusCode = statusCode;
  err.code = code;
  return err;
}

function resolveSensorCategory(pid, sensorName) {
  const p = String(pid || '').toUpperCase();
  const n = String(sensorName || '').toLowerCase();
  if (n.includes('hydraulic')) return 'HYDRAULIC_PRESSURE';
  if (n.includes('oil') && n.includes('press')) return 'OIL_PRESSURE';
  if (p === '0105' || p === '010F' || p === '015C' || n.includes('temp')) return 'TEMPERATURE';
  if (p === '010C' || p === '010D' || n.includes('rpm') || n.includes('speed')) return 'SPEED_RPM';
  if (p === '0142' || n.includes('volt')) return 'VOLTAGE';
  if (p === '0111' || n.includes('throttle') || n.includes('position')) return 'POSITION';
  if (p === '0123' || p === '010B' || n.includes('press') || n.includes('boost') || n.includes('rail')) return 'PRESSURE';
  if (p === '0110' || p === '0104' || n.includes('maf') || n.includes('load') || n.includes('fuel')) return 'FUEL_RATE';
  return 'EMISSIONS';
}

function matchComponentForFault(components, subsystemName, title) {
  if (!Array.isArray(components) || components.length === 0) return null;
  const hay = `${subsystemName || ''} ${title || ''}`.toLowerCase();
  const keywords = [
    ['cool', 'radiator', 'thermostat', 'water pump', 'ect'],
    ['hydraul', 'pump', 'cylinder', 'boom', 'valve'],
    ['fuel', 'rail', 'injector'],
    ['turbo', 'boost', 'intercooler'],
    ['dpf', 'scr', 'def', 'nox', 'egr', 'exhaust'],
    ['oil', 'lubricat'],
    ['ecu', 'ecm', 'can', 'motherboard', 'battery', 'alternator', 'electr'],
    ['brake', 'abs', 'wheel'],
    ['transmiss', 'gear', 'tcm']
  ];
  for (const group of keywords) {
    if (group.some((k) => hay.includes(k))) {
      const hit = components.find((c) => {
        const cText = `${c.name || ''} ${c.component_code || ''} ${c.function_description || ''}`.toLowerCase();
        return group.some((k) => cText.includes(k));
      });
      if (hit) return hit.id;
    }
  }
  return null;
}

/**
 * Ingests real live hardware frames streamed from the mechanic/engineer's
 * browser WebSerial / WebBluetooth scanner or Local Workshop VCI Bridge Agent,
 * persists live sensor readings in PostgreSQL, evaluates 12V/24V bus health,
 * matches 3D Digital Twin components, and runs the Automatic Full-System Scan
 * & Root-Cause Engine with instant step-by-step repair intelligence.
 */
async function ingestLiveVciHardwareScan(tenantId, actor, payload) {
  const machineRes = await query(
    `SELECT rm.id, rm.vin_or_serial, rm.registration_plate, rm.generation_id,
            mm.model_name, mm.machine_category, mm.powertrain_type,
            mfr.name AS manufacturer_name
     FROM registered_machines rm
     JOIN machine_models mm ON mm.id = rm.model_id
     JOIN manufacturers mfr ON mfr.id = mm.manufacturer_id
     WHERE rm.id = $1 AND rm.tenant_id = $2 LIMIT 1`,
    [payload.machineId, tenantId]
  );
  if (machineRes.rows.length === 0) {
    throw httpError(404, 'MACHINE_NOT_FOUND', 'Registered vehicle/machine not found for this organization.');
  }
  const machine = machineRes.rows[0];
  const isHeavy24V = HEAVY_24V_CATEGORIES.has(String(machine.machine_category || '').toUpperCase());

  const componentsRes = await query(
    'SELECT id, component_code, name, function_description FROM components WHERE generation_id = $1',
    [machine.generation_id]
  );
  const generationComponents = componentsRes.rows || [];

  // 1. Decode any raw hex Mode 03/07 & J1939 DM1 DTC frames + merge explicitly decoded DTCs
  const activeSet = new Set(
    (payload.activeDtcs || [])
      .map((c) => String(typeof c === 'string' ? c : c.dtcCode).trim().toUpperCase())
      .filter(Boolean)
  );
  const pendingSet = new Set(
    (payload.pendingDtcs || [])
      .map((c) => String(typeof c === 'string' ? c : c.dtcCode).trim().toUpperCase())
      .filter(Boolean)
  );

  if (payload.rawDtcHex?.mode03) {
    for (const c of decodeDtcHexResponse(payload.rawDtcHex.mode03, 0x43)) activeSet.add(c);
  }
  if (payload.rawDtcHex?.mode07) {
    for (const c of decodeDtcHexResponse(payload.rawDtcHex.mode07, 0x47)) pendingSet.add(c);
  }
  if (payload.rawDtcHex?.j1939Dm1) {
    for (const c of decodeJ1939Dm1Hex(payload.rawDtcHex.j1939Dm1)) activeSet.add(c);
  }

  // 2. Decode any raw Mode 01 PID hex frames + merge explicitly decoded live sensors
  const sensorMap = new Map();
  for (const s of payload.liveSensors || []) {
    if (s && s.sensorName && typeof s.value === 'number' && !Number.isNaN(s.value)) {
      sensorMap.set(s.pid || s.sensorName, s);
    }
  }
  if (payload.rawPidResponses && typeof payload.rawPidResponses === 'object') {
    for (const [pid, rawHex] of Object.entries(payload.rawPidResponses)) {
      const decoded = decodeMode01Pid(pid, rawHex);
      if (decoded) sensorMap.set(decoded.pid, decoded);
    }
  }

  // 3. Persist real live sensor readings in PostgreSQL `sensor_readings` + raise abnormal alerts
  const persistedSensors = [];
  const abnormalSensors = [];
  for (const s of sensorMap.values()) {
    let minNormal = typeof s.minNormal === 'number' ? s.minNormal : null;
    let maxNormal = typeof s.maxNormal === 'number' ? s.maxNormal : null;
    if (isHeavy24V && (s.pid === '0142' || String(s.sensorName || '').toLowerCase().includes('volt')) && minNormal === 11.8) {
      minNormal = 23.0;
      maxNormal = 29.5;
    }

    const outOfRange =
      (minNormal !== null && s.value < minNormal) ||
      (maxNormal !== null && s.value > maxNormal);
    const category = resolveSensorCategory(s.pid, s.sensorName);
    const ins = await query(
      `INSERT INTO sensor_readings
        (tenant_id, machine_id, sensor_name, sensor_category, measured_value, unit,
         spec_min, spec_max, is_abnormal, cross_sensor_inconsistency)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,FALSE)
       RETURNING id, sensor_name, sensor_category, measured_value, unit, spec_min, spec_max, is_abnormal, recorded_at`,
      [
        tenantId,
        payload.machineId,
        s.pid ? `${s.sensorName} (${s.pid})` : s.sensorName,
        category,
        s.value,
        s.unit || 'raw',
        minNormal,
        maxNormal,
        Boolean(outOfRange)
      ]
    );
    const row = { ...ins.rows[0], pid: s.pid || null };
    persistedSensors.push(row);
    if (outOfRange) {
      abnormalSensors.push(row);
      await query(
        `INSERT INTO early_warnings (tenant_id, machine_id, warning_type, severity, message, trigger_metrics)
         VALUES ($1,$2,$3,$4,$5,$6)`,
        [
          tenantId,
          payload.machineId,
          `VCI_ABNORMAL_${category}`,
          ['TEMPERATURE', 'OIL_PRESSURE', 'HYDRAULIC_PRESSURE'].includes(category) ? 'HIGH' : 'MEDIUM',
          `Live VCI sensor out of OEM range on ${row.sensor_name}: ${row.measured_value} ${row.unit} (expected ${minNormal ?? '-'} to ${maxNormal ?? '-'}).`,
          JSON.stringify({ sensorName: row.sensor_name, measuredValue: Number(row.measured_value), unit: row.unit, transport: payload.transportType })
        ]
      ).catch(() => {});
    }
  }

  // 4. Enrich every active & pending DTC into structured faults + subsystem statuses + 3D component match
  const detectedFaults = [];
  const intelligentFixGuides = [];
  const subsystemStatusMap = new Map([
    ['Powertrain / Engine ECU', { subsystemName: 'Powertrain / Engine ECU', status: 'PASS', evidence: { transport: payload.transportType } }],
    ['Engine Cooling System', { subsystemName: 'Engine Cooling System', status: 'PASS', evidence: { transport: payload.transportType } }],
    ['Electrical & Charging', { subsystemName: 'Electrical & Charging', status: 'PASS', evidence: { busVoltageV: payload.busVoltageV ?? null, nominalBus: isHeavy24V ? '24V' : '12V' } }]
  ]);
  if (isHeavy24V) {
    subsystemStatusMap.set('Heavy-Duty Hydraulics & Implements', {
      subsystemName: 'Heavy-Duty Hydraulics & Implements',
      status: 'PASS',
      evidence: { transport: payload.transportType }
    });
  }

  for (const code of activeSet) {
    const meta = enrichDtcMetadata(code, false);
    const matchedCompId = matchComponentForFault(generationComponents, meta.subsystemName, meta.title);
    detectedFaults.push({
      componentId: matchedCompId,
      faultCode: meta.dtcCode,
      subsystem: meta.subsystemName,
      title: meta.title,
      simpleExplanation: `${meta.title}. Next step: ${meta.recommendedCheck}`,
      technicalExplanation: `Active ECU DTC ${meta.dtcCode} (${meta.protocolFamily}) read live via ${payload.adapterName} (${payload.protocolDetected || 'OBD-II'}). ${meta.recommendedCheck}`,
      confirmationStatus: meta.classification,
      severity: meta.severity,
      evidenceSummary: {
        source: 'VCI_HARDWARE_BRIDGE',
        transportType: payload.transportType,
        protocolFamily: meta.protocolFamily,
        dtcType: 'ACTIVE_MODE_03_OR_DM1',
        rootCauses: meta.rootCauses,
        fixSteps: meta.fixSteps,
        tools: meta.tools,
        partsToInspect: meta.partsToInspect
      }
    });
    intelligentFixGuides.push({
      faultCode: meta.dtcCode,
      title: meta.title,
      severity: meta.severity,
      subsystem: meta.subsystemName,
      safetyInstruction: meta.safetyInstruction,
      rootCauses: meta.rootCauses,
      fixSteps: meta.fixSteps,
      tools: meta.tools,
      partsToInspect: meta.partsToInspect
    });
    subsystemStatusMap.set(meta.subsystemName, {
      subsystemName: meta.subsystemName,
      status: 'FAULT_DETECTED',
      evidence: { dtcCode: meta.dtcCode, title: meta.title }
    });
  }

  for (const code of pendingSet) {
    if (activeSet.has(code)) continue;
    const meta = enrichDtcMetadata(code, true);
    const matchedCompId = matchComponentForFault(generationComponents, meta.subsystemName, meta.title);
    detectedFaults.push({
      componentId: matchedCompId,
      faultCode: meta.dtcCode,
      subsystem: meta.subsystemName,
      title: meta.title,
      simpleExplanation: `Pending fault ${meta.dtcCode}: ${meta.title}. Verify: ${meta.recommendedCheck}`,
      technicalExplanation: `Pending ECU DTC ${meta.dtcCode} (Mode 07) read live via ${payload.adapterName}. ${meta.recommendedCheck}`,
      confirmationStatus: meta.classification,
      severity: meta.severity,
      evidenceSummary: {
        source: 'VCI_HARDWARE_BRIDGE',
        transportType: payload.transportType,
        protocolFamily: meta.protocolFamily,
        dtcType: 'PENDING_MODE_07',
        rootCauses: meta.rootCauses,
        fixSteps: meta.fixSteps
      }
    });
    intelligentFixGuides.push({
      faultCode: meta.dtcCode,
      title: meta.title,
      severity: meta.severity,
      subsystem: meta.subsystemName,
      safetyInstruction: meta.safetyInstruction,
      rootCauses: meta.rootCauses,
      fixSteps: meta.fixSteps,
      tools: meta.tools,
      partsToInspect: meta.partsToInspect
    });
    if (!subsystemStatusMap.has(meta.subsystemName) || subsystemStatusMap.get(meta.subsystemName).status === 'PASS') {
      subsystemStatusMap.set(meta.subsystemName, {
        subsystemName: meta.subsystemName,
        status: 'WARNING',
        evidence: { dtcCode: meta.dtcCode, pending: true }
      });
    }
  }

  // Reflect abnormal live sensors directly into subsystem health so scan never reports false PASS
  for (const abn of abnormalSensors) {
    const targetSub =
      abn.sensor_category === 'TEMPERATURE' ? 'Engine Cooling System'
        : abn.sensor_category === 'HYDRAULIC_PRESSURE' ? 'Heavy-Duty Hydraulics & Implements'
          : abn.sensor_category === 'VOLTAGE' ? 'Electrical & Charging'
            : 'Powertrain / Engine ECU';
    const existing = subsystemStatusMap.get(targetSub);
    if (!existing || existing.status === 'PASS') {
      subsystemStatusMap.set(targetSub, {
        subsystemName: targetSub,
        status: 'WARNING',
        evidence: { abnormalSensor: abn.sensor_name, measuredValue: Number(abn.measured_value), unit: abn.unit }
      });
    }
  }

  const minVoltage = isHeavy24V ? 23.0 : 11.8;
  const maxVoltage = isHeavy24V ? 29.5 : 15.2;
  if (typeof payload.busVoltageV === 'number' && (payload.busVoltageV < minVoltage || payload.busVoltageV > maxVoltage)) {
    subsystemStatusMap.set('Electrical & Charging', {
      subsystemName: 'Electrical & Charging',
      status: 'WARNING',
      evidence: {
        busVoltageV: payload.busVoltageV,
        nominalSystem: isHeavy24V ? '24V_HEAVY_DUTY' : '12V_AUTOMOTIVE',
        warning: payload.busVoltageV < minVoltage ? 'LOW_BUS_VOLTAGE' : 'HIGH_BUS_VOLTAGE'
      }
    });
  }

  // 5. Execute authoritative Automatic Full-System Scan & Engine Health Restoration
  const fullScan = await diagnosticsService.runAutomaticFullScan(tenantId, actor, {
    machineId: payload.machineId,
    connectionId: payload.connectionId || undefined,
    scanType: isHeavy24V ? 'HEAVY_DUTY_EXCAVATOR' : 'AUTOMATIC_FULL_SCAN',
    subsystems: Array.from(subsystemStatusMap.values()),
    detectedFaults,
    unsupportedSystems: payload.unsupportedSystems || [],
    incompleteTests: payload.incompleteTests || []
  });

  await recordAuditLog({
    tenantId,
    actorType: 'USER',
    actorId: actor.id,
    actorRole: actor.roleCode,
    action: 'VCI_HARDWARE_BRIDGE_LIVE_SCAN_INGESTED',
    entityType: 'diagnostic_scans',
    entityId: fullScan.scan?.id || payload.machineId,
    afterState: {
      transportType: payload.transportType,
      adapterName: payload.adapterName,
      protocolDetected: payload.protocolDetected,
      busVoltageV: payload.busVoltageV || null,
      nominalBusVoltage: isHeavy24V ? '24V' : '12V',
      vinDetected: payload.vinDetected || null,
      activeDtcsCount: activeSet.size,
      pendingDtcsCount: pendingSet.size,
      liveSensorsPersisted: persistedSensors.length,
      abnormalSensorsCount: abnormalSensors.length
    }
  });

  return {
    vciBridgeSummary: {
      transportType: payload.transportType,
      adapterName: payload.adapterName,
      protocolDetected: payload.protocolDetected || (isHeavy24V ? 'SAE_J1939' : 'OBD_II_EOBD'),
      nominalBusVoltage: isHeavy24V ? '24V' : '12V',
      busVoltageV: payload.busVoltageV ?? null,
      vinDetected: payload.vinDetected || null,
      activeDtcsCount: activeSet.size,
      pendingDtcsCount: pendingSet.size,
      liveSensorsPersisted: persistedSensors.length,
      abnormalSensorsCount: abnormalSensors.length
    },
    persistedSensors,
    intelligentFixGuides,
    ...fullScan
  };
}

module.exports = {
  ingestLiveVciHardwareScan
};
