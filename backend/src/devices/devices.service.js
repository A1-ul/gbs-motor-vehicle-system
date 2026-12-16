'use strict';

const { query } = require('../config/database');
const { recordAuditLog, recordActivity } = require('../audit/audit.service');
const { getSocketServer } = require('../realtime/socket.server');
const { getHardwareBridgeStatus, evaluateHandshakeInput } = require('./hardware-bridge.adapter');
const repo = require('./devices.repository');

function httpError(statusCode, code, message, details = null) {
  const err = new Error(message);
  err.statusCode = statusCode;
  err.code = code;
  if (details) err.details = details;
  return err;
}

async function listDiagnosticCables() {
  return repo.listAllCables();
}

/**
 * Matches verified visual diagnostic cables and exact vehicle/machine diagnostic port locations.
 * Never guesses: if a generation lacks a documented port location, discloses it truthfully.
 */
async function matchVisualCableAndPort(tenantId, { machineId = null, generationId = null, machineCategory = null, protocolCode = null }) {
  let machine = null;
  let genMeta = null;
  let targetGenerationId = generationId;
  let targetCategory = machineCategory;

  if (machineId) {
    machine = await repo.findMachineForTenant(tenantId, machineId);
    if (!machine) {
      throw httpError(404, 'MACHINE_NOT_FOUND', 'Registered machine not found in your organization.');
    }
    targetGenerationId = machine.generation_id;
    targetCategory = machine.machine_category;
  } else if (generationId) {
    genMeta = await repo.findGenerationMetadata(generationId);
    if (!genMeta) {
      throw httpError(404, 'GENERATION_NOT_FOUND', 'Machine generation record not found.');
    }
    targetCategory = genMeta.machine_category;
  }

  const allCables = await repo.listAllCables();
  const portLocations = targetGenerationId
    ? await repo.listPortLocationsByGeneration(targetGenerationId)
    : [];

  const compatibleCables = allCables.filter((cable) => {
    const cats = Array.isArray(cable.supported_machine_categories) ? cable.supported_machine_categories : [];
    const protos = Array.isArray(cable.supported_protocols) ? cable.supported_protocols : [];
    const catMatch = !targetCategory || cats.includes(targetCategory);
    const protoMatch = !protocolCode || protos.includes(protocolCode);
    return catMatch && protoMatch;
  });

  const incompatibleCables = allCables
    .filter((c) => !compatibleCables.some((m) => m.id === c.id))
    .map((c) => ({
      cableId: c.id,
      cableCode: c.cable_code,
      cableName: c.cable_name,
      incompatibilityWarning: c.incompatibility_warning
    }));

  const protocolProfiles = machine
    ? await repo.listManufacturerProtocolProfiles(machine.manufacturer_id)
    : (genMeta ? await repo.listManufacturerProtocolProfiles(genMeta.manufacturer_id) : []);

  return {
    machine: machine || genMeta || null,
    targetCategory: targetCategory || 'ALL',
    compatibleCables,
    incompatibleCables,
    portLocationDocumented: portLocations.length > 0,
    portLocations,
    protocolProfiles,
    verificationNotice: portLocations.length === 0 && targetGenerationId
      ? 'Exact interior port socket photograph/zone for this generation is not yet documented in reference catalog; follow cable connector shape verification before connecting.'
      : null
  };
}

async function listProtocolHub(manufacturerId = null) {
  const [protocols, profiles] = await Promise.all([
    repo.listProtocols(),
    repo.listManufacturerProtocolProfiles(manufacturerId)
  ]);
  return { protocols, manufacturerProfiles: profiles };
}

