'use strict';

const { query } = require('../config/database');

async function findTenantMachine(tenantId, machineId) {
  const res = await query(
    `SELECT rm.*, mm.model_code, mm.model_name, mm.machine_category, mm.heavy_category,
            mfr.name AS manufacturer_name, mg.generation_code, mg.specifications AS generation_specs
     FROM registered_machines rm
     JOIN machine_models mm ON mm.id = rm.model_id
     JOIN manufacturers mfr ON mfr.id = mm.manufacturer_id
     JOIN machine_generations mg ON mg.id = rm.generation_id
     WHERE rm.id = $1 AND rm.tenant_id = $2`,
    [machineId, tenantId]
  );
  return res.rows[0] || null;
}

async function listHeavyProfiles(tenantId) {
  const res = await query(
    `SELECT hep.*, rm.vin_or_serial, rm.operating_hours, rm.diagnostic_status,
            mm.model_name, mm.machine_category, mfr.name AS manufacturer_name
     FROM heavy_equipment_profiles hep
     JOIN registered_machines rm ON rm.id = hep.machine_id
     JOIN machine_models mm ON mm.id = rm.model_id
     JOIN manufacturers mfr ON mfr.id = mm.manufacturer_id
     WHERE hep.tenant_id = $1
     ORDER BY hep.created_at DESC`,
    [tenantId]
  );
  return res.rows;
}

async function upsertHeavyProfile(tenantId, machineId, payload) {
  const res = await query(
    `INSERT INTO heavy_equipment_profiles
      (machine_id, tenant_id, equipment_category, rated_hydraulic_pressure_bar, rated_load_tonnes, undercarriage_type, external_sensors_attached)
     VALUES ($1,$2,$3,$4,$5,$6,$7)
     ON CONFLICT (machine_id) DO UPDATE SET
       equipment_category = EXCLUDED.equipment_category,
       rated_hydraulic_pressure_bar = EXCLUDED.rated_hydraulic_pressure_bar,
       rated_load_tonnes = EXCLUDED.rated_load_tonnes,
       undercarriage_type = EXCLUDED.undercarriage_type,
       external_sensors_attached = EXCLUDED.external_sensors_attached
     RETURNING *`,
    [
      machineId,
      tenantId,
      payload.equipmentCategory,
      payload.ratedHydraulicPressureBar ?? null,
      payload.ratedLoadTonnes ?? null,
      payload.undercarriageType || null,
      JSON.stringify(payload.externalSensorsAttached || [])
    ]
  );
  return res.rows[0];
}

async function getHeavyProfile(tenantId, machineId) {
  const res = await query(
    'SELECT * FROM heavy_equipment_profiles WHERE tenant_id = $1 AND machine_id = $2',
    [tenantId, machineId]
  );
  return res.rows[0] || null;
}

async function listExcavatorChecklists(tenantId, machineId) {
  const res = await query(
    `SELECT * FROM excavator_checklists
     WHERE tenant_id = $1 AND machine_id = $2
     ORDER BY created_at DESC LIMIT 30`,
    [tenantId, machineId]
  );
  return res.rows;
}

async function listHydraulicDiagnostics(tenantId, machineId) {
  const res = await query(
    `SELECT * FROM hydraulic_diagnostics
     WHERE tenant_id = $1 AND machine_id = $2
     ORDER BY recorded_at DESC LIMIT 50`,
    [tenantId, machineId]
  );
  return res.rows;
}

async function listWearAssessments(tenantId, machineId) {
  const res = await query(
    `SELECT * FROM wear_assessments
     WHERE tenant_id = $1 AND machine_id = $2
     ORDER BY recorded_at DESC LIMIT 50`,
    [tenantId, machineId]
  );
  return res.rows;
}

async function listLoadProfiles(tenantId, machineId) {
  const res = await query(
    `SELECT * FROM load_profiles
     WHERE tenant_id = $1 AND machine_id = $2
     ORDER BY recorded_at DESC LIMIT 50`,
    [tenantId, machineId]
  );
  return res.rows;
}

async function listStructuralInspections(tenantId, machineId) {
  const res = await query(
    `SELECT * FROM structural_inspections
     WHERE tenant_id = $1 AND machine_id = $2
     ORDER BY inspected_at DESC LIMIT 50`,
    [tenantId, machineId]
  );
  return res.rows;
}

module.exports = {
  findTenantMachine,
  listHeavyProfiles,
  upsertHeavyProfile,
  getHeavyProfile,
  listExcavatorChecklists,
  listHydraulicDiagnostics,
  listWearAssessments,
  listLoadProfiles,
  listStructuralInspections
};
