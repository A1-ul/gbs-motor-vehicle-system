'use strict';

const { query } = require('../config/database');

async function getCatalogTree() {
  const [manufacturersRes, modelsRes, generationsRes] = await Promise.all([
    query('SELECT * FROM manufacturers ORDER BY name ASC'),
    query(
      `SELECT mm.*, mfr.code AS manufacturer_code, mfr.name AS manufacturer_name
       FROM machine_models mm
       JOIN manufacturers mfr ON mfr.id = mm.manufacturer_id
       ORDER BY mfr.name ASC, mm.model_name ASC`
    ),
    query(
      `SELECT mg.*, mm.model_code, mm.model_name, mm.machine_category, mm.powertrain_type,
              mfr.id AS manufacturer_id, mfr.code AS manufacturer_code, mfr.name AS manufacturer_name
       FROM machine_generations mg
       JOIN machine_models mm ON mm.id = mg.model_id
       JOIN manufacturers mfr ON mfr.id = mm.manufacturer_id
       ORDER BY mfr.name ASC, mm.model_name ASC, mg.year_start DESC`
    )
  ]);

  return {
    manufacturers: manufacturersRes.rows,
    models: modelsRes.rows,
    generations: generationsRes.rows
  };
}

async function insertManufacturer(payload) {
  const res = await query(
    `INSERT INTO manufacturers (code, name, sector, country, licensed_diagnostic_support)
     VALUES ($1, $2, $3, $4, $5)
     RETURNING *`,
    [
      payload.code.toUpperCase().trim(),
      payload.name.trim(),
      payload.sector,
      payload.country || null,
      payload.licensedDiagnosticSupport !== false
    ]
  );
  return res.rows[0];
}

async function insertMachineModel(payload) {
  const res = await query(
    `INSERT INTO machine_models (manufacturer_id, model_code, model_name, machine_category, heavy_category, powertrain_type)
     VALUES ($1, $2, $3, $4, $5, $6)
     RETURNING *`,
    [
      payload.manufacturerId,
      payload.modelCode.toUpperCase().trim(),
      payload.modelName.trim(),
      payload.machineCategory,
      payload.heavyCategory || null,
      payload.powertrainType
    ]
  );
  return res.rows[0];
}

async function insertMachineGeneration(payload) {
  const res = await query(
    `INSERT INTO machine_generations (model_id, generation_code, year_start, year_end, blueprint_revision, construction_summary, specifications)
     VALUES ($1, $2, $3, $4, $5, $6, $7)
     RETURNING *`,
    [
      payload.modelId,
      payload.generationCode.toUpperCase().trim(),
      payload.yearStart,
      payload.yearEnd ?? null,
      payload.blueprintRevision || 'REV-1.0',
      payload.constructionSummary,
      JSON.stringify(payload.specifications || {})
    ]
  );
  return res.rows[0];
}

async function findGenerationWithModel(generationId) {
  const res = await query(
    `SELECT mg.*, mm.id AS mm_id, mm.model_code, mm.model_name, mm.machine_category, mm.heavy_category, mm.powertrain_type,
            mfr.id AS manufacturer_id, mfr.code AS manufacturer_code, mfr.name AS manufacturer_name
     FROM machine_generations mg
     JOIN machine_models mm ON mm.id = mg.model_id
     JOIN manufacturers mfr ON mfr.id = mm.manufacturer_id
     WHERE mg.id = $1`,
    [generationId]
  );
  return res.rows[0] || null;
}

async function countTenantMachines(tenantId) {
  const res = await query('SELECT COUNT(*)::int AS cnt FROM registered_machines WHERE tenant_id = $1', [tenantId]);
  return res.rows[0].cnt;
}

async function getTenantMachineLimit(tenantId) {
  const res = await query(
    `SELECT p.max_machines, p.heavy_duty_enabled
     FROM subscriptions s
     JOIN subscription_plans p ON p.id = s.plan_id
     WHERE s.tenant_id = $1`,
    [tenantId]
  );
  return res.rows[0] || { max_machines: 1000, heavy_duty_enabled: true };
}

