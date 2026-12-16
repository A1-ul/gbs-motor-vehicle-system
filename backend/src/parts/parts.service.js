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

async function listSparePartsCatalog(search = null) {
  if (search) {
    const res = await query(
      `SELECT * FROM spare_parts_catalog
       WHERE part_number ILIKE $1 OR part_name ILIKE $1 OR manufacturer_name ILIKE $1
       ORDER BY classification ASC, estimated_unit_cost_usd ASC NULLS LAST`,
      [`%${search.trim()}%`]
    );
    return res.rows;
  }
  const res = await query('SELECT * FROM spare_parts_catalog ORDER BY classification ASC, part_name ASC');
  return res.rows;
}

async function addSparePart(tenantId, actor, payload) {
  const res = await query(
    `INSERT INTO spare_parts_catalog
      (part_number, part_name, manufacturer_name, classification, specifications, estimated_unit_cost_usd, pricing_verified)
     VALUES ($1,$2,$3,$4,$5,$6,$7)
     RETURNING *`,
    [
      payload.partNumber.trim(),
      payload.partName,
      payload.manufacturerName,
      payload.classification,
      JSON.stringify(payload.specifications || {}),
      payload.estimatedUnitCostUsd ?? null,
      Boolean(payload.pricingVerified)
    ]
  );

  if (payload.componentId && payload.generationId) {
    await query(
      `INSERT INTO part_compatibility_matrix (spare_part_id, component_id, generation_id, is_compatible, compatibility_notes)
       VALUES ($1,$2,$3,$4,$5)
       ON CONFLICT (spare_part_id, component_id, generation_id) DO UPDATE SET
         is_compatible = EXCLUDED.is_compatible,
         compatibility_notes = EXCLUDED.compatibility_notes`,
      [res.rows[0].id, payload.componentId, payload.generationId, payload.isCompatible !== false, payload.compatibilityNotes || null]
    );
  }

  await recordAuditLog({
    tenantId,
    actorType: 'USER',
    actorId: actor.id,
    actorRole: actor.roleCode,
    action: 'SPARE_PART_CATALOG_ADDED',
    entityType: 'spare_parts_catalog',
    entityId: res.rows[0].id,
    afterState: res.rows[0]
  });

  return res.rows[0];
}

async function verifyPartCompatibility(tenantId, actor, { sparePartId, componentId, machineId = null, generationId = null }) {
  const partRes = await query('SELECT * FROM spare_parts_catalog WHERE id = $1', [sparePartId]);
  if (partRes.rows.length === 0) throw httpError(404, 'SPARE_PART_NOT_FOUND', 'Spare part not found.');
  const part = partRes.rows[0];

  const compRes = await query('SELECT * FROM components WHERE id = $1', [componentId]);
  if (compRes.rows.length === 0) throw httpError(404, 'COMPONENT_NOT_FOUND', 'Component not found.');
  const component = compRes.rows[0];

  let targetGenId = generationId || component.generation_id;
  if (machineId) {
    const mRes = await query('SELECT generation_id FROM registered_machines WHERE id = $1 AND tenant_id = $2', [machineId, tenantId]);
    if (mRes.rows.length === 0) throw httpError(404, 'MACHINE_NOT_FOUND', 'Registered machine not found.');
    targetGenId = mRes.rows[0].generation_id;
  }

  const matrixRes = await query(
    `SELECT * FROM part_compatibility_matrix
     WHERE spare_part_id = $1 AND component_id = $2 AND generation_id = $3`,
    [sparePartId, componentId, targetGenId]
  );

  const exactOemMatch = part.part_number === component.oem_part_number && targetGenId === component.generation_id;
  const matrixRow = matrixRes.rows[0] || null;
  const isCompatible = matrixRow ? Boolean(matrixRow.is_compatible) : exactOemMatch;

  return {
    sparePart: part,
    component,
    generationId: targetGenId,
    isCompatible,
    classification: part.classification,
    compatibilityNotes: matrixRow
      ? matrixRow.compatibility_notes
      : (exactOemMatch ? 'Direct OEM part number match.' : 'INCOMPATIBLE: No verified compatibility mapping exists for this component and production generation.'),
    pricingNotice: part.pricing_verified
      ? `Verified unit cost: $${part.estimated_unit_cost_usd}`
      : 'Manufacturer/supplier pricing not yet verified — estimate withheld.'
  };
}

