'use strict';

const { query } = require('../config/database');

async function listAllCables() {
  const res = await query('SELECT * FROM diagnostic_cables ORDER BY cable_code ASC');
  return res.rows;
}

async function findCableById(cableId) {
  const res = await query('SELECT * FROM diagnostic_cables WHERE id = $1', [cableId]);
  return res.rows[0] || null;
}

async function findMachineForTenant(tenantId, machineId) {
  const res = await query(
    `SELECT rm.*, mm.model_code, mm.model_name, mm.machine_category, mm.heavy_category, mm.powertrain_type,
            mfr.id AS manufacturer_id, mfr.code AS manufacturer_code, mfr.name AS manufacturer_name,
            mg.generation_code, mg.year_start, mg.year_end, mg.blueprint_revision
     FROM registered_machines rm
     JOIN machine_models mm ON mm.id = rm.model_id
     JOIN manufacturers mfr ON mfr.id = mm.manufacturer_id
     JOIN machine_generations mg ON mg.id = rm.generation_id
     WHERE rm.id = $1 AND rm.tenant_id = $2`,
    [machineId, tenantId]
  );
  return res.rows[0] || null;
}

async function findGenerationMetadata(generationId) {
  const res = await query(
    `SELECT mg.*, mm.model_code, mm.model_name, mm.machine_category, mm.powertrain_type,
            mfr.id AS manufacturer_id, mfr.code AS manufacturer_code, mfr.name AS manufacturer_name
     FROM machine_generations mg
     JOIN machine_models mm ON mm.id = mg.model_id
     JOIN manufacturers mfr ON mfr.id = mm.manufacturer_id
     WHERE mg.id = $1`,
    [generationId]
  );
  return res.rows[0] || null;
}

async function listPortLocationsByGeneration(generationId) {
  const res = await query(
    `SELECT vpl.*, dc.cable_code, dc.cable_name, dc.vehicle_end_connector, dc.diagnostic_tool_end_connector,
            dc.cable_image_url, dc.vehicle_end_closeup_url, dc.tool_end_closeup_url, dc.supported_protocols,
            dc.step_by_step_connection, dc.incompatibility_warning
     FROM vehicle_port_locations vpl
     JOIN diagnostic_cables dc ON dc.id = vpl.cable_id
     WHERE vpl.generation_id = $1
     ORDER BY dc.cable_code ASC`,
    [generationId]
  );
  return res.rows;
}

async function listProtocols() {
  const res = await query('SELECT * FROM communication_protocols ORDER BY code ASC');
  return res.rows;
}

async function listManufacturerProtocolProfiles(manufacturerId = null) {
  const params = [];
  let where = '';
  if (manufacturerId) {
    params.push(manufacturerId);
    where = 'WHERE mpp.manufacturer_id = $1';
  }
  const res = await query(
    `SELECT mpp.*, mfr.code AS manufacturer_code, mfr.name AS manufacturer_name,
            cp.standard_name, cp.iso_or_sae_ref, cp.baud_or_link_spec
     FROM manufacturer_protocol_profiles mpp
     JOIN manufacturers mfr ON mfr.id = mpp.manufacturer_id
     JOIN communication_protocols cp ON cp.code = mpp.protocol_code
     ${where}
     ORDER BY mfr.name ASC, cp.code ASC`,
    params
  );
  return res.rows;
}

async function upsertManufacturerProtocolProfile({ manufacturerId, protocolCode, requiresOemLicense, supportedFunctions, unsupportedFunctionsDisclosure, packageVersion }) {
  const res = await query(
    `INSERT INTO manufacturer_protocol_profiles
       (manufacturer_id, protocol_code, requires_oem_license, supported_functions, unsupported_functions_disclosure, package_version)
     VALUES ($1, $2, $3, $4, $5, $6)
     ON CONFLICT (manufacturer_id, protocol_code) DO UPDATE SET
       requires_oem_license = EXCLUDED.requires_oem_license,
       supported_functions = EXCLUDED.supported_functions,
       unsupported_functions_disclosure = EXCLUDED.unsupported_functions_disclosure,
       package_version = EXCLUDED.package_version
     RETURNING *`,
    [
      manufacturerId,
      protocolCode,
      Boolean(requiresOemLicense),
      JSON.stringify(supportedFunctions || []),
      JSON.stringify(unsupportedFunctionsDisclosure || []),
      packageVersion || '1.0.0'
    ]
  );
  return res.rows[0];
}

async function listTenantHardwareDevices(tenantId) {
  const res = await query(
    'SELECT * FROM hardware_devices WHERE tenant_id = $1 ORDER BY created_at DESC',
    [tenantId]
  );
  return res.rows;
}

async function findTenantHardwareDevice(tenantId, deviceId) {
  const res = await query(
    'SELECT * FROM hardware_devices WHERE id = $1 AND tenant_id = $2',
    [deviceId, tenantId]
  );
  return res.rows[0] || null;
}

