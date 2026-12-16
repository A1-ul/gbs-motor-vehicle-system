'use strict';

const { query } = require('../config/database');

async function findGeneration(generationId) {
  const res = await query(
    `SELECT mg.*, mm.model_code, mm.model_name, mm.machine_category, mm.powertrain_type,
            mfr.code AS manufacturer_code, mfr.name AS manufacturer_name
     FROM machine_generations mg
     JOIN machine_models mm ON mm.id = mg.model_id
     JOIN manufacturers mfr ON mfr.id = mm.manufacturer_id
     WHERE mg.id = $1`,
    [generationId]
  );
  return res.rows[0] || null;
}

async function listSystemsByGeneration(generationId) {
  const res = await query(
    `SELECT * FROM machine_systems WHERE generation_id = $1 ORDER BY sort_order ASC, system_name ASC`,
    [generationId]
  );
  return res.rows;
}

async function listBlueprintsByGeneration(generationId) {
  const res = await query(
    `SELECT * FROM manufacturing_blueprints WHERE generation_id = $1 ORDER BY revision DESC, blueprint_code ASC`,
    [generationId]
  );
  return res.rows;
}

async function listComponentsByGeneration(generationId) {
  const res = await query(
    `SELECT c.*, ms.system_code, ms.system_name, ms.system_category
     FROM components c
     JOIN machine_systems ms ON ms.id = c.system_id
     WHERE c.generation_id = $1
     ORDER BY ms.sort_order ASC, c.name ASC`,
    [generationId]
  );
  return res.rows;
}

async function listConnectionsForGeneration(generationId) {
  const res = await query(
    `SELECT cc.*,
            sc.component_code AS source_code, sc.name AS source_name, sc.pos_x AS source_x, sc.pos_y AS source_y, sc.pos_z AS source_z,
            tc.component_code AS target_code, tc.name AS target_name, tc.pos_x AS target_x, tc.pos_y AS target_y, tc.pos_z AS target_z
     FROM component_connections cc
     JOIN components sc ON sc.id = cc.source_component_id
     JOIN components tc ON tc.id = cc.target_component_id
     WHERE sc.generation_id = $1 AND tc.generation_id = $1
     ORDER BY cc.connection_type ASC, cc.connector_label ASC`,
    [generationId]
  );
  return res.rows;
}

async function findComponentById(componentId) {
  const res = await query(
    `SELECT c.*, ms.system_code, ms.system_name, ms.system_category,
            mg.generation_code, mg.blueprint_revision, mm.model_name, mfr.name AS machine_manufacturer_name
     FROM components c
     JOIN machine_systems ms ON ms.id = c.system_id
     JOIN machine_generations mg ON mg.id = c.generation_id
     JOIN machine_models mm ON mm.id = mg.model_id
     JOIN manufacturers mfr ON mfr.id = mm.manufacturer_id
     WHERE c.id = $1`,
    [componentId]
  );
  return res.rows[0] || null;
}

async function listComponentConnections(componentId) {
  const res = await query(
    `SELECT cc.*,
            sc.component_code AS source_code, sc.name AS source_name,
            tc.component_code AS target_code, tc.name AS target_name
     FROM component_connections cc
     JOIN components sc ON sc.id = cc.source_component_id
     JOIN components tc ON tc.id = cc.target_component_id
     WHERE cc.source_component_id = $1 OR cc.target_component_id = $1`,
    [componentId]
  );
  return res.rows;
}

async function listCompatibleSpareParts(component) {
  const res = await query(
    `SELECT sp.*, COALESCE(pcm.is_compatible, TRUE) AS is_compatible, pcm.compatibility_notes
     FROM spare_parts_catalog sp
     LEFT JOIN part_compatibility_matrix pcm ON pcm.spare_part_id = sp.id AND pcm.component_id = $1
     WHERE pcm.component_id = $1 OR sp.part_number = $2
     ORDER BY sp.classification ASC, sp.estimated_unit_cost_usd ASC NULLS LAST`,
    [component.id, component.oem_part_number]
  );
  return res.rows;
}

async function listAssemblySequences(generationId, mode = null, systemId = null) {
  const params = [generationId];
  const where = ['aseq.generation_id = $1'];
  if (mode) {
    params.push(mode.toUpperCase());
    where.push(`aseq.sequence_mode = $${params.length}`);
  }
  if (systemId) {
    params.push(systemId);
    where.push(`aseq.system_id = $${params.length}`);
  }

  const res = await query(
    `SELECT aseq.*, ms.system_code, ms.system_name,
            c.component_code, c.name AS component_name, c.oem_part_number,
            c.requires_high_voltage_isolation, c.requires_hydraulic_depressurization,
            COALESCE(
              json_agg(fts.*) FILTER (WHERE fts.id IS NOT NULL),
              '[]'::json
            ) AS fastener_torque_specs
     FROM assembly_sequences aseq
     JOIN machine_systems ms ON ms.id = aseq.system_id
     JOIN components c ON c.id = aseq.component_id
     LEFT JOIN fastener_torque_specs fts ON fts.assembly_sequence_id = aseq.id
     WHERE ${where.join(' AND ')}
     GROUP BY aseq.id, ms.system_code, ms.system_name, c.component_code, c.name, c.oem_part_number,
              c.requires_high_voltage_isolation, c.requires_hydraulic_depressurization
     ORDER BY aseq.sequence_mode ASC, ms.system_code ASC, aseq.step_number ASC`,
    params
  );
  return res.rows;
}

async function findSequenceStepById(stepId) {
  const res = await query(
    `SELECT aseq.*, c.component_code, c.name AS component_name,
            c.requires_high_voltage_isolation, c.requires_hydraulic_depressurization
     FROM assembly_sequences aseq
     JOIN components c ON c.id = aseq.component_id
     WHERE aseq.id = $1`,
    [stepId]
  );
  return res.rows[0] || null;
}

async function findMachineWithTwin(tenantId, machineId) {
  const res = await query(
    `SELECT rm.*, mm.model_code, mm.model_name, mm.machine_category, mm.powertrain_type,
            mfr.code AS manufacturer_code, mfr.name AS manufacturer_name,
            mg.generation_code, mg.year_start, mg.year_end, mg.blueprint_revision, mg.construction_summary,
            dt.id AS twin_id, dt.component_states, dt.active_fault_component_ids, dt.last_synced_at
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

module.exports = {
  findGeneration,
  listSystemsByGeneration,
  listBlueprintsByGeneration,
  listComponentsByGeneration,
  listConnectionsForGeneration,
  findComponentById,
  listComponentConnections,
  listCompatibleSpareParts,
  listAssemblySequences,
  findSequenceStepById,
  findMachineWithTwin
};
