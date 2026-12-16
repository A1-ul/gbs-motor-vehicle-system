'use strict';

const { query } = require('../config/database');
const { recordAuditLog, recordActivity } = require('../audit/audit.service');
const { getSocketServer } = require('../realtime/socket.server');
const repo = require('./anatomy.repository');

function httpError(statusCode, code, message, details = null) {
  const err = new Error(message);
  err.statusCode = statusCode;
  err.code = code;
  if (details) err.details = details;
  return err;
}

async function getGenerationOverview(generationId) {
  const generation = await repo.findGeneration(generationId);
  if (!generation) throw httpError(404, 'GENERATION_NOT_FOUND', 'Machine generation not found.');

  const [systems, blueprints, components, connections] = await Promise.all([
    repo.listSystemsByGeneration(generationId),
    repo.listBlueprintsByGeneration(generationId),
    repo.listComponentsByGeneration(generationId),
    repo.listConnectionsForGeneration(generationId)
  ]);

  const missingDisclosures = blueprints
    .filter((b) => b.documentation_completeness !== 'VERIFIED_COMPLETE')
    .map((b) => ({
      blueprintCode: b.blueprint_code,
      title: b.title,
      completeness: b.documentation_completeness,
      missingSpecifications: b.missing_specifications || []
    }));

  const systemsHierarchy = systems.map((sys) => ({
    ...sys,
    components: components.filter((c) => c.system_id === sys.id)
  }));

  return {
    generation,
    systemsHierarchy,
    blueprints,
    totalComponents: components.length,
    totalConnections: connections.length,
    documentationStatus: blueprints.length === 0
      ? 'AWAITING_OEM_DOCUMENTATION'
      : (missingDisclosures.length > 0 ? 'PARTIAL_DISCLOSED' : 'VERIFIED_COMPLETE'),
    missingSpecificationDisclosures: missingDisclosures
  };
}

async function createSystem(tenantId, actor, generationId, payload) {
  const gen = await repo.findGeneration(generationId);
  if (!gen) throw httpError(404, 'GENERATION_NOT_FOUND', 'Machine generation not found.');

  const res = await query(
    `INSERT INTO machine_systems (generation_id, parent_system_id, system_code, system_name, system_category, description, sort_order)
     VALUES ($1, $2, $3, $4, $5, $6, $7)
     RETURNING *`,
    [
      generationId,
      payload.parentSystemId || null,
      payload.systemCode.toUpperCase().trim(),
      payload.systemName,
      payload.systemCategory,
      payload.description,
      payload.sortOrder ?? 0
    ]
  );

  await recordAuditLog({
    tenantId,
    actorType: 'USER',
    actorId: actor.id,
    actorRole: actor.roleCode,
    action: 'MAAIE_SYSTEM_CREATED',
    entityType: 'machine_systems',
    entityId: res.rows[0].id,
    afterState: res.rows[0]
  });
  return res.rows[0];
}

async function createBlueprint(tenantId, actor, generationId, payload) {
  const gen = await repo.findGeneration(generationId);
  if (!gen) throw httpError(404, 'GENERATION_NOT_FOUND', 'Machine generation not found.');

  const res = await query(
    `INSERT INTO manufacturing_blueprints
      (generation_id, system_id, blueprint_code, title, revision, cad_asset_url, wiring_diagram_url, documentation_completeness, missing_specifications)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)
     RETURNING *`,
    [
      generationId,
      payload.systemId || null,
      payload.blueprintCode.toUpperCase().trim(),
      payload.title,
      payload.revision,
      payload.cadAssetUrl || null,
      payload.wiringDiagramUrl || null,
      payload.documentationCompleteness || 'VERIFIED_COMPLETE',
      JSON.stringify(payload.missingSpecifications || [])
    ]
  );

  await recordAuditLog({
    tenantId,
    actorType: 'USER',
    actorId: actor.id,
    actorRole: actor.roleCode,
    action: 'MANUFACTURING_BLUEPRINT_ADDED',
    entityType: 'manufacturing_blueprints',
    entityId: res.rows[0].id,
    afterState: res.rows[0]
  });
  return res.rows[0];
}