async function insertHardwareDevice(tenantId, data) {
  const res = await query(
    `INSERT INTO hardware_devices
      (tenant_id, hardware_category, serial_number, firmware_version,
       electrical_isolation_verified, overvoltage_protection_verified,
       operation_mode, connection_state, last_calibration_at)
     VALUES ($1, $2, $3, $4, $5, $6, 'READ_ONLY', $7, $8)
     RETURNING *`,
    [
      tenantId,
      data.hardwareCategory,
      data.serialNumber,
      data.firmwareVersion,
      data.electricalIsolationVerified !== false,
      data.overvoltageProtectionVerified !== false,
      data.connectionState || 'AWAITING_HARDWARE_INTERFACE',
      data.lastCalibrationAt || null
    ]
  );
  return res.rows[0];
}

async function insertDeviceConnection(entry) {
  const res = await query(
    `INSERT INTO device_connections
      (tenant_id, machine_id, initiated_by_user_id, cable_id, hardware_device_id, protocol_code,
       cable_compatibility_verified, wrong_cable_blocked, handshake_verified, connection_status, feedback_message)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11)
     RETURNING *`,
    [
      entry.tenantId,
      entry.machineId,
      entry.initiatedByUserId,
      entry.cableId || null,
      entry.hardwareDeviceId || null,
      entry.protocolCode || null,
      Boolean(entry.cableCompatibilityVerified),
      Boolean(entry.wrongCableBlocked),
      Boolean(entry.handshakeVerified),
      entry.connectionStatus,
      entry.feedbackMessage
    ]
  );
  return res.rows[0];
}

async function listDeviceConnections(tenantId, machineId = null) {
  const params = [tenantId];
  let machineFilter = '';
  if (machineId) {
    params.push(machineId);
    machineFilter = 'AND dc.machine_id = $2';
  }
  const res = await query(
    `SELECT dc.*, rm.vin_or_serial, cab.cable_code, cab.cable_name, hd.serial_number AS hardware_serial, hd.hardware_category
     FROM device_connections dc
     JOIN registered_machines rm ON rm.id = dc.machine_id
     LEFT JOIN diagnostic_cables cab ON cab.id = dc.cable_id
     LEFT JOIN hardware_devices hd ON hd.id = dc.hardware_device_id
     WHERE dc.tenant_id = $1 ${machineFilter}
     ORDER BY dc.connected_at DESC
     LIMIT 100`,
    params
  );
  return res.rows;
}

async function insertMotherboardReading(entry) {
  const res = await query(
    `INSERT INTO motherboard_readings
      (tenant_id, machine_id, connection_id, board_identifier, voltage_v, expected_voltage_min_v,
       expected_voltage_max_v, current_a, resistance_ohm, board_temp_c, bus_integrity_status, findings)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12)
     RETURNING *`,
    [
      entry.tenantId,
      entry.machineId,
      entry.connectionId || null,
      entry.boardIdentifier,
      entry.voltageV ?? null,
      entry.expectedVoltageMinV ?? null,
      entry.expectedVoltageMaxV ?? null,
      entry.currentA ?? null,
      entry.resistanceOhm ?? null,
      entry.boardTempC ?? null,
      entry.busIntegrityStatus,
      JSON.stringify(entry.findings || {})
    ]
  );
  return res.rows[0];
}

async function listMotherboardReadings(tenantId, machineId, limit = 50) {
  const res = await query(
    `SELECT * FROM motherboard_readings
     WHERE tenant_id = $1 AND machine_id = $2
     ORDER BY recorded_at DESC
     LIMIT $3`,
    [tenantId, machineId, Math.min(Number(limit) || 50, 200)]
  );
  return res.rows;
}

async function insertSignalCapture(entry) {
  const res = await query(
    `INSERT INTO signal_captures
      (tenant_id, machine_id, channel_name, sample_rate_hz, peak_voltage_v, frequency_hz, waveform_summary, anomaly_detected)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8)
     RETURNING *`,
    [
      entry.tenantId,
      entry.machineId,
      entry.channelName,
      entry.sampleRateHz,
      entry.peakVoltageV ?? null,
      entry.frequencyHz ?? null,
      JSON.stringify(entry.waveformSummary || {}),
      Boolean(entry.anomalyDetected)
    ]
  );
  return res.rows[0];
}

async function listSignalCaptures(tenantId, machineId, limit = 50) {
  const res = await query(
    `SELECT * FROM signal_captures
     WHERE tenant_id = $1 AND machine_id = $2
     ORDER BY captured_at DESC
     LIMIT $3`,
    [tenantId, machineId, Math.min(Number(limit) || 50, 200)]
  );
  return res.rows;
}

module.exports = {
  listAllCables,
  findCableById,
  findMachineForTenant,
  findGenerationMetadata,
  listPortLocationsByGeneration,
  listProtocols,
  listManufacturerProtocolProfiles,
  upsertManufacturerProtocolProfile,
  listTenantHardwareDevices,
  findTenantHardwareDevice,
  insertHardwareDevice,
  insertDeviceConnection,
  listDeviceConnections,
  insertMotherboardReading,
  listMotherboardReadings,
  insertSignalCapture,
  listSignalCaptures
};