async function checkProtocolCompatibility(tenantId, { machineId = null, manufacturerId = null, protocolCode }) {
  let targetMfrId = manufacturerId;
  let machine = null;
  if (machineId) {
    machine = await repo.findMachineForTenant(tenantId, machineId);
    if (!machine) throw httpError(404, 'MACHINE_NOT_FOUND', 'Registered machine not found.');
    targetMfrId = machine.manufacturer_id;
  }

  const allProtocols = await repo.listProtocols();
  const protocol = allProtocols.find((p) => p.code === protocolCode);
  if (!protocol) {
    throw httpError(404, 'PROTOCOL_NOT_FOUND', `Unsupported protocol code: ${protocolCode}`);
  }

  const profiles = targetMfrId ? await repo.listManufacturerProtocolProfiles(targetMfrId) : [];
  const exactProfile = profiles.find((p) => p.protocol_code === protocolCode) || null;
  const domainMatches = machine
    ? (Array.isArray(protocol.applicable_domains) && protocol.applicable_domains.includes(machine.machine_category))
    : true;

  return {
    protocol,
    machine,
    manufacturerId: targetMfrId || null,
    supported: Boolean(exactProfile) || domainMatches,
    hasManufacturerProfile: Boolean(exactProfile),
    requiresOemLicense: exactProfile ? exactProfile.requires_oem_license : (protocolCode === 'MANUFACTURER_PROPRIETARY'),
    supportedFunctions: exactProfile ? exactProfile.supported_functions : [],
    unsupportedFunctionsDisclosure: exactProfile
      ? exactProfile.unsupported_functions_disclosure
      : ['Manufacturer-specific calibration/flash capabilities undisclosed without OEM protocol package'],
    truthfulNotice: exactProfile
      ? null
      : `Standard ${protocol.standard_name} domain check ${domainMatches ? 'matched' : 'NOT matched'}; proprietary OEM functions require an expandable Manufacturer Protocol Package.`
  };
}

async function addProtocolPackage(tenantId, actor, payload) {
  const pkg = await repo.upsertManufacturerProtocolProfile(payload);
  await recordAuditLog({
    tenantId,
    actorType: 'USER',
    actorId: actor.id,
    actorRole: actor.roleCode,
    action: 'PROTOCOL_PACKAGE_REGISTERED',
    entityType: 'manufacturer_protocol_profiles',
    entityId: pkg.id,
    afterState: payload
  });
  return pkg;
}

async function listHardwareRegistry(tenantId) {
  const devices = await repo.listTenantHardwareDevices(tenantId);
  return {
    bridgeStatus: getHardwareBridgeStatus(),
    devices
  };
}

async function registerHardwareDevice(tenantId, actor, payload) {
  const device = await repo.insertHardwareDevice(tenantId, payload);
  await recordAuditLog({
    tenantId,
    actorType: 'USER',
    actorId: actor.id,
    actorRole: actor.roleCode,
    action: 'HARDWARE_DEVICE_REGISTERED',
    entityType: 'hardware_devices',
    entityId: device.id,
    afterState: { serialNumber: device.serial_number, category: device.hardware_category, operationMode: device.operation_mode }
  });
  return device;
}

async function verifyHardwareIsolation(tenantId, actor, deviceId, payload) {
  const existing = await repo.findTenantHardwareDevice(tenantId, deviceId);
  if (!existing) throw httpError(404, 'HARDWARE_DEVICE_NOT_FOUND', 'Diagnostic hardware unit not found.');

  const res = await query(
    `UPDATE hardware_devices
     SET electrical_isolation_verified = $3,
         overvoltage_protection_verified = $4,
         last_calibration_at = COALESCE($5, last_calibration_at),
         connection_state = CASE WHEN $3 = TRUE AND $4 = TRUE THEN 'AWAITING_HARDWARE_INTERFACE' ELSE 'UNSUPPORTED_INTERFACE' END
     WHERE id = $1 AND tenant_id = $2
     RETURNING *`,
    [
      deviceId,
      tenantId,
      Boolean(payload.electricalIsolationVerified),
      Boolean(payload.overvoltageProtectionVerified),
      payload.lastCalibrationAt || null
    ]
  );

  await recordAuditLog({
    tenantId,
    actorType: 'USER',
    actorId: actor.id,
    actorRole: actor.roleCode,
    action: 'HARDWARE_ISOLATION_UPDATED',
    entityType: 'hardware_devices',
    entityId: deviceId,
    afterState: res.rows[0]
  });
  return res.rows[0];
}