async function createComponent(tenantId, actor, generationId, payload) {
  const gen = await repo.findGeneration(generationId);
  if (!gen) throw httpError(404, 'GENERATION_NOT_FOUND', 'Machine generation not found.');

  const res = await query(
    `INSERT INTO components
      (generation_id, system_id, component_code, name, oem_part_number, manufacturer_name, part_classification,
       location_description, assembly_position, function_description, technical_specs,
       pos_x, pos_y, pos_z, explode_x, explode_y, explode_z, mesh_shape, mesh_color,
       is_smallest_replaceable_unit, requires_high_voltage_isolation, requires_hydraulic_depressurization, rated_lifespan_hours)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20,$21,$22,$23)
     RETURNING *`,
    [
      generationId,
      payload.systemId,
      payload.componentCode.toUpperCase().trim(),
      payload.name,
      payload.oemPartNumber,
      payload.manufacturerName,
      payload.partClassification || 'OEM',
      payload.locationDescription,
      payload.assemblyPosition,
      payload.functionDescription,
      JSON.stringify(payload.technicalSpecs || {}),
      payload.posX ?? 0,
      payload.posY ?? 0,
      payload.posZ ?? 0,
      payload.explodeX ?? 0,
      payload.explodeY ?? 0,
      payload.explodeZ ?? 0,
      payload.meshShape || 'BOX',
      payload.meshColor || '#3b82f6',
      payload.isSmallestReplaceableUnit !== false,
      Boolean(payload.requiresHighVoltageIsolation),
      Boolean(payload.requiresHydraulicDepressurization),
      payload.ratedLifespanHours ?? null
    ]
  );

  await recordAuditLog({
    tenantId,
    actorType: 'USER',
    actorId: actor.id,
    actorRole: actor.roleCode,
    action: 'COMPONENT_INTELLIGENCE_CREATED',
    entityType: 'components',
    entityId: res.rows[0].id,
    afterState: res.rows[0]
  });
  return res.rows[0];
}

async function createComponentConnection(tenantId, actor, payload) {
  if (payload.sourceComponentId === payload.targetComponentId) {
    throw httpError(400, 'SELF_CONNECTION_NOT_ALLOWED', 'Source and target components must differ.');
  }
  const res = await query(
    `INSERT INTO component_connections
      (source_component_id, target_component_id, connection_type, connector_label, circuit_or_line_id, notes)
     VALUES ($1,$2,$3,$4,$5,$6)
     RETURNING *`,
    [
      payload.sourceComponentId,
      payload.targetComponentId,
      payload.connectionType,
      payload.connectorLabel || null,
      payload.circuitOrLineId || null,
      payload.notes || null
    ]
  );

  await recordAuditLog({
    tenantId,
    actorType: 'USER',
    actorId: actor.id,
    actorRole: actor.roleCode,
    action: 'COMPONENT_CONNECTION_MAPPED',
    entityType: 'component_connections',
    entityId: res.rows[0].id,
    afterState: res.rows[0]
  });
  return res.rows[0];
}

async function getComponentDigitalIdentity(tenantId, componentId, machineId = null) {
  const component = await repo.findComponentById(componentId);
  if (!component) throw httpError(404, 'COMPONENT_NOT_FOUND', 'Component profile not found.');

  const [connections, compatibleParts] = await Promise.all([
    repo.listComponentConnections(componentId),
    repo.listCompatibleSpareParts(component)
  ]);

  let failureHistory = [];
  if (machineId) {
    const fRes = await query(
      `SELECT * FROM component_failure_history
       WHERE tenant_id = $1 AND machine_id = $2 AND component_id = $3
       ORDER BY recorded_at DESC`,
      [tenantId, machineId, componentId]
    );
    failureHistory = fRes.rows;
  }

  return {
    component,
    connections,
    compatibleSpareParts: compatibleParts,
    failureHistory
  };
}

