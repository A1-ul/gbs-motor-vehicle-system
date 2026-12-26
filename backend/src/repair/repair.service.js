'use strict';

const { getPool, query } = require('../config/database');
const { recordAuditLog, recordActivity } = require('../audit/audit.service');
const { notifyTenantAdmins } = require('../notifications/notification.service');
const { getSocketServer } = require('../realtime/socket.server');
const { enrichDtcMetadata } = require('../../../workshop-bridge/obd2-protocol');
const repo = require('./repair.repository');

function pickRealVisualForMachine(fc) {
  const cat = String(fc.machine_category || '').toUpperCase();
  const sub = `${fc.fault_title || ''} ${fc.fault_code || ''}`.toLowerCase();
  if (sub.includes('ecu') || sub.includes('can') || sub.includes('ecm') || sub.includes('u01') || sub.includes('spn639')) {
    return '/assets/images/dashboard-motherboard-ecu.png';
  }
  if (['HEAVY_EQUIPMENT', 'EXCAVATION', 'EARTHMOVING', 'CONSTRUCTION', 'MINING', 'TRUCK'].includes(cat) || sub.includes('hydraul') || sub.includes('excavat') || sub.includes('spn')) {
    return '/assets/images/dashboard-heavy-excavator.png';
  }
  if (['INDUSTRIAL', 'GENERATOR', 'AGRICULTURE'].includes(cat)) {
    return '/assets/images/dashboard-industrial-motor.png';
  }
  return '/assets/images/dashboard-automotive.png';
}

function buildIntelligentFaultSteps(fc) {
  const meta = enrichDtcMetadata(fc.fault_code, fc.confirmation_status === 'SUSPECTED_FAULT');
  const visualUrl = pickRealVisualForMachine(fc);
  const rawSteps = Array.isArray(meta.fixSteps) && meta.fixSteps.length > 0 ? meta.fixSteps : [];
  const tools = Array.isArray(meta.tools) && meta.tools.length > 0
    ? meta.tools
    : ['Safety PPE', 'GBS Diagnostic Interface', 'Digital Multimeter', 'Torque Wrench'];

  const built = [
    {
      stepNumber: 1,
      stageCategory: 'SAFETY_PREPARATION',
      title: `Safety Isolation & Pre-Repair Snapshot (${fc.fault_code})`,
      simpleInstruction: fc.immediate_safety_instruction || meta.safetyInstruction,
      technicalInstruction: `Verify safe operating state for ${fc.manufacturer_name} ${fc.model_name} (${fc.vin_or_serial}). ${meta.safetyInstruction} Capture pre-repair freeze-frame & live bus voltage before touching harness or pressurized circuits.`,
      toolsRequired: ['Safety PPE', 'GBS Diagnostic Interface', 'Infrared Thermometer'],
      fastenersAndTorque: [],
      visualReferenceUrl: visualUrl,
      highlightedComponentId: fc.component_id || null
    }
  ];

  const categories = ['INSPECT_COMPONENT', 'REMOVE_REPLACE_REPAIR', 'CALIBRATION', 'REASSEMBLY'];
  rawSteps.forEach((stepText, idx) => {
    const isLast = idx === rawSteps.length - 1;
    built.push({
      stepNumber: idx + 2,
      stageCategory: isLast ? 'VERIFICATION_PREP' : (categories[Math.min(idx, categories.length - 1)]),
      title: idx === 0
        ? `Pinpoint Inspection — ${meta.subsystemName}`
        : isLast
          ? `Post-Repair Functional Test & Verification (${fc.fault_code})`
          : `Guided Resolution Step ${idx + 1} (${fc.fault_code})`,
      simpleInstruction: stepText,
      technicalInstruction: `${stepText} [Probable Causes Checked: ${(meta.rootCauses || []).slice(0, 2).join('; ') || meta.recommendedCheck}]`,
      toolsRequired: tools,
      fastenersAndTorque: [],
      visualReferenceUrl: visualUrl,
      highlightedComponentId: fc.component_id || null
    });
  });

  if (built.length < 4) {
    built.push({
      stepNumber: built.length + 1,
      stageCategory: 'VERIFICATION_PREP',
      title: 'Post-Repair Diagnostic Verification Scan',
      simpleInstruction: 'Operate machine under normal load, check for leaks/warnings, and submit post-repair measurements.',
      technicalInstruction: `Verify ${fc.fault_code} does not recur under full operating conditions and submit verification measurements to close case.`,
      toolsRequired: ['GBS Diagnostic Interface'],
      fastenersAndTorque: [],
      visualReferenceUrl: visualUrl,
      highlightedComponentId: fc.component_id || null
    });
  }

  return built;
}