async function authorizeActiveTest(tenantId, actor, deviceId, payload, safetyAdvisories = []) {
  const device = await repo.findTenantHardwareDevice(tenantId, deviceId);
  if (!device) throw httpError(404, 'HARDWARE_DEVICE_NOT_FOUND', 'Diagnostic hardware unit not found.');

  const machine = await repo.findMachineForTenant(tenantId, payload.machineId);
  if (!machine) throw httpError(404, 'MACHINE_NOT_FOUND', 'Registered machine not found.');

  if (!device.electrical_isolation_verified || !device.overvoltage_protection_verified) {
    throw httpError(422, 'HARDWARE_ISOLATION_NOT_VERIFIED', 'Cannot activate bidirectional testing until electrical isolation and overvoltage protection are verified.');
  }

  const expiresAt = new Date(Date.now() + (Number(payload.durationMinutes || 30)) * 60 * 1000).toISOString();

  const authRes = await query(
    `INSERT INTO active_test_authorizations
      (tenant_id, machine_id, hardware_device_id, authorized_by_user_id, test_procedure_code,
       oem_procedure_reference, safety_isolation_confirmed, expires_at)
     VALUES ($1, $2, $3, $4, $5, $6, TRUE, $7)
     RETURNING *`,
    [
      tenantId,
      machine.id,
      device.id,
      actor.id,
      payload.testProcedureCode,
      payload.oemProcedureReference,
      expiresAt
    ]
  );

  const updDev = await query(
    `UPDATE hardware_devices SET operation_mode = 'AUTHORIZED_ACTIVE_TEST' WHERE id = $1 AND tenant_id = $2 RETURNING *`,
    [device.id, tenantId]
  );

  await recordAuditLog({
    tenantId,
    actorType: 'USER',
    actorId: actor.id,
    actorRole: actor.roleCode,
    action: 'HARDWARE_ACTIVE_TEST_AUTHORIZED',
    entityType: 'active_test_authorizations',
    entityId: authRes.rows[0].id,
    afterState: { deviceId: device.id, machineId: machine.id, testProcedureCode: payload.testProcedureCode, expiresAt }
  });

  return {
    authorization: authRes.rows[0],
    device: updDev.rows[0],
    safetyAdvisories
  };
}

async function revertHardwareToReadOnly(tenantId, actor, deviceId) {
  const res = await query(
    `UPDATE hardware_devices SET operation_mode = 'READ_ONLY' WHERE id = $1 AND tenant_id = $2 RETURNING *`,
    [deviceId, tenantId]
  );
  if (res.rows.length === 0) throw httpError(404, 'HARDWARE_DEVICE_NOT_FOUND', 'Diagnostic hardware unit not found.');
  await recordAuditLog({
    tenantId,
    actorType: 'USER',
    actorId: actor.id,
    actorRole: actor.roleCode,
    action: 'HARDWARE_REVERTED_READ_ONLY',
    entityType: 'hardware_devices',
    entityId: deviceId
  });
  return res.rows[0];
}