async function getMachineConnectionsGraph(tenantId, machineId) {
  const machine = await repo.findMachineWithTwin(tenantId, machineId);
  if (!machine) throw httpError(404, 'MACHINE_NOT_FOUND', 'Registered machine not found.');

  const [components, connections] = await Promise.all([
    repo.listComponentsByGeneration(machine.generation_id),
    repo.listConnectionsForGeneration(machine.generation_id)
  ]);

  return {
    machineId: machine.id,
    generationCode: machine.generation_code,
    nodes: components,
    edges: connections
  };
}

async function getMachine3DExplodedModel(tenantId, machineId) {
  const machine = await repo.findMachineWithTwin(tenantId, machineId);
  if (!machine) throw httpError(404, 'MACHINE_NOT_FOUND', 'Registered machine not found.');

  const [systems, blueprints, components, connections, sequences] = await Promise.all([
    repo.listSystemsByGeneration(machine.generation_id),
    repo.listBlueprintsByGeneration(machine.generation_id),
    repo.listComponentsByGeneration(machine.generation_id),
    repo.listConnectionsForGeneration(machine.generation_id),
    repo.listAssemblySequences(machine.generation_id)
  ]);

  const twinStates = machine.component_states || {};
  const faultIds = new Set(Array.isArray(machine.active_fault_component_ids) ? machine.active_fault_component_ids : []);

  const enrichedComponents = components.map((c) => {
    const twinEntry = twinStates[c.id] || { condition: 'NOT_YET_SCANNED' };
    const isFaultHighlighted = faultIds.has(c.id);
    return {
      ...c,
      position: [Number(c.pos_x), Number(c.pos_y), Number(c.pos_z)],
      explodedPosition: [Number(c.explode_x), Number(c.explode_y), Number(c.explode_z)],
      twinCondition: twinEntry.condition || 'NOT_YET_SCANNED',
      isFaultHighlighted
    };
  });

  return {
    machine: {
      id: machine.id,
      vinOrSerial: machine.vin_or_serial,
      manufacturer: machine.manufacturer_name,
      model: machine.model_name,
      machineCategory: machine.machine_category,
      generationCode: machine.generation_code,
      blueprintRevision: machine.blueprint_revision,
      constructionSummary: machine.construction_summary,
      diagnosticStatus: machine.diagnostic_status,
      healthScore: machine.health_score
    },
    systems,
    blueprints,
    components: enrichedComponents,
    connections,
    sequences: {
      disassembly: sequences.filter((s) => s.sequence_mode === 'DISASSEMBLY'),
      assembly: sequences.filter((s) => s.sequence_mode === 'ASSEMBLY')
    },
    digitalTwin: {
      id: machine.twin_id,
      activeFaultComponentIds: Array.from(faultIds),
      componentStates: twinStates,
      lastSyncedAt: machine.last_synced_at
    }
  };
}

async function getDigitalTwin(tenantId, machineId) {
  const machine = await repo.findMachineWithTwin(tenantId, machineId);
  if (!machine) throw httpError(404, 'MACHINE_NOT_FOUND', 'Registered machine not found.');
  return {
    twinId: machine.twin_id,
    machineId: machine.id,
    generationId: machine.generation_id,
    generationCode: machine.generation_code,
    componentStates: machine.component_states || {},
    activeFaultComponentIds: machine.active_fault_component_ids || [],
    lastSyncedAt: machine.last_synced_at
  };
}