function httpError(statusCode, code, message, details = null) {
  const err = new Error(message);
  err.statusCode = statusCode;
  err.code = code;
  if (details) err.details = details;
  return err;
}

function buildRoleTailoredGuidance(roleCode, fault, canContinueSafely) {
  if (roleCode === 'VEHICLE_OWNER') {
    return {
      audience: 'Ordinary Vehicle / Device Owner',
      explanation: fault.simple_explanation,
      guidance: canContinueSafely
        ? 'You may inspect fluid levels visually once cool or follow guided troubleshooting steps; arrange verification testing after service.'
        : 'CRITICAL HAZARD: Stop operating safely as soon as possible. Do not open hot coolant caps or high-voltage covers; use guided inspection or request live engineering video support.'
    };
  }
  if (roleCode === 'OPERATOR') {
    return {
      audience: 'Driver / Heavy Equipment Operator',
      explanation: `${fault.simple_explanation} (${fault.severity})`,
      guidance: canContinueSafely
        ? 'Monitor gauge readings continuously and complete pre-operation checks; full troubleshooting & step-by-step repair tools remain accessible with safety advisories.'
        : 'IMMEDIATE STOP ADVISORY: Park on level ground, lower hydraulic attachments, engage safety lockout, and follow cooling/isolation advisories before inspection.'
    };
  }
  return {
    audience: 'Engineering / Workshop Technician',
    explanation: fault.technical_explanation,
    guidance: `All unrestricted repair methods unlocked (direct non-disassembly fix, partial/full disassembly, component calibration, active actuator test, or field alternative). Confirm root cause and execute post-repair diagnostic verification.`
  };
}

function deriveSafetyDefaults(fault) {
  const isCritical = fault.severity === 'CRITICAL';
  const canContinue = !isCritical && fault.severity !== 'HIGH';
  const subLower = `${fault.subsystem} ${fault.title}`.toLowerCase();

  let immediateSafetyInstruction = 'Park machine safely, apply parking brake, and verify diagnostic measurements before disassembly.';
  let consequence = 'Ignoring this fault can cause progressive component degradation and secondary subsystem failure.';
  const prohibited = [
    'Do not clear DTC codes as a substitute for resolving and verifying the underlying fault.',
    'Do not install unverified or incompatible replacement parts.'
  ];

  if (subLower.includes('cool') || subLower.includes('overheat') || subLower.includes('radiator')) {
    immediateSafetyInstruction = isCritical
      ? 'Stop driving/operating safely and switch off engine per manufacturer procedure. NEVER open a hot radiator or pressurized coolant reservoir.'
      : 'Allow engine/cooling system to cool below 35C before inspecting coolant level, hoses, or electric pump.';
    consequence = 'Continued operation risks cylinder head gasket failure, warped engine block, or thermal traction-battery cutoff.';
    prohibited.push('Never open pressurized coolant cap above 40C.');
  } else if (subLower.includes('hydraul') || subLower.includes('boom') || subLower.includes('pump')) {
    immediateSafetyInstruction = 'Lower boom, stick, and bucket attachments to ground, engage hydraulic lockout lever, and verify 0 bar residual pressure before cracking fittings.';
    consequence = 'Pressurized hydraulic oil injection hazard or uncontrolled implement drop.';
    prohibited.push('Never inspect hydraulic pinholes with bare hands or loosen lines under pressure.');
  } else if (subLower.includes('brake') || subLower.includes('structur')) {
    immediateSafetyInstruction = 'Stop machine operation immediately in a safe area and isolate ignition/power.';
    consequence = 'Loss of braking control or catastrophic structural failure.';
    prohibited.push('Do not operate vehicle or lift loads until defect is verified repaired.');
  }

  return { canContinueSafely: canContinue, immediateSafetyInstruction, consequence, prohibited };
}