async function connectMachine(tenantId, actor, payload) {
  const machine = await repo.findMachineForTenant(tenantId, payload.machineId);
  if (!machine) throw httpError(404, 'MACHINE_NOT_FOUND', 'Registered machine not found.');

  const cable = await repo.findCableById(payload.cableId);
  if (!cable) throw httpError(404, 'CABLE_NOT_FOUND', 'Diagnostic cable record not found.');

  const supportedCats = Array.isArray(cable.supported_machine_categories) ? cable.supported_machine_categories : [];
  const supportedProtos = Array.isArray(cable.supported_protocols) ? cable.supported_protocols : [];

  const categoryMatch = supportedCats.includes(machine.machine_category);
  const protocolMatch = supportedProtos.includes(payload.protocolCode);

  if (!categoryMatch || !protocolMatch) {
    const recommended = (await repo.listAllCables()).filter((c) => {
      const cats = Array.isArray(c.supported_machine_categories) ? c.supported_machine_categories : [];
      const protos = Array.isArray(c.supported_protocols) ? c.supported_protocols : [];
      return cats.includes(machine.machine_category) && protos.includes(payload.protocolCode);
    });

    const msg = `WRONG CABLE BLOCKED: Cable ${cable.cable_code} (${cable.vehicle_end_connector}) is incompatible with ${machine.machine_category} / ${payload.protocolCode}. ${cable.incompatibility_warning}`;
    const blockedRecord = await repo.insertDeviceConnection({
      tenantId,
      machineId: machine.id,
      initiatedByUserId: actor.id,
      cableId: cable.id,
      hardwareDeviceId: payload.hardwareDeviceId || null,
      protocolCode: payload.protocolCode,
      cableCompatibilityVerified: false,
      wrongCableBlocked: true,
      handshakeVerified: false,
      connectionStatus: 'CABLE_MISMATCH_BLOCKED',
      feedbackMessage: msg
    });

    await recordAuditLog({
      tenantId,
      actorType: 'USER',
      actorId: actor.id,
      actorRole: actor.roleCode,
      action: 'WRONG_DIAGNOSTIC_CABLE_BLOCKED',
      entityType: 'device_connections',
      entityId: blockedRecord.id,
      afterState: { cableCode: cable.cable_code, machineCategory: machine.machine_category, protocolCode: payload.protocolCode }
    });

    throw httpError(422, 'CABLE_MISMATCH_BLOCKED', msg, {
      connectionRecord: blockedRecord,
      recommendedCables: recommended.map((r) => ({ id: r.id, cableCode: r.cable_code, cableName: r.cable_name }))
    });
  }

  let hardwareDevice = null;
  if (payload.hardwareDeviceId) {
    hardwareDevice = await repo.findTenantHardwareDevice(tenantId, payload.hardwareDeviceId);
    if (!hardwareDevice) {
      throw httpError(404, 'HARDWARE_DEVICE_NOT_FOUND', 'Selected GBS diagnostic hardware unit not found.');
    }
  }

  const protoCheck = await checkProtocolCompatibility(tenantId, {
    machineId: machine.id,
    protocolCode: payload.protocolCode
  });

  if (!protoCheck.supported) {
    const unsupportedRecord = await repo.insertDeviceConnection({
      tenantId,
      machineId: machine.id,
      initiatedByUserId: actor.id,
      cableId: cable.id,
      hardwareDeviceId: hardwareDevice ? hardwareDevice.id : null,
      protocolCode: payload.protocolCode,
      cableCompatibilityVerified: true,
      wrongCableBlocked: false,
      handshakeVerified: false,
      connectionStatus: 'UNSUPPORTED_INTERFACE',
      feedbackMessage: `Protocol ${payload.protocolCode} is not supported for ${machine.manufacturer_name} ${machine.model_name} (${machine.machine_category}).`
    });
    throw httpError(422, 'UNSUPPORTED_PROTOCOL_INTERFACE', unsupportedRecord.feedbackMessage, {
      connectionRecord: unsupportedRecord,
      protocolCheck: protoCheck
    });
  }

  const bridgeStatus = getHardwareBridgeStatus();
  const evalResult = evaluateHandshakeInput({
    bridgeStatus,
    hardwareDevice,
    handshakeFrame: payload.handshakeFrame || null
  });

  const conn = await repo.insertDeviceConnection({
    tenantId,
    machineId: machine.id,
    initiatedByUserId: actor.id,
    cableId: cable.id,
    hardwareDeviceId: hardwareDevice ? hardwareDevice.id : null,
    protocolCode: payload.protocolCode,
    cableCompatibilityVerified: true,
    wrongCableBlocked: false,
    handshakeVerified: evalResult.handshakeVerified,
    connectionStatus: evalResult.connectionStatus,
    feedbackMessage: evalResult.feedbackMessage
  });

  if (hardwareDevice) {
    const nextDevState = evalResult.connectionStatus === 'CONNECTED_READ_ONLY'
      ? 'CONNECTED_VERIFIED'
      : (evalResult.connectionStatus === 'UNSUPPORTED_INTERFACE' ? 'UNSUPPORTED_INTERFACE' : 'AWAITING_HARDWARE_INTERFACE');
    await query(
      `UPDATE hardware_devices SET connection_state = $2, operation_mode = 'READ_ONLY' WHERE id = $1`,
      [hardwareDevice.id, nextDevState]
    );
  }

  await recordActivity({
    tenantId,
    userId: actor.id,
    moduleName: 'M01_Universal_Connection_Engine',
    activityDescription: `${evalResult.connectionStatus}: ${machine.vin_or_serial} via ${cable.cable_code} (${payload.protocolCode})`,
    metadata: { connectionId: conn.id, bridgeStatus: bridgeStatus.status }
  });

  return {
    connection: conn,
    bridgeStatus,
    protocolCompatibility: protoCheck
  };
}