async function syncDigitalTwin(tenantId, actor, machineId, payload) {
  const machine = await repo.findMachineWithTwin(tenantId, machineId);
  if (!machine) throw httpError(404, 'MACHINE_NOT_FOUND', 'Registered machine not found.');

  const mergedStates = { ...(machine.component_states || {}), ...(payload.componentStates || {}) };
  const activeFaultIds = Array.isArray(payload.activeFaultComponentIds)
    ? payload.activeFaultComponentIds
    : (machine.active_fault_component_ids || []);

  const res = await query(
    `INSERT INTO digital_twins (tenant_id, machine_id, generation_id, component_states, active_fault_component_ids, last_synced_at)
     VALUES ($1, $2, $3, $4, $5, NOW())
     ON CONFLICT (machine_id) DO UPDATE SET
       component_states = EXCLUDED.component_states,
       active_fault_component_ids = EXCLUDED.active_fault_component_ids,
       last_synced_at = NOW()
     RETURNING *`,
    [tenantId, machine.id, machine.generation_id, JSON.stringify(mergedStates), JSON.stringify(activeFaultIds)]
  );

  const io = getSocketServer();
  if (io) {
    io.of('/telemetry').to(`tenant:${tenantId}`).emit('telemetry:digital-twin', {
      machineId: machine.id,
      digitalTwin: res.rows[0]
    });
  }

  await recordActivity({
    tenantId,
    userId: actor.id,
    moduleName: 'M12_Digital_Machine_Twin',
    activityDescription: `Synced Digital Machine Twin for ${machine.vin_or_serial} (${activeFaultIds.length} active fault highlights)`
  });

  return res.rows[0];
}

async function getSequences(generationId, mode = null, systemId = null) {
  const gen = await repo.findGeneration(generationId);
  if (!gen) throw httpError(404, 'GENERATION_NOT_FOUND', 'Machine generation not found.');
  const steps = await repo.listAssemblySequences(generationId, mode, systemId);
  return { generation: gen, count: steps.length, steps };
}

/**
 * Dependency-Locked Assembly / Disassembly Validation (M19):
 * Enforces manufacturer dependency ordering (`depends_on_step_number`) so critical
 * safety & mechanical build sequences cannot be skipped out-of-order, while surfacing
 * non-blocking PPE/HV/Hydraulic safety advisories per REQ-055.
 */
async function validateSequenceStepExecution(tenantId, actor, payload) {
  const step = await repo.findSequenceStepById(payload.stepId);
  if (!step) throw httpError(404, 'SEQUENCE_STEP_NOT_FOUND', 'Assembly/disassembly sequence step not found.');

  const completed = Array.isArray(payload.completedStepNumbers) ? payload.completedStepNumbers.map(Number) : [];
  if (step.depends_on_step_number !== null && step.depends_on_step_number !== undefined) {
    const reqStep = Number(step.depends_on_step_number);
    if (!completed.includes(reqStep)) {
      throw httpError(
        422,
        'ASSEMBLY_DEPENDENCY_ORDER_VIOLATION',
        `Cannot execute step ${step.step_number} (${step.action_title}) before prerequisite step ${reqStep} is completed. ${step.safety_lock_reason || ''}`.trim(),
        {
          stepNumber: step.step_number,
          requiredPrerequisiteStep: reqStep,
          sequenceMode: step.sequence_mode
        }
      );
    }
  }

  const safetyAdvisories = [];
  if (step.safety_lock_reason) {
    safetyAdvisories.push({ type: 'MANUFACTURER_SAFETY_NOTE', message: step.safety_lock_reason });
  }
  if (step.requires_high_voltage_isolation) {
    safetyAdvisories.push({ type: 'HIGH_VOLTAGE_ISOLATION', message: 'Confirm HV service disconnect removed and 0V verified before touching orange HV cables.' });
  }
  if (step.requires_hydraulic_depressurization) {
    safetyAdvisories.push({ type: 'HYDRAULIC_DEPRESSURIZATION', message: 'Lower implements to ground and relieve residual hydraulic accumulator pressure before cracking fittings.' });
  }

  const torqueSpecsRes = await query('SELECT * FROM fastener_torque_specs WHERE assembly_sequence_id = $1', [step.id]);

  await recordActivity({
    tenantId,
    userId: actor.id,
    moduleName: 'M19_Assembly_Sequence_Engine',
    activityDescription: `Validated ${step.sequence_mode} step ${step.step_number}: ${step.action_title}`
  });

  return {
    allowed: true,
    step,
    torqueSpecifications: torqueSpecsRes.rows,
    safetyAdvisories
  };
}

/**
 * Part-Level Fault Localization Engine (M22):
 * Maps fault symptoms / subsystem / suspected components along connection graphs to pinpoint
 * the smallest replaceable unit instead of prematurely condemning entire assemblies.
 */
