'use strict';

const { getPool, query } = require('../config/database');
const { recordAuditLog, recordActivity } = require('../audit/audit.service');
const { getSocketServer } = require('../realtime/socket.server');
const repo = require('./machines.repository');

function httpError(statusCode, code, message, details = null) {
  const err = new Error(message);
  err.statusCode = statusCode;
  err.code = code;
  if (details) err.details = details;
  return err;
}

async function getMachineCatalog() {
  return repo.getCatalogTree();
}

async function createManufacturer(tenantId, actor, payload) {
  const mfr = await repo.insertManufacturer(payload);
  await recordAuditLog({
    tenantId,
    actorType: 'USER',
    actorId: actor.id,
    actorRole: actor.roleCode,
    action: 'CATALOG_MANUFACTURER_CREATED',
    entityType: 'manufacturers',
    entityId: mfr.id,
    afterState: mfr
  });
  return mfr;
}

async function createMachineModel(tenantId, actor, payload) {
  const model = await repo.insertMachineModel(payload);
  await recordAuditLog({
    tenantId,
    actorType: 'USER',
    actorId: actor.id,
    actorRole: actor.roleCode,
    action: 'CATALOG_MODEL_CREATED',
    entityType: 'machine_models',
    entityId: model.id,
    afterState: model
  });
  return model;
}

async function createMachineGeneration(tenantId, actor, payload) {
  if (payload.yearEnd !== undefined && payload.yearEnd !== null && payload.yearEnd < payload.yearStart) {
    throw httpError(400, 'INVALID_YEAR_RANGE', 'Generation yearEnd must be >= yearStart.');
  }
  const gen = await repo.insertMachineGeneration(payload);
  await recordAuditLog({
    tenantId,
    actorType: 'USER',
    actorId: actor.id,
    actorRole: actor.roleCode,
    action: 'CATALOG_GENERATION_VERSION_CREATED',
    entityType: 'machine_generations',
    entityId: gen.id,
    afterState: gen
  });
  return gen;
}

async function listMachines(tenantId, actor, filters = {}) {
  const scopedFilters = { ...filters };
  if (actor.roleCode === 'VEHICLE_OWNER' && !filters.ownerUserId) {
    // Vehicle owners can see machines assigned to them or browse if explicit? Preserve owner filter when requested, or filter if owner-only
  }
  const [machines, limitInfo] = await Promise.all([
    repo.listTenantMachines(tenantId, scopedFilters),
    repo.getTenantMachineLimit(tenantId)
  ]);

  return {
    machines,
    quota: {
      registeredCount: machines.length,
      maxMachines: limitInfo.max_machines,
      heavyDutyEnabled: limitInfo.heavy_duty_enabled
    }
  };
}

async function getMachineProfile(tenantId, machineId) {
  const machine = await repo.findTenantMachineById(tenantId, machineId);
  if (!machine) {
    throw httpError(404, 'MACHINE_NOT_FOUND', 'Registered machine not found in your organization.');
  }
  const failureHistory = await repo.listMachineFailureHistory(tenantId, machineId);
  return { machine, failureHistory };
}

/**
 * Registers a machine into the tenant's fleet/workshop registry with strict
 * version-controlled generation validation & automatic Digital Machine Twin provisioning.
 */
