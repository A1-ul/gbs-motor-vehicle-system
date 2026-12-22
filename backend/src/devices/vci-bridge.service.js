'use strict';

const { query } = require('../config/database');
const { recordAuditLog } = require('../audit/audit.service');
const diagnosticsService = require('../diagnostics/diagnostics.service');
const {
  decodeDtcHexResponse,
  decodeMode01Pid,
  enrichDtcMetadata
} = require('../../../workshop-bridge/obd2-protocol');

function httpError(statusCode, code, message) {
  const err = new Error(message);
  err.statusCode = statusCode;
  err.code = code;
  return err;
}

function resolveSensorCategory(pid, sensorName) {
  const p = String(pid || '').toUpperCase();
  const n = String(sensorName || '').toLowerCase();
  if (p === '0105' || p === '010F' || n.includes('temp')) return 'TEMPERATURE';
  if (p === '010C' || p === '010D' || n.includes('rpm') || n.includes('speed')) return 'SPEED_RPM';
  if (p === '0142' || n.includes('volt')) return 'VOLTAGE';
  if (p === '0111' || n.includes('throttle') || n.includes('position')) return 'POSITION';
  if (p === '0110' || p === '0104' || n.includes('maf') || n.includes('load') || n.includes('fuel')) return 'FUEL_RATE';
  return 'EMISSIONS';
}

/**
 * Ingests real live hardware frames streamed from the mechanic/engineer's
 * browser WebSerial / WebBluetooth scanner or Local Workshop VCI Bridge Agent,
 * persists live sensor readings in PostgreSQL, and runs the Automatic Full-System Scan
 * & Root-Cause Engine so the mechanic immediately gets 3D part localization & fix steps.
 */
async function ingestLiveVciHardwareScan(tenantId, actor, payload) {
  const machineRes = await query(
    'SELECT id, vin_or_serial, registration_plate FROM registered_machines WHERE id = $1 AND tenant_id = $2 LIMIT 1',
    [payload.machineId, tenantId]
  );
  if (machineRes.rows.length === 0) {
    throw httpError(404, 'MACHINE_NOT_FOUND', 'Registered vehicle/machine not found for this organization.');
  }

  // 1. Decode any raw hex Mode 03/07 DTC frames + merge explicitly decoded DTCs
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

  // 3. Persist real live sensor readings in PostgreSQL `sensor_readings`
  const persistedSensors = [];
  for (const s of sensorMap.values()) {
    const outOfRange =
      (typeof s.minNormal === 'number' && s.value < s.minNormal) ||
      (typeof s.maxNormal === 'number' && s.value > s.maxNormal);
    const category = resolveSensorCategory(s.pid, s.sensorName);
    const ins = await query(
      `INSERT INTO sensor_readings
        (tenant_id, machine_id, sensor_name, sensor_category, measured_value, unit,
         spec_min, spec_max, is_abnormal, cross_sensor_inconsistency)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,FALSE)
       RETURNING id, sensor_name, sensor_category, measured_value, unit, is_abnormal, recorded_at`,
      [
        tenantId,
        payload.machineId,
        s.pid ? `${s.sensorName} (${s.pid})` : s.sensorName,
        category,
        s.value,
        s.unit || 'raw',
        typeof s.minNormal === 'number' ? s.minNormal : null,
        typeof s.maxNormal === 'number' ? s.maxNormal : null,
        Boolean(outOfRange)
      ]
    );
    persistedSensors.push({ ...ins.rows[0], pid: s.pid || null });
  }

  // 4. Enrich every active & pending DTC into structured faults + subsystem statuses
  const detectedFaults = [];
  const subsystemStatusMap = new Map([
    ['Powertrain / Engine ECU', { subsystemName: 'Powertrain / Engine ECU', status: 'PASS', evidence: { transport: payload.transportType } }],
    ['Engine Cooling System', { subsystemName: 'Engine Cooling System', status: 'PASS', evidence: { transport: payload.transportType } }],
    ['Electrical & Charging', { subsystemName: 'Electrical & Charging', status: 'PASS', evidence: { busVoltageV: payload.busVoltageV ?? null } }]
  ]);

  for (const code of activeSet) {
    const meta = enrichDtcMetadata(code, false);
    detectedFaults.push({
      faultCode: meta.dtcCode,
      subsystem: meta.subsystemName,
      title: meta.title,
      simpleExplanation: `${meta.title}. Next step: ${meta.recommendedCheck}`,
      technicalExplanation: `Active ECU DTC ${meta.dtcCode} read live via ${payload.adapterName} (${payload.protocolDetected || 'OBD-II'}). ${meta.recommendedCheck}`,
      confirmationStatus: meta.classification,
      severity: meta.severity,
      evidenceSummary: { source: 'VCI_HARDWARE_BRIDGE', transportType: payload.transportType, dtcType: 'ACTIVE_MODE_03' }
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
    detectedFaults.push({
      faultCode: meta.dtcCode,
      subsystem: meta.subsystemName,
      title: meta.title,
      simpleExplanation: `Pending fault ${meta.dtcCode}: ${meta.title}. Verify: ${meta.recommendedCheck}`,
      technicalExplanation: `Pending ECU DTC ${meta.dtcCode} (Mode 07) read live via ${payload.adapterName}. ${meta.recommendedCheck}`,
      confirmationStatus: meta.classification,
      severity: meta.severity,
      evidenceSummary: { source: 'VCI_HARDWARE_BRIDGE', transportType: payload.transportType, dtcType: 'PENDING_MODE_07' }
    });
    if (!subsystemStatusMap.has(meta.subsystemName) || subsystemStatusMap.get(meta.subsystemName).status === 'PASS') {
      subsystemStatusMap.set(meta.subsystemName, {
        subsystemName: meta.subsystemName,
        status: 'WARNING',
        evidence: { dtcCode: meta.dtcCode, pending: true }
      });
    }
  }

  if (typeof payload.busVoltageV === 'number' && payload.busVoltageV < 11.8) {
    subsystemStatusMap.set('Electrical & Charging', {
      subsystemName: 'Electrical & Charging',
      status: 'WARNING',
      evidence: { busVoltageV: payload.busVoltageV, warning: 'LOW_BUS_VOLTAGE' }
    });
  }

  // 5. Execute authoritative Automatic Full-System Scan & Engine Health Restoration
  const fullScan = await diagnosticsService.runAutomaticFullScan(tenantId, actor, {
    machineId: payload.machineId,
    connectionId: payload.connectionId || undefined,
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
      vinDetected: payload.vinDetected || null,
      activeDtcsCount: activeSet.size,
      pendingDtcsCount: pendingSet.size,
      liveSensorsPersisted: persistedSensors.length
    }
  });

  return {
    vciBridgeSummary: {
      transportType: payload.transportType,
      adapterName: payload.adapterName,
      protocolDetected: payload.protocolDetected || 'OBD_II_EOBD',
      busVoltageV: payload.busVoltageV ?? null,
      vinDetected: payload.vinDetected || null,
      activeDtcsCount: activeSet.size,
      pendingDtcsCount: pendingSet.size,
      liveSensorsPersisted: persistedSensors.length
    },
    persistedSensors,
    ...fullScan
  };
}

module.exports = {
  ingestLiveVciHardwareScan
};