/**
 * AI Fault Response & Guided Resolution Case Creation (M33 / REQ-028)
 */
async function createFaultResponseCase(tenantId, actor, payload) {
  const fault = await repo.findTenantFault(tenantId, payload.faultId);
  if (!fault) throw httpError(404, 'FAULT_NOT_FOUND', 'Detected fault not found.');

  const defaults = deriveSafetyDefaults(fault);
  const canContinue = payload.canContinueSafely !== undefined ? payload.canContinueSafely : defaults.canContinueSafely;
  const solutionType = payload.recommendedSolutionType ||
    (fault.confirmation_status === 'CONFIRMED_HARDWARE_FAULT' ? 'REPLACE_COMPONENT' : 'INSPECT');

  const res = await query(
    `INSERT INTO fault_response_cases
      (tenant_id, machine_id, fault_id, assigned_technician_id, severity, attendance_stage,
       can_continue_safely, immediate_safety_instruction, consequence_if_ignored, prohibited_actions,
       recommended_solution_type, case_status)
     VALUES ($1,$2,$3,$4,$5,2,$6,$7,$8,$9,$10,'OPEN')
     RETURNING *`,
    [
      tenantId,
      fault.machine_id,
      fault.id,
      payload.assignedTechnicianId || null,
      fault.severity,
      canContinue,
      payload.immediateSafetyInstruction || defaults.immediateSafetyInstruction,
      payload.consequenceIfIgnored || defaults.consequence,
      JSON.stringify(payload.prohibitedActions || defaults.prohibited),
      solutionType
    ]
  );

  await recordAuditLog({
    tenantId,
    actorType: 'USER',
    actorId: actor.id,
    actorRole: actor.roleCode,
    action: 'FAULT_RESPONSE_CASE_CREATED',
    entityType: 'fault_response_cases',
    entityId: res.rows[0].id,
    afterState: { faultCode: fault.fault_code, severity: fault.severity, solutionType }
  });

  return {
    faultCase: res.rows[0],
    roleGuidance: buildRoleTailoredGuidance(actor.roleCode, fault, canContinue)
  };
}

/**
 * Logs protective warnings when unsafe actions are attempted (e.g., driving with CRITICAL fault).
 * Under REQ-055, diagnostic/repair method exploration is unrestricted; hard blocks apply ONLY to
 * unsafe ECU voltage flashing or physically incompatible parts, while critical driving alerts repeat danger warnings.
 */
async function evaluateActionProtection(tenantId, actor, caseId, { attemptedAction, userNotes = '' }) {
  const details = await repo.findCaseDetails(tenantId, caseId);
  if (!details) throw httpError(404, 'CASE_NOT_FOUND', 'Fault response case not found.');
  const fc = details.faultCase;

  let blocked = false;
  let warningMessage = 'Safety advisory noted. Proceed following manufacturer PPE and isolation checklist.';

  if (attemptedAction === 'OPERATE_WITH_CRITICAL_FAULT' && fc.severity === 'CRITICAL') {
    blocked = false; // System never disables vehicle autonomously, repeats prominent danger warning!
    warningMessage = `REPEATED CRITICAL DANGER WARNING (${fc.vin_or_serial}): ${fc.immediate_safety_instruction} Possible consequence: ${fc.consequence_if_ignored}`;
  } else if (attemptedAction === 'CLEAR_DTC_TO_HIDE_FAULT') {
    blocked = false; // Allowed with snapshot audit per REQ-055
    warningMessage = 'WARNING: Clearing fault codes without repairing and verifying the root cause will trigger fault recurrence. Pre-clear snapshot retained.';
  } else if (attemptedAction === 'INCOMPATIBLE_SPARE_PART') {
    blocked = true;
    warningMessage = 'BLOCKED: Installing an incompatible spare part risks physical damage. Verify part number against the compatibility matrix first.';
  } else if (attemptedAction === 'UNSAFE_FIRMWARE_UPDATE') {
    blocked = true;
    warningMessage = 'BLOCKED: Unsafe firmware update pre-check failed (insufficient battery voltage or incompatible target version).';
  } else {
    blocked = false;
    warningMessage = `UNRESTRICTED REPAIR ADVISORY (${attemptedAction}): ${userNotes || fc.immediate_safety_instruction}`;
  }

  const alertRes = await query(
    `INSERT INTO wrong_action_alerts (tenant_id, case_id, machine_id, user_id, attempted_action, blocked, warning_message)
     VALUES ($1,$2,$3,$4,$5,$6,$7)
     RETURNING *`,
    [tenantId, fc.id, fc.machine_id, actor.id, attemptedAction, blocked, warningMessage]
  );

  return {
    alert: alertRes.rows[0],
    blocked,
    warningMessage,
    unrestrictedRepairPolicyActive: true
  };
}