async function localizeFaultToSmallestComponent(tenantId, actor, machineId, payload) {
  const machine = await repo.findMachineWithTwin(tenantId, machineId);
  if (!machine) throw httpError(404, 'MACHINE_NOT_FOUND', 'Registered machine not found.');

  const [components, connections] = await Promise.all([
    repo.listComponentsByGeneration(machine.generation_id),
    repo.listConnectionsForGeneration(machine.generation_id)
  ]);

  const keywords = `${payload.symptom || ''} ${payload.subsystemKeyword || ''} ${payload.faultCode || ''}`
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter((w) => w.length >= 3);

  const scored = components.map((comp) => {
    const haystack = `${comp.name} ${comp.component_code} ${comp.function_description} ${comp.system_name} ${comp.system_category}`.toLowerCase();
    let score = 0;
    for (const kw of keywords) {
      if (haystack.includes(kw)) score += 10;
    }
    if (payload.suspectedComponentId && String(payload.suspectedComponentId) === String(comp.id)) {
      score += 50;
    }
    if (comp.is_smallest_replaceable_unit) {
      score += 5;
    } else {
      score -= 15; // Prefer smallest replaceable unit over whole assembly!
    }
    return { comp, score };
  });

  scored.sort((a, b) => b.score - a.score);
  const candidates = scored.filter((s) => s.score > 5).slice(0, 4);
  const primaryMatch = candidates[0] ? candidates[0].comp : null;

  if (!primaryMatch) {
    return {
      localized: false,
      machineId: machine.id,
      conclusion: 'Available evidence did not match a documented component in this generation; physical inspection and sensor testing required before replacement.',
      candidates: [],
      preventedWholeAssemblyReplacement: true
    };
  }

  const relatedEdges = connections.filter(
    (e) => e.source_component_id === primaryMatch.id || e.target_component_id === primaryMatch.id
  );

  // Sync localized suspect component highlight onto the Digital Machine Twin
  const nextStates = { ...(machine.component_states || {}) };
  nextStates[primaryMatch.id] = {
    componentCode: primaryMatch.component_code,
    name: primaryMatch.name,
    condition: payload.physicalTestConfirmed ? 'CONFIRMED_FAULTY' : 'SUSPECTED_INVESTIGATE'
  };
  const activeIds = Array.from(new Set([...(machine.active_fault_component_ids || []), primaryMatch.id]));

  await syncDigitalTwin(tenantId, actor, machine.id, {
    componentStates: nextStates,
    activeFaultComponentIds: activeIds
  });

  return {
    localized: true,
    machineId: machine.id,
    primaryComponent: primaryMatch,
    smallestReplaceableUnit: Boolean(primaryMatch.is_smallest_replaceable_unit),
    preventedWholeAssemblyReplacement: true,
    relatedConnectionsToInspect: relatedEdges,
    candidates: candidates.map((c) => ({
      componentId: c.comp.id,
      componentCode: c.comp.component_code,
      name: c.comp.name,
      oemPartNumber: c.comp.oem_part_number,
      locationDescription: c.comp.location_description,
      isSmallestReplaceableUnit: c.comp.is_smallest_replaceable_unit,
      matchScore: c.score
    })),
    engineeringGuidance: payload.physicalTestConfirmed
      ? `Confirmed smallest replaceable faulty component: ${primaryMatch.name} (${primaryMatch.oem_part_number}) at ${primaryMatch.location_description}.`
      : `Suspected smallest replaceable component: ${primaryMatch.name} (${primaryMatch.oem_part_number}). Verify connected lines/connectors before replacement so whole-assembly replacement is avoided.`
  };
}

module.exports = {
  getGenerationOverview,
  createSystem,
  createBlueprint,
  createComponent,
  createComponentConnection,
  getComponentDigitalIdentity,
  getMachineConnectionsGraph,
  getMachine3DExplodedModel,
  getDigitalTwin,
  syncDigitalTwin,
  getSequences,
  validateSequenceStepExecution,
  localizeFaultToSmallestComponent
};