async function disconnectMachine(tenantId, actor, connectionId) {
  const res = await query(
    `UPDATE device_connections
     SET connection_status = 'DISCONNECTED', disconnected_at = NOW()
     WHERE id = $1 AND tenant_id = $2
     RETURNING *`,
    [connectionId, tenantId]
  );
  if (res.rows.length === 0) throw httpError(404, 'CONNECTION_NOT_FOUND', 'Device connection session not found.');
  await recordActivity({
    tenantId,
    userId: actor.id,
    moduleName: 'M01_Universal_Connection_Engine',
    activityDescription: `Disconnected session ${connectionId}`
  });
  return res.rows[0];
}

function analyzeMotherboardMeasurements(payload) {
  const anomalies = [];
  if (payload.voltageV !== undefined && payload.voltageV !== null) {
    if (payload.expectedVoltageMinV !== undefined && payload.voltageV < payload.expectedVoltageMinV) {
      anomalies.push({
        type: 'UNDERVOLTAGE_RAIL',
        severity: 'HIGH',
        message: `Measured rail ${payload.voltageV}V is below minimum spec ${payload.expectedVoltageMinV}V — inspect power regulator, battery supply, or corroded ground.`
      });
    }
    if (payload.expectedVoltageMaxV !== undefined && payload.voltageV > payload.expectedVoltageMaxV) {
      anomalies.push({
        type: 'OVERVOLTAGE_SURGE',
        severity: 'CRITICAL',
        message: `Measured rail ${payload.voltageV}V exceeds maximum spec ${payload.expectedVoltageMaxV}V — inspect alternator regulator / VRM immediately.`
      });
    }
  }
  if (payload.boardTempC !== undefined && payload.boardTempC >= 90) {
    anomalies.push({
      type: 'BOARD_THERMAL_OVERLOAD',
      severity: payload.boardTempC >= 105 ? 'CRITICAL' : 'HIGH',
      message: `ECU/Motherboard temperature ${payload.boardTempC}C indicates thermal stress or failing heatsink/cooling fan.`
    });
  }
  if (payload.busIntegrityStatus !== 'NORMAL') {
    anomalies.push({
      type: `BUS_${payload.busIntegrityStatus}`,
      severity: ['SHORT_CIRCUIT', 'OPEN_CIRCUIT'].includes(payload.busIntegrityStatus) ? 'CRITICAL' : 'HIGH',
      message: `Communication/electrical bus fault detected: ${payload.busIntegrityStatus}. Check wiring harness continuity, terminating resistors, and connector pins.`
    });
  }

  return {
    anomalyCount: anomalies.length,
    healthy: anomalies.length === 0,
    anomalies,
    assessedAt: new Date().toISOString()
  };
}