async function listTenantMachines(tenantId, filters = {}) {
  const params = [tenantId];
  const where = ['rm.tenant_id = $1'];

  if (filters.category) {
    params.push(filters.category);
    where.push(`mm.machine_category = $${params.length}`);
  }
  if (filters.status) {
    params.push(filters.status);
    where.push(`rm.diagnostic_status = $${params.length}`);
  }
  if (filters.ownerUserId) {
    params.push(filters.ownerUserId);
    where.push(`rm.owner_user_id = $${params.length}`);
  }
  if (filters.assignedOperatorId) {
    params.push(filters.assignedOperatorId);
    where.push(`rm.assigned_operator_id = $${params.length}`);
  }
  if (filters.search) {
    params.push(`%${filters.search.trim()}%`);
    where.push(`(rm.vin_or_serial ILIKE $${params.length} OR rm.registration_plate ILIKE $${params.length} OR mm.model_name ILIKE $${params.length} OR mfr.name ILIKE $${params.length})`);
  }

  const res = await query(
    `SELECT rm.*, mm.model_code, mm.model_name, mm.machine_category, mm.heavy_category, mm.powertrain_type,
            mfr.id AS manufacturer_id, mfr.code AS manufacturer_code, mfr.name AS manufacturer_name,
            mg.generation_code, mg.year_start, mg.year_end, mg.blueprint_revision,
            dt.id AS digital_twin_id, dt.active_fault_component_ids, dt.last_synced_at
     FROM registered_machines rm
     JOIN machine_models mm ON mm.id = rm.model_id
     JOIN manufacturers mfr ON mfr.id = mm.manufacturer_id
     JOIN machine_generations mg ON mg.id = rm.generation_id
     LEFT JOIN digital_twins dt ON dt.machine_id = rm.id
     WHERE ${where.join(' AND ')}
     ORDER BY rm.created_at DESC`,
    params
  );
  return res.rows;
}

async function findTenantMachineById(tenantId, machineId) {
  const res = await query(
    `SELECT rm.*, mm.model_code, mm.model_name, mm.machine_category, mm.heavy_category, mm.powertrain_type,
            mfr.id AS manufacturer_id, mfr.code AS manufacturer_code, mfr.name AS manufacturer_name,
            mg.generation_code, mg.year_start, mg.year_end, mg.blueprint_revision, mg.construction_summary, mg.specifications AS generation_specs,
            dt.id AS digital_twin_id, dt.component_states, dt.active_fault_component_ids, dt.last_synced_at
     FROM registered_machines rm
     JOIN machine_models mm ON mm.id = rm.model_id
     JOIN manufacturers mfr ON mfr.id = mm.manufacturer_id
     JOIN machine_generations mg ON mg.id = rm.generation_id
     LEFT JOIN digital_twins dt ON dt.machine_id = rm.id
     WHERE rm.id = $1 AND rm.tenant_id = $2`,
    [machineId, tenantId]
  );
  return res.rows[0] || null;
}

async function listMachineFailureHistory(tenantId, machineId) {
  const res = await query(
    `SELECT cfh.*, c.component_code, c.name AS component_name, c.oem_part_number
     FROM component_failure_history cfh
     JOIN components c ON c.id = cfh.component_id
     WHERE cfh.tenant_id = $1 AND cfh.machine_id = $2
     ORDER BY cfh.recorded_at DESC`,
    [tenantId, machineId]
  );
  return res.rows;
}

async function insertFailureHistory({ tenantId, machineId, componentId, failureMode, operatingHoursAtFailure, confirmed, resolutionSummary }) {
  const res = await query(
    `INSERT INTO component_failure_history
      (tenant_id, machine_id, component_id, failure_mode, operating_hours_at_failure, confirmed, resolution_summary)
     VALUES ($1, $2, $3, $4, $5, $6, $7)
     RETURNING *`,
    [tenantId, machineId, componentId, failureMode, operatingHoursAtFailure ?? null, Boolean(confirmed), resolutionSummary || null]
  );
  return res.rows[0];
}

module.exports = {
  getCatalogTree,
  insertManufacturer,
  insertMachineModel,
  insertMachineGeneration,
  findGenerationWithModel,
  countTenantMachines,
  getTenantMachineLimit,
  listTenantMachines,
  findTenantMachineById,
  listMachineFailureHistory,
  insertFailureHistory
};