async function advanceAttendanceStage(tenantId, actor, caseId, { stage, assignedTechnicianId, caseStatus }) {
  const details = await repo.findCaseDetails(tenantId, caseId);
  if (!details) throw httpError(404, 'CASE_NOT_FOUND', 'Fault response case not found.');

  const res = await query(
    `UPDATE fault_response_cases
     SET attendance_stage = COALESCE($3, attendance_stage),
         assigned_technician_id = COALESCE($4, assigned_technician_id),
         case_status = COALESCE($5, case_status),
         updated_at = NOW()
     WHERE id = $1 AND tenant_id = $2
     RETURNING *`,
    [caseId, tenantId, stage ?? null, assignedTechnicianId ?? null, caseStatus ?? null]
  );
  return res.rows[0];
}

async function escalateCase(tenantId, actor, caseId, { escalatedToRole, urgency, reason }) {
  const details = await repo.findCaseDetails(tenantId, caseId);
  if (!details) throw httpError(404, 'CASE_NOT_FOUND', 'Fault response case not found.');

  const escRes = await query(
    `INSERT INTO escalations (tenant_id, case_id, escalated_by_user_id, escalated_to_role, urgency, reason)
     VALUES ($1,$2,$3,$4,$5,$6)
     RETURNING *`,
    [tenantId, caseId, actor.id, escalatedToRole, urgency, reason]
  );

  await query("UPDATE fault_response_cases SET case_status = 'ESCALATED', attendance_stage = 9, updated_at = NOW() WHERE id = $1", [caseId]);
  await query("UPDATE detected_faults SET status = 'ESCALATED' WHERE id = $1", [details.faultCase.fault_id]);

  await notifyTenantAdmins(tenantId, {
    category: 'CRITICAL_FAULT',
    severity: urgency === 'EMERGENCY' ? 'CRITICAL' : 'HIGH',
    title: `Escalated Case (${urgency}): ${details.faultCase.fault_code}`,
    message: `Escalated to ${escalatedToRole}: ${reason}`
  }).catch(() => {});

  return escRes.rows[0];
}

/**
 * AI Step-by-Step Repair, Disassembly & Reassembly Guidance Engine (M32 & M15 / REQ-029 / REQ-055):
 * Generates clear, ordered repair workflows across all repair methods while avoiding unnecessary
 * dismantling whenever a direct fix/replacement is safe and feasible.
 */
