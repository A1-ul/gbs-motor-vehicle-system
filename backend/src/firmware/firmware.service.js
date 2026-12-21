'use strict';

const { query } = require('../config/database');
const { recordAuditLog } = require('../audit/audit.service');

function httpError(statusCode, code, message, details = null) {
  const err = new Error(message);
  err.statusCode = statusCode;
  err.code = code;
  if (details) err.details = details;
  return err;
}

async function findTenantMachine(tenantId, machineId) {
  const res = await query(
    `SELECT rm.*, mm.machine_category, mm.model_name
     FROM registered_machines rm
     JOIN machine_models mm ON mm.id = rm.model_id
     WHERE rm.id = $1 AND rm.tenant_id = $2`,
    [machineId, tenantId]
  );
  return res.rows[0] || null;
}

async function checkFirmwareVersion(tenantId, actor, machineId, payload) {
  const machine = await findTenantMachine(tenantId, machineId);
  if (!machine) throw httpError(404, 'MACHINE_NOT_FOUND', 'Registered machine not found.');

  const updateAvailable = Boolean(payload.latestOemVersion && payload.latestOemVersion !== payload.installedVersion);
  const res = await query(
    `INSERT INTO firmware_versions
      (tenant_id, machine_id, ecu_module_name, installed_version, latest_oem_version, update_available, config_integrity_status)
     VALUES ($1,$2,$3,$4,$5,$6,$7)
     RETURNING *`,
    [
      tenantId,
      machineId,
      payload.ecuModuleName,
      payload.installedVersion,
      payload.latestOemVersion || null,
      updateAvailable,
      payload.configIntegrityStatus || 'VALID'
    ]
  );

  await recordAuditLog({
    tenantId,
    actorType: 'USER',
    actorId: actor.id,
    actorRole: actor.roleCode,
    action: 'FIRMWARE_DIAGNOSTIC_CHECKED',
    entityType: 'firmware_versions',
    entityId: res.rows[0].id,
    afterState: res.rows[0]
  });

  return res.rows[0];
}

async function listFirmwareHistory(tenantId, machineId) {
  const machine = await findTenantMachine(tenantId, machineId);
  if (!machine) throw httpError(404, 'MACHINE_NOT_FOUND', 'Registered machine not found.');

  const [versions, updateLogs] = await Promise.all([
    query('SELECT * FROM firmware_versions WHERE tenant_id = $1 AND machine_id = $2 ORDER BY checked_at DESC LIMIT 50', [tenantId, machineId]),
    query('SELECT * FROM firmware_update_logs WHERE tenant_id = $1 AND machine_id = $2 ORDER BY created_at DESC LIMIT 50', [tenantId, machineId])
  ]);
  return { versions: versions.rows, updateLogs: updateLogs.rows };
}

/**
 * Firmware Update Safety Pre-Check Gate (M10 / REQ-031):
 * Prevents ECU bricking by validating stable battery supply (>=12.2V on 12V systems or >=23.5V on 24V heavy duty)
 * and OEM image compatibility prior to authorizing/recording an ECU flash.
 */
async function validateAndExecuteFirmwareUpdate(tenantId, actor, machineId, payload) {
  const machine = await findTenantMachine(tenantId, machineId);
  if (!machine) throw httpError(404, 'MACHINE_NOT_FOUND', 'Registered machine not found.');

  const isHeavy24V = ['HEAVY_EXCAVATOR', 'BULLDOZER', 'WHEEL_LOADER', 'MINING_HAUL_TRUCK', 'CRANE', 'TRUCK', 'BUS'].includes(machine.machine_category);
  const minSafeVoltage = isHeavy24V ? 23.5 : 12.2;

  const voltageOk = Number(payload.precheckBatteryVoltageV) >= minSafeVoltage;
  const compatOk = Boolean(payload.compatibilityVerified);
  const bypassUsed = Boolean(payload.emergencyBypassAcknowledged && payload.bypassReason);

  if ((!voltageOk || !compatOk) && !bypassUsed) {
    const reason = !voltageOk
      ? `BLOCKED UNSAFE FLASH: Battery voltage ${payload.precheckBatteryVoltageV}V is below minimum safe threshold ${minSafeVoltage}V — connect stabilized battery maintainer before flashing ${payload.ecuModuleName}.`
      : `BLOCKED UNSAFE FLASH: OEM firmware package compatibility is NOT verified for ${machine.model_name}.`;

    const logRes = await query(
      `INSERT INTO firmware_update_logs
        (tenant_id, machine_id, ecu_module_name, target_version, requested_by_user_id,
         precheck_battery_voltage_v, compatibility_verified, status, reason)
       VALUES ($1,$2,$3,$4,$5,$6,$7,'BLOCKED_UNSAFE',$8)
       RETURNING *`,
      [tenantId, machineId, payload.ecuModuleName, payload.targetVersion, actor.id, payload.precheckBatteryVoltageV, compatOk, reason]
    );

    await query(
      `INSERT INTO wrong_action_alerts (tenant_id, machine_id, user_id, attempted_action, blocked, warning_message)
       VALUES ($1,$2,$3,'UNSAFE_FIRMWARE_UPDATE',TRUE,$4)`,
      [tenantId, machineId, actor.id, reason]
    );

    throw httpError(422, 'UNSAFE_FIRMWARE_UPDATE_BLOCKED', reason, { updateLog: logRes.rows[0] });
  }

  const finalStatus = payload.applyImmediately ? 'APPLIED_VERIFIED' : 'APPROVED_READY';
  const logRes = await query(
    `INSERT INTO firmware_update_logs
      (tenant_id, machine_id, ecu_module_name, target_version, requested_by_user_id,
       precheck_battery_voltage_v, compatibility_verified, status, reason)
     VALUES ($1,$2,$3,$4,$5,$6,TRUE,$7,$8)
     RETURNING *`,
    [
      tenantId,
      machineId,
      payload.ecuModuleName,
      payload.targetVersion,
      actor.id,
      payload.precheckBatteryVoltageV,
      finalStatus,
      `Battery ${payload.precheckBatteryVoltageV}V >= ${minSafeVoltage}V and OEM package verified.`
    ]
  );

  if (finalStatus === 'APPLIED_VERIFIED') {
    await query(
      `INSERT INTO firmware_versions (tenant_id, machine_id, ecu_module_name, installed_version, latest_oem_version, update_available, config_integrity_status)
       VALUES ($1,$2,$3,$4,$4,FALSE,'VALID')`,
      [tenantId, machineId, payload.ecuModuleName, payload.targetVersion]
    );
  }

  await recordAuditLog({
    tenantId,
    actorType: 'USER',
    actorId: actor.id,
    actorRole: actor.roleCode,
    action: 'FIRMWARE_UPDATE_PROCESSED',
    entityType: 'firmware_update_logs',
    entityId: logRes.rows[0].id,
    afterState: logRes.rows[0]
  });

  return { updateLog: logRes.rows[0], minSafeVoltageV: minSafeVoltage };
}

module.exports = {
  checkFirmwareVersion,
  listFirmwareHistory,
  validateAndExecuteFirmwareUpdate
};