async function recordMotherboardReading(tenantId, actor, payload) {
  const machine = await repo.findMachineForTenant(tenantId, payload.machineId);
  if (!machine) throw httpError(404, 'MACHINE_NOT_FOUND', 'Registered machine not found.');

  const assessment = analyzeMotherboardMeasurements(payload);
  const reading = await repo.insertMotherboardReading({
    tenantId,
    machineId: machine.id,
    connectionId: payload.connectionId || null,
    boardIdentifier: payload.boardIdentifier,
    voltageV: payload.voltageV,
    expectedVoltageMinV: payload.expectedVoltageMinV,
    expectedVoltageMaxV: payload.expectedVoltageMaxV,
    currentA: payload.currentA,
    resistanceOhm: payload.resistanceOhm,
    boardTempC: payload.boardTempC,
    busIntegrityStatus: payload.busIntegrityStatus,
    findings: assessment
  });

  const io = getSocketServer();
  if (io) {
    io.of('/telemetry').to(`tenant:${tenantId}`).emit('telemetry:motherboard', {
      machineId: machine.id,
      reading,
      assessment
    });
  }

  await recordActivity({
    tenantId,
    userId: actor.id,
    moduleName: 'M02_Motherboard_Intelligence_Engine',
    activityDescription: `Recorded ${payload.boardIdentifier} telemetry (${payload.busIntegrityStatus}) for ${machine.vin_or_serial}`
  });

  return { reading, assessment };
}

async function getMotherboardReadings(tenantId, machineId, limit) {
  const machine = await repo.findMachineForTenant(tenantId, machineId);
  if (!machine) throw httpError(404, 'MACHINE_NOT_FOUND', 'Registered machine not found.');
  const readings = await repo.listMotherboardReadings(tenantId, machineId, limit);
  return { machine, readings };
}

async function recordSignalCapture(tenantId, actor, payload) {
  const machine = await repo.findMachineForTenant(tenantId, payload.machineId);
  if (!machine) throw httpError(404, 'MACHINE_NOT_FOUND', 'Registered machine not found.');

  const outOfVoltageBounds =
    payload.peakVoltageV !== undefined &&
    payload.expectedMaxPeakVoltageV !== undefined &&
    payload.peakVoltageV > payload.expectedMaxPeakVoltageV;

  const anomalyDetected = Boolean(payload.anomalyDetected) || outOfVoltageBounds;

  const capture = await repo.insertSignalCapture({
    tenantId,
    machineId: machine.id,
    channelName: payload.channelName,
    sampleRateHz: payload.sampleRateHz,
    peakVoltageV: payload.peakVoltageV,
    frequencyHz: payload.frequencyHz,
    waveformSummary: {
      ...(payload.waveformSummary || {}),
      outOfVoltageBounds,
      expectedMaxPeakVoltageV: payload.expectedMaxPeakVoltageV ?? null
    },
    anomalyDetected
  });

  const io = getSocketServer();
  if (io) {
    io.of('/telemetry').to(`tenant:${tenantId}`).emit('telemetry:signal-capture', {
      machineId: machine.id,
      capture
    });
  }

  return capture;
}

async function getSignalCaptures(tenantId, machineId, limit) {
  const machine = await repo.findMachineForTenant(tenantId, machineId);
  if (!machine) throw httpError(404, 'MACHINE_NOT_FOUND', 'Registered machine not found.');
  const captures = await repo.listSignalCaptures(tenantId, machineId, limit);
  return { machine, captures };
}

module.exports = {
  listDiagnosticCables,
  matchVisualCableAndPort,
  listProtocolHub,
  checkProtocolCompatibility,
  addProtocolPackage,
  listHardwareRegistry,
  registerHardwareDevice,
  verifyHardwareIsolation,
  authorizeActiveTest,
  revertHardwareToReadOnly,
  connectMachine,
  disconnectMachine,
  listConnections: repo.listDeviceConnections,
  recordMotherboardReading,
  getMotherboardReadings,
  recordSignalCapture,
  getSignalCaptures
};