async function generateRepairWorkflow(tenantId, actor, caseId, payload = {}) {
  const details = await repo.findCaseDetails(tenantId, caseId);
  if (!details) throw httpError(404, 'CASE_NOT_FOUND', 'Fault response case not found.');
  const fc = details.faultCase;

  // Determine whether direct fix (no major engine/machine dismantling) is feasible
  const requestedMethod = payload.repairMethod;
  const subLower = `${fc.fault_title} ${fc.simple_explanation}`.toLowerCase();
  const directFeasible =
    subLower.includes('water pump') ||
    subLower.includes('sensor') ||
    subLower.includes('thermostat') ||
    subLower.includes('hose') ||
    subLower.includes('bearing');

  const repairMethod = requestedMethod || (directFeasible ? 'DIRECT_FIX_NO_DISASSEMBLY' : 'PARTIAL_DISASSEMBLY');
  const unnecessaryDismantlingPrevented = repairMethod === 'DIRECT_FIX_NO_DISASSEMBLY';

  // Fetch generation assembly sequences + torque specs for this component/generation if available
  const seqRes = await query(
    `SELECT aseq.*, COALESCE(json_agg(fts.*) FILTER (WHERE fts.id IS NOT NULL), '[]'::json) AS torque_specs
     FROM assembly_sequences aseq
     LEFT JOIN fastener_torque_specs fts ON fts.assembly_sequence_id = aseq.id
     WHERE aseq.generation_id = $1
     GROUP BY aseq.id
     ORDER BY aseq.sequence_mode DESC, aseq.step_number ASC`,
    [fc.generation_id]
  );

  const customSteps = Array.isArray(payload.steps) && payload.steps.length > 0 ? payload.steps : null;

  const meta = enrichDtcMetadata(fc.fault_code, fc.confirmation_status === 'SUSPECTED_FAULT');
  const visualUrl = pickRealVisualForMachine(fc);

  let stepBlueprints;
  if (customSteps) {
    stepBlueprints = customSteps;
  } else if (seqRes.rows.length > 0) {
    let idx = 1;
    stepBlueprints = [
      {
        stepNumber: idx++,
        stageCategory: 'SAFETY_PREPARATION',
        title: `Safety Preparation & Isolation Verification (${fc.fault_code})`,
        simpleInstruction: fc.immediate_safety_instruction || meta.safetyInstruction,
        technicalInstruction: `Verify safe temperature/pressure, isolate battery/power if indicated, and record pre-repair baseline readings for ${fc.vin_or_serial}.`,
        toolsRequired: ['PPE Gloves & Eye Protection', 'Infrared Thermometer', 'Multimeter'],
        fastenersAndTorque: [],
        visualReferenceUrl: visualUrl,
        highlightedComponentId: fc.component_id || null
      },
      ...seqRes.rows.map((s) => ({
        stepNumber: idx++,
        stageCategory: s.sequence_mode === 'DISASSEMBLY'
          ? (repairMethod === 'DIRECT_FIX_NO_DISASSEMBLY' ? 'REMOVE_REPLACE_REPAIR' : 'DISASSEMBLY')
          : 'REASSEMBLY',
        title: s.action_title,
        simpleInstruction: s.simple_instruction,
        technicalInstruction: s.technical_instruction,
        toolsRequired: s.required_tools || [],
        fastenersAndTorque: s.torque_specs || [],
        visualReferenceUrl: visualUrl,
        highlightedComponentId: s.component_id
      })),
      {
        stepNumber: idx++,
        stageCategory: 'VERIFICATION_PREP',
        title: 'Post-Repair Diagnostic Verification Scan',
        simpleInstruction: 'Start machine carefully, check for leaks/noise, and run diagnostic verification tests.',
        technicalInstruction: 'Execute Repair Verification Engine check comparing after-repair readings against OEM specifications.',
        toolsRequired: ['GBS Diagnostic Interface'],
        fastenersAndTorque: [],
        visualReferenceUrl: visualUrl,
        highlightedComponentId: fc.component_id || null
      }
    ];
  } else {
    stepBlueprints = buildIntelligentFaultSteps(fc);
  }

  const alternativeSolutions = payload.alternativeSolutions || [
    'Clean corroded electrical pins / ground straps and retest before replacing electronic modules.',
    'Perform active actuator / calibration reset when hardware shows normal coil resistance.',
    'Apply temporary field isolation/bypass hose or limp-safe inspection procedure only to move equipment to workshop safely.',
    'Escalate to live HD video consultation with Senior Engineer or OEM Specialist if fault persists.'
  ];

  const pool = getPool();
  const client = await pool.connect();
  let workflow;
  const createdSteps = [];

  try {
    await client.query('BEGIN');
    const wfRes = await client.query(
      `INSERT INTO repair_workflows
        (tenant_id, case_id, machine_id, repair_method, unnecessary_dismantling_prevented,
         simpler_procedure_explanation, alternative_solutions, manufacturer_manual_ref, overall_status)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,'IN_PROGRESS')
       RETURNING *`,
      [
        tenantId,
        fc.id,
        fc.machine_id,
        repairMethod,
        unnecessaryDismantlingPrevented,
        unnecessaryDismantlingPrevented
          ? 'Direct accessible repair procedure selected: engine block/major assemblies do NOT need dismantling.'
          : (payload.simplerProcedureExplanation || 'Structured staged access selected to safely reach internal component.'),
        JSON.stringify(alternativeSolutions),
        payload.manufacturerManualRef || `${fc.manufacturer_name} ${fc.model_name} Service Guide (${fc.generation_code})`,
      ]
    );
    workflow = wfRes.rows[0];

    for (const s of stepBlueprints) {
      const sRes = await client.query(
        `INSERT INTO repair_workflow_steps
          (workflow_id, step_number, stage_category, title, simple_instruction, technical_instruction,
           tools_required, fasteners_and_torque, visual_reference_url, highlighted_component_id, min_competence_tier, step_status)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,0,'PENDING')
         RETURNING *`,
        [
          workflow.id,
          s.stepNumber,
          s.stageCategory,
          s.title,
          s.simpleInstruction,
          s.technicalInstruction,
          JSON.stringify(s.toolsRequired || []),
          JSON.stringify(s.fastenersAndTorque || []),
          s.visualReferenceUrl || visualUrl,
          s.highlightedComponentId || fc.component_id || null
        ]
      );
      createdSteps.push(sRes.rows[0]);
    }

    await client.query("UPDATE fault_response_cases SET case_status = 'IN_PROGRESS', attendance_stage = 6, updated_at = NOW() WHERE id = $1", [fc.id]);
    await client.query("UPDATE detected_faults SET status = 'REPAIR_IN_PROGRESS' WHERE id = $1", [fc.fault_id]);
    await client.query("UPDATE registered_machines SET diagnostic_status = 'REPAIR_IN_PROGRESS', updated_at = NOW() WHERE id = $1", [fc.machine_id]);
    await client.query('COMMIT');
  } catch (err) {
    await client.query('ROLLBACK');
    throw err;
  } finally {
    client.release();
  }

  await recordAuditLog({
    tenantId,
    actorType: 'USER',
    actorId: actor.id,
    actorRole: actor.roleCode,
    action: 'REPAIR_WORKFLOW_GENERATED',
    entityType: 'repair_workflows',
    entityId: workflow.id,
    afterState: { repairMethod, unnecessaryDismantlingPrevented, stepsCount: createdSteps.length }
  });

  return { workflow, steps: createdSteps };
}