async function createReplacementRecommendation(tenantId, actor, payload) {
  const faultRes = await query('SELECT * FROM detected_faults WHERE id = $1 AND tenant_id = $2', [payload.faultId, tenantId]);
  if (faultRes.rows.length === 0) throw httpError(404, 'FAULT_NOT_FOUND', 'Detected fault not found.');
  const fault = faultRes.rows[0];

  // Block incompatible spare parts before saving recommendation!
  let selectedPart = null;
  if (payload.recommendedSparePartId && payload.componentId) {
    const compat = await verifyPartCompatibility(tenantId, actor, {
      sparePartId: payload.recommendedSparePartId,
      componentId: payload.componentId,
      machineId: fault.machine_id
    });
    if (!compat.isCompatible) {
      await query(
        `INSERT INTO wrong_action_alerts (tenant_id, machine_id, user_id, attempted_action, blocked, warning_message)
         VALUES ($1,$2,$3,'INCOMPATIBLE_SPARE_PART',TRUE,$4)`,
        [
          tenantId,
          fault.machine_id,
          actor.id,
          `Blocked incompatible spare part ${compat.sparePart.part_number} for component ${compat.component.name}.`
        ]
      );
      throw httpError(
        422,
        'INCOMPATIBLE_SPARE_PART_BLOCKED',
        `Spare part ${compat.sparePart.part_number} (${compat.sparePart.part_name}) is NOT compatible with ${compat.component.name} on this machine generation.`
      );
    }
    selectedPart = compat.sparePart;
  }

  const estimatedPartsCost =
    payload.estimatedPartsCostUsd !== undefined
      ? payload.estimatedPartsCostUsd
      : (selectedPart && selectedPart.pricing_verified ? Number(selectedPart.estimated_unit_cost_usd) : null);

  const recRes = await query(
    `INSERT INTO replacement_decisions
      (tenant_id, fault_id, component_id, recommended_action, recommended_spare_part_id,
       estimated_parts_cost_usd, estimated_labor_hours, justification, decided_by_user_id)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)
     RETURNING *`,
    [
      tenantId,
      fault.id,
      payload.componentId || fault.component_id || null,
      payload.recommendedAction,
      payload.recommendedSparePartId || null,
      estimatedPartsCost,
      payload.estimatedLaborHours ?? null,
      payload.justification,
      actor.id
    ]
  );

  await recordAuditLog({
    tenantId,
    actorType: 'USER',
    actorId: actor.id,
    actorRole: actor.roleCode,
    action: 'REPLACEMENT_DECISION_RECORDED',
    entityType: 'replacement_decisions',
    entityId: recRes.rows[0].id,
    afterState: recRes.rows[0]
  });

  return recRes.rows[0];
}

async function listFaultRecommendations(tenantId, faultId) {
  const res = await query(
    `SELECT rd.*, sp.part_number, sp.part_name, sp.classification, sp.pricing_verified,
            c.component_code, c.name AS component_name
     FROM replacement_decisions rd
     LEFT JOIN spare_parts_catalog sp ON sp.id = rd.recommended_spare_part_id
     LEFT JOIN components c ON c.id = rd.component_id
     WHERE rd.tenant_id = $1 AND rd.fault_id = $2
     ORDER BY rd.created_at DESC`,
    [tenantId, faultId]
  );
  return res.rows;
}

module.exports = {
  listSparePartsCatalog,
  addSparePart,
  verifyPartCompatibility,
  createReplacementRecommendation,
  listFaultRecommendations
};