async function registerMachine(tenantId, actor, payload) {
  const [currentCount, limitInfo, gen] = await Promise.all([
    repo.countTenantMachines(tenantId),
    repo.getTenantMachineLimit(tenantId),
    repo.findGenerationWithModel(payload.generationId)
  ]);

  if (!gen) {
    throw httpError(404, 'GENERATION_NOT_FOUND', 'Selected machine production generation does not exist.');
  }

  if (payload.modelId && String(payload.modelId) !== String(gen.model_id)) {
    throw httpError(422, 'MODEL_GENERATION_MISMATCH', 'Selected generation does not belong to the specified machine model.');
  }

  const endYear = gen.year_end || 2100;
  if (payload.productionYear < gen.year_start || payload.productionYear > endYear) {
    throw httpError(
      422,
      'GENERATION_YEAR_MISMATCH',
      `Production year ${payload.productionYear} falls outside generation ${gen.generation_code} (${gen.year_start}-${gen.year_end || 'Present'}). Select or register the exact production generation so outdated blueprints are never applied.`,
      { generationCode: gen.generation_code, yearStart: gen.year_start, yearEnd: gen.year_end }
    );
  }

  if (currentCount >= Number(limitInfo.max_machines)) {
    throw httpError(403, 'MACHINE_QUOTA_EXCEEDED', `Organization machine limit (${limitInfo.max_machines}) reached on current subscription plan.`);
  }

  const pool = getPool();
  const client = await pool.connect();
  let machine;
  let digitalTwin;

  try {
    await client.query('BEGIN');

    const mRes = await client.query(
      `INSERT INTO registered_machines
        (tenant_id, model_id, generation_id, vin_or_serial, registration_plate, production_year,
         operating_hours, odometer_km, diagnostic_status, owner_user_id, assigned_operator_id, metadata)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, 'NOT_SCANNED', $9, $10, $11)
       RETURNING *`,
      [
        tenantId,
        gen.model_id,
        gen.id,
        payload.vinOrSerial.trim().toUpperCase(),
        payload.registrationPlate || null,
        payload.productionYear,
        payload.operatingHours ?? 0,
        payload.odometerKm ?? 0,
        payload.ownerUserId || null,
        payload.assignedOperatorId || null,
        JSON.stringify(payload.metadata || {})
      ]
    );
    machine = mRes.rows[0];

    // Seed initial digital twin component states cleanly from generation components
    const compRes = await client.query(
      'SELECT id, component_code, name FROM components WHERE generation_id = $1',
      [gen.id]
    );
    const initialStates = {};
    for (const c of compRes.rows) {
      initialStates[c.id] = {
        componentCode: c.component_code,
        name: c.name,
        condition: 'NOT_YET_SCANNED'
      };
    }

    const twinRes = await client.query(
      `INSERT INTO digital_twins (tenant_id, machine_id, generation_id, component_states, active_fault_component_ids)
       VALUES ($1, $2, $3, $4, '[]'::jsonb)
       RETURNING *`,
      [tenantId, machine.id, gen.id, JSON.stringify(initialStates)]
    );
    digitalTwin = twinRes.rows[0];

    await client.query('COMMIT');
  } catch (err) {
    await client.query('ROLLBACK');
    if (err.code === '23505') {
      throw httpError(409, 'DUPLICATE_VIN_SERIAL', `A machine with VIN/Serial ${payload.vinOrSerial} is already registered in your organization.`);
    }
    throw err;
  } finally {
    client.release();
  }

  await recordAuditLog({
    tenantId,
    actorType: 'USER',
    actorId: actor.id,
    actorRole: actor.roleCode,
    action: 'MACHINE_REGISTERED_WITH_TWIN',
    entityType: 'registered_machines',
    entityId: machine.id,
    afterState: {
      vinOrSerial: machine.vin_or_serial,
      generationCode: gen.generation_code,
      blueprintRevision: gen.blueprint_revision,
      digitalTwinId: digitalTwin.id
    }
  });

  const io = getSocketServer();
  if (io) {
    io.of('/telemetry').to(`tenant:${tenantId}`).emit('tenant:machine-registered', {
      tenantId,
      machineId: machine.id,
      vinOrSerial: machine.vin_or_serial,
      registeredAt: new Date().toISOString()
    });
  }

  await recordActivity({
    tenantId,
    userId: actor.id,
    moduleName: 'M12_Digital_Machine_Twin',
    activityDescription: `Registered ${gen.manufacturer_name} ${gen.model_name} (${machine.vin_or_serial}, ${gen.generation_code}) with versioned Digital Twin.`
  });

  return { machine, generation: gen, digitalTwin };
}

async function updateMachine(tenantId, actor, machineId, payload) {
  const existing = await repo.findTenantMachineById(tenantId, machineId);
  if (!existing) throw httpError(404, 'MACHINE_NOT_FOUND', 'Registered machine not found.');

  const res = await query(
    `UPDATE registered_machines
     SET registration_plate = COALESCE($3, registration_plate),
         operating_hours = COALESCE($4, operating_hours),
         odometer_km = COALESCE($5, odometer_km),
         owner_user_id = COALESCE($6, owner_user_id),
         assigned_operator_id = COALESCE($7, assigned_operator_id),
         updated_at = NOW()
     WHERE id = $1 AND tenant_id = $2
     RETURNING *`,
    [
      machineId,
      tenantId,
      payload.registrationPlate ?? null,
      payload.operatingHours ?? null,
      payload.odometerKm ?? null,
      payload.ownerUserId ?? null,
      payload.assignedOperatorId ?? null
    ]
  );

  await recordAuditLog({
    tenantId,
    actorType: 'USER',
    actorId: actor.id,
    actorRole: actor.roleCode,
    action: 'MACHINE_UPDATED',
    entityType: 'registered_machines',
    entityId: machineId,
    beforeState: { operatingHours: existing.operating_hours, odometerKm: existing.odometer_km },
    afterState: payload
  });

  return res.rows[0];
}

async function addFailureHistory(tenantId, actor, machineId, payload) {
  const machine = await repo.findTenantMachineById(tenantId, machineId);
  if (!machine) throw httpError(404, 'MACHINE_NOT_FOUND', 'Registered machine not found.');

  const record = await repo.insertFailureHistory({
    tenantId,
    machineId,
    componentId: payload.componentId,
    failureMode: payload.failureMode,
    operatingHoursAtFailure: payload.operatingHoursAtFailure ?? machine.operating_hours,
    confirmed: payload.confirmed,
    resolutionSummary: payload.resolutionSummary
  });

  await recordAuditLog({
    tenantId,
    actorType: 'USER',
    actorId: actor.id,
    actorRole: actor.roleCode,
    action: 'COMPONENT_FAILURE_HISTORY_RECORDED',
    entityType: 'component_failure_history',
    entityId: record.id,
    afterState: record
  });

  return record;
}

module.exports = {
  getMachineCatalog,
  createManufacturer,
  createMachineModel,
  createMachineGeneration,
  listMachines,
  getMachineProfile,
  registerMachine,
  updateMachine,
  listFailureHistory: repo.listMachineFailureHistory,
  addFailureHistory
};