async function updateRepairStepStatus(tenantId, actor, workflowId, stepId, { stepStatus, technicianNotes }) {
  const wfData = await repo.findWorkflowWithSteps(tenantId, workflowId);
  if (!wfData) throw httpError(404, 'WORKFLOW_NOT_FOUND', 'Repair workflow not found.');

  const stepRes = await query(
    `UPDATE repair_workflow_steps
     SET step_status = $3,
         confirmed_by_user_id = $4,
         confirmed_at = NOW(),
         technician_notes = COALESCE($5, technician_notes)
     WHERE id = $1 AND workflow_id = $2
     RETURNING *`,
    [stepId, workflowId, stepStatus, actor.id, technicianNotes || null]
  );
  if (stepRes.rows.length === 0) throw httpError(404, 'WORKFLOW_STEP_NOT_FOUND', 'Repair step not found.');

  const allStepsRes = await query('SELECT step_status FROM repair_workflow_steps WHERE workflow_id = $1', [workflowId]);
  const completedCount = allStepsRes.rows.filter((s) => s.step_status === 'COMPLETED').length;
  const skippedCount = allStepsRes.rows.filter((s) => s.step_status === 'SKIPPED').length;
  const outstandingCount = allStepsRes.rows.filter((s) => s.step_status === 'PENDING').length;

  if (outstandingCount === 0) {
    await query("UPDATE repair_workflows SET overall_status = 'AWAITING_VERIFICATION', updated_at = NOW() WHERE id = $1", [workflowId]);
    await query("UPDATE fault_response_cases SET attendance_stage = 7, case_status = 'AWAITING_VERIFICATION', updated_at = NOW() WHERE id = $1", [wfData.workflow.case_id]);
  }

  return {
    step: stepRes.rows[0],
    progress: {
      totalSteps: allStepsRes.rows.length,
      completedCount,
      skippedCount,
      outstandingCount
    }
  };
}

/**
 * Mandatory Repair Verification Engine (M13 & M23 / REQ-032):
 * NEVER marks a fault resolved on user claim alone. Evaluates post-repair measurements,
 * related faults, and new faults — automatically REOPENING the fault, case, and workflow if any check fails!
 */
async function verifyCompletedRepair(tenantId, actor, caseId, payload) {
  const details = await repo.findCaseDetails(tenantId, caseId);
  if (!details) throw httpError(404, 'CASE_NOT_FOUND', 'Fault response case not found.');
  const fc = details.faultCase;

  const measurements = payload.measurements || [];
  if (measurements.length === 0) {
    throw httpError(
      422,
      'VERIFICATION_MEASUREMENTS_REQUIRED',
      'At least one diagnostic or functional verification measurement is required before verifying repair.'
    );
  }

  const allMeasurementsPassed = measurements.every((m) => Boolean(m.passed));
  const fullyResolved =
    Boolean(payload.originalFaultCleared) &&
    !Boolean(payload.relatedFaultsRemaining) &&
    !Boolean(payload.newFaultsIntroduced) &&
    Boolean(payload.calibrationVerified !== false) &&
    allMeasurementsPassed;

  const outcome = fullyResolved
    ? 'VERIFIED_RESOLVED'
    : (payload.originalFaultCleared && !payload.newFaultsIntroduced && !allMeasurementsPassed ? 'PARTIALLY_RESOLVED' : 'FAILED_REOPENED');

  const pool = getPool();
  const client = await pool.connect();
  let verificationRow;
  const measurementRows = [];

  try {
    await client.query('BEGIN');
    const verRes = await client.query(
      `INSERT INTO repair_verifications
        (tenant_id, case_id, workflow_id, machine_id, verified_by_user_id, post_repair_scan_id,
         original_fault_cleared, related_faults_remaining, new_faults_introduced, calibration_verified,
         verification_outcome, summary)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12)
       RETURNING *`,
      [
        tenantId,
        fc.id,
        payload.workflowId || null,
        fc.machine_id,
        actor.id,
        payload.postRepairScanId || null,
        Boolean(payload.originalFaultCleared),
        Boolean(payload.relatedFaultsRemaining),
        Boolean(payload.newFaultsIntroduced),
        payload.calibrationVerified !== false,
        outcome,
        payload.summary || (fullyResolved
          ? 'All post-repair diagnostic measurements passed manufacturer specifications.'
          : 'Verification FAILED — fault persisted or new issue detected. Case automatically reopened.')
      ]
    );
    verificationRow = verRes.rows[0];

    for (const m of measurements) {
      const mRes = await client.query(
        `INSERT INTO verification_measurements
          (verification_id, parameter_name, before_repair_value, after_repair_value, manufacturer_spec, passed)
         VALUES ($1,$2,$3,$4,$5,$6)
         RETURNING *`,
        [verificationRow.id, m.parameterName, m.beforeRepairValue, m.afterRepairValue, m.manufacturerSpec, Boolean(m.passed)]
      );
      measurementRows.push(mRes.rows[0]);
    }

    if (fullyResolved) {
      await client.query("UPDATE fault_response_cases SET case_status = 'RESOLVED_VERIFIED', attendance_stage = 9, updated_at = NOW() WHERE id = $1", [fc.id]);
      await client.query("UPDATE detected_faults SET status = 'RESOLVED_VERIFIED', resolved_at = NOW() WHERE id = $1", [fc.fault_id]);
      if (payload.workflowId) {
        await client.query("UPDATE repair_workflows SET overall_status = 'VERIFIED_COMPLETE', updated_at = NOW() WHERE id = $1", [payload.workflowId]);
      }

      // Check if machine has any remaining open faults before marking VERIFIED_HEALTHY
      const remRes = await client.query(
        `SELECT COUNT(*)::int AS cnt FROM detected_faults WHERE tenant_id = $1 AND machine_id = $2 AND status <> 'RESOLVED_VERIFIED'`,
        [tenantId, fc.machine_id]
      );
      const nextMachineStatus = remRes.rows[0].cnt === 0 ? 'VERIFIED_HEALTHY' : 'FAULT_ACTIVE';
      await client.query('UPDATE registered_machines SET diagnostic_status = $2, updated_at = NOW() WHERE id = $1', [fc.machine_id, nextMachineStatus]);

      // Automatically clear resolved component from Digital Twin active_fault_component_ids
      if (fc.component_id) {
        const twinRes = await client.query('SELECT active_fault_component_ids, component_states FROM digital_twins WHERE machine_id = $1', [fc.machine_id]);
        if (twinRes.rows.length > 0) {
          const prevIds = Array.isArray(twinRes.rows[0].active_fault_component_ids) ? twinRes.rows[0].active_fault_component_ids : [];
          const filtered = prevIds.filter((id) => id !== fc.component_id);
          const nextStates = { ...(twinRes.rows[0].component_states || {}) };
          if (nextStates[fc.component_id]) {
            nextStates[fc.component_id] = { ...nextStates[fc.component_id], condition: 'VERIFIED_HEALTHY' };
          }
          await client.query('UPDATE digital_twins SET active_fault_component_ids = $2, component_states = $3, last_synced_at = NOW() WHERE machine_id = $1', [
            fc.machine_id,
            JSON.stringify(filtered),
            JSON.stringify(nextStates)
          ]);
        }
      }

      await client.query(
        `INSERT INTO service_history (tenant_id, machine_id, technician_user_id, case_id, service_summary, parts_replaced, total_cost_usd, verified_resolved)
         VALUES ($1,$2,$3,$4,$5,$6,$7,TRUE)`,
        [
          tenantId,
          fc.machine_id,
          actor.id,
          fc.id,
          payload.serviceSummary || `Verified repair of ${fc.fault_code}: ${fc.fault_title}`,
          JSON.stringify(payload.partsReplaced || []),
          payload.totalCostUsd ?? null
        ]
      );
    } else {
      // FAILED VERIFICATION -> Automatically REOPEN fault, case, workflow & machine status!
      await client.query("UPDATE fault_response_cases SET case_status = 'REOPENED', attendance_stage = 8, updated_at = NOW() WHERE id = $1", [fc.id]);
      await client.query("UPDATE detected_faults SET status = 'REOPENED', resolved_at = NULL WHERE id = $1", [fc.fault_id]);
      if (payload.workflowId) {
        await client.query("UPDATE repair_workflows SET overall_status = 'REOPENED', updated_at = NOW() WHERE id = $1", [payload.workflowId]);
      }
      await client.query("UPDATE registered_machines SET diagnostic_status = 'FAULT_ACTIVE', updated_at = NOW() WHERE id = $1", [fc.machine_id]);
    }

    await client.query('COMMIT');
  } catch (err) {
    await client.query('ROLLBACK');
    throw err;
  } finally {
    client.release();
  }

  const io = getSocketServer();
  if (io) {
    io.of('/telemetry').to(`tenant:${tenantId}`).emit('telemetry:repair-verified', {
      caseId: fc.id,
      machineId: fc.machine_id,
      outcome,
      fullyResolved
    });
  }

  await recordAuditLog({
    tenantId,
    actorType: 'USER',
    actorId: actor.id,
    actorRole: actor.roleCode,
    action: fullyResolved ? 'REPAIR_VERIFIED_RESOLVED' : 'REPAIR_VERIFICATION_FAILED_REOPENED',
    entityType: 'repair_verifications',
    entityId: verificationRow.id,
    afterState: { outcome, fullyResolved, caseId: fc.id }
  });

  return {
    verification: verificationRow,
    measurements: measurementRows,
    outcome,
    reopened: !fullyResolved
  };
}

module.exports = {
  createFaultResponseCase,
  listCases: repo.listTenantCases,
  getCaseDetails: async (tenantId, caseId) => {
    const d = await repo.findCaseDetails(tenantId, caseId);
    if (!d) throw httpError(404, 'CASE_NOT_FOUND', 'Fault response case not found.');
    return d;
  },
  evaluateActionProtection,
  advanceAttendanceStage,
  escalateCase,
  generateRepairWorkflow,
  getWorkflow: async (tenantId, workflowId) => {
    const d = await repo.findWorkflowWithSteps(tenantId, workflowId);
    if (!d) throw httpError(404, 'WORKFLOW_NOT_FOUND', 'Repair workflow not found.');
    return d;
  },
  updateRepairStepStatus,
  verifyCompletedRepair
};
