'use strict';

const { query } = require('../config/database');
const { recordAuditLog, recordActivity } = require('../audit/audit.service');
const { createNotification, notifyTenantAdmins } = require('../notifications/notification.service');
const { getSocketServer } = require('../realtime/socket.server');
const repo = require('./heavy-duty.repository');

const EXCAVATOR_15_POINTS = Object.freeze([
  'ENGINE_AND_ECM',
  'MAIN_HYDRAULIC_PUMP',
  'HYDRAULIC_CYLINDERS',
  'BOOM_AND_ARM_MOVEMENT',
  'BUCKET_OPERATION',
  'SWING_MOTOR_AND_BEARING',
  'TRAVEL_MOTORS',
  'TRACK_CHAINS_AND_ROLLERS',
  'COOLING_SYSTEM',
  'FUEL_INJECTION_SYSTEM',
  'ELECTRICAL_CONTROL_SYSTEM',
  'JOYSTICK_AND_OPERATOR_CONTROLS',
  'PRESSURE_AND_TEMP_SENSORS',
  'HYDRAULIC_FILTERS_AND_OIL',
  'SAFETY_AND_WARNING_SYSTEMS'
]);

function httpError(statusCode, code, message, details = null) {
  const err = new Error(message);
  err.statusCode = statusCode;
  err.code = code;
  if (details) err.details = details;
  return err;
}

async function emitCriticalHeavySafetyAlert(tenantId, machine, title, message, warningType, triggerMetrics) {
  await query(
    `INSERT INTO early_warnings (tenant_id, machine_id, warning_type, severity, message, trigger_metrics)
     VALUES ($1,$2,$3,'CRITICAL',$4,$5)`,
    [tenantId, machine.id, warningType, message, JSON.stringify(triggerMetrics || {})]
  );

  await notifyTenantAdmins(tenantId, {
    category: 'CRITICAL_FAULT',
    severity: 'CRITICAL',
    title,
    message
  }).catch(() => {});

  if (machine.assigned_operator_id) {
    await createNotification({
      tenantId,
      recipientUserId: machine.assigned_operator_id,
      category: 'CRITICAL_FAULT',
      severity: 'CRITICAL',
      title,
      message
    }).catch(() => {});
  }

  const io = getSocketServer();
  if (io) {
    io.of('/telemetry').to(`tenant:${tenantId}`).emit('telemetry:heavy-safety-alert', {
      machineId: machine.id,
      severity: 'CRITICAL',
      title,
      message
    });
  }
}

async function configureHeavyProfile(tenantId, actor, machineId, payload) {
  const machine = await repo.findTenantMachine(tenantId, machineId);
  if (!machine) throw httpError(404, 'MACHINE_NOT_FOUND', 'Registered machine not found.');

  const profile = await repo.upsertHeavyProfile(tenantId, machineId, payload);
  await recordAuditLog({
    tenantId,
    actorType: 'USER',
    actorId: actor.id,
    actorRole: actor.roleCode,
    action: 'HEAVY_EQUIPMENT_PROFILE_CONFIGURED',
    entityType: 'heavy_equipment_profiles',
    entityId: profile.id,
    afterState: profile
  });
  return profile;
}

function isolateExcavatorSource(items) {
  const abnormal = items.filter((i) => i.status !== 'NORMAL');
  if (abnormal.length === 0) return 'NORMAL';

  const hasPending = abnormal.some((i) => i.status === 'REQUIRES_INSPECTION');
  const codes = new Set(abnormal.map((i) => i.pointCode));

  if (codes.has('PRESSURE_AND_TEMP_SENSORS') && !codes.has('MAIN_HYDRAULIC_PUMP')) return 'FAULTY_SENSOR';
  if (codes.has('ELECTRICAL_CONTROL_SYSTEM') || codes.has('JOYSTICK_AND_OPERATOR_CONTROLS')) return 'ELECTRICAL_CONNECTION';
  if (codes.has('HYDRAULIC_CYLINDERS') || codes.has('HYDRAULIC_FILTERS_AND_OIL')) {
    const noteText = abnormal.map((a) => a.notes.toLowerCase()).join(' ');
    if (noteText.includes('hose') || noteText.includes('leak')) return 'DAMAGED_HOSE';
  }
  if (codes.has('MAIN_HYDRAULIC_PUMP')) return 'HYDRAULIC_PUMP';
  if (codes.has('SWING_MOTOR_AND_BEARING') || codes.has('TRACK_CHAINS_AND_ROLLERS') || codes.has('TRAVEL_MOTORS')) return 'WORN_MECHANICAL';
  if (codes.has('ENGINE_AND_ECM') || codes.has('FUEL_INJECTION_SYSTEM')) return 'ENGINE_ECM';
  return hasPending ? 'REQUIRES_FURTHER_TEST' : 'REQUIRES_FURTHER_TEST';
}

/**
 * 15-Point CAT / Hydraulic Excavator Complete Investigation Engine (M24 / REQ-025):
 * Validates all 15 mandatory heavy-excavator systems and isolates the root source
 * without falsely condemning expensive pumps when sensors, hoses, or wiring are at fault.
 */
async function submitExcavator15PointChecklist(tenantId, actor, machineId, payload) {
  const machine = await repo.findTenantMachine(tenantId, machineId);
  if (!machine) throw httpError(404, 'MACHINE_NOT_FOUND', 'Registered machine not found.');

  const providedMap = new Map(payload.items.map((i) => [i.pointCode, i]));
  const missingPoints = EXCAVATOR_15_POINTS.filter((p) => !providedMap.has(p));
  if (missingPoints.length > 0) {
    throw httpError(
      400,
      'INCOMPLETE_15_POINT_EXCAVATOR_CHECKLIST',
      `All 15 excavator checkpoints are required. Missing: ${missingPoints.join(', ')}`,
      { missingPoints }
    );
  }

  const isolatedSource = payload.isolatedSource || isolateExcavatorSource(payload.items);
  const summary =
    payload.summary ||
    `15-Point Excavator inspection complete for ${machine.manufacturer_name} ${machine.model_name}. Isolated source: ${isolatedSource}.`;

  const res = await query(
    `INSERT INTO excavator_checklists
      (tenant_id, machine_id, scan_id, inspector_user_id, items_15_point, isolated_source, summary)
     VALUES ($1,$2,$3,$4,$5,$6,$7)
     RETURNING *`,
    [tenantId, machineId, payload.scanId || null, actor.id, JSON.stringify(payload.items), isolatedSource, summary]
  );

  const criticalItems = payload.items.filter((i) => i.severity === 'CRITICAL' || i.pointCode === 'SAFETY_AND_WARNING_SYSTEMS' && i.status === 'FAULT_DETECTED');
  if (criticalItems.length > 0) {
    await emitCriticalHeavySafetyAlert(
      tenantId,
      machine,
      `CRITICAL EXCAVATOR SAFETY ALERT: ${machine.vin_or_serial}`,
      `Critical issue on ${criticalItems.map((c) => c.pointCode).join(', ')}. Lower boom/bucket to ground safely and stop machine.`,
      'EXCAVATOR_CRITICAL_CHECKLIST',
      { isolatedSource, criticalItems }
    );
  }

  await recordAuditLog({
    tenantId,
    actorType: 'USER',
    actorId: actor.id,
    actorRole: actor.roleCode,
    action: 'EXCAVATOR_15PT_INSPECTION_RECORDED',
    entityType: 'excavator_checklists',
    entityId: res.rows[0].id,
    afterState: { isolatedSource, machineId }
  });

  return { checklist: res.rows[0], isolatedSource };
}

/**
 * Hydraulic Intelligence Engine (M25 / REQ-026)
 */
async function analyzeHydraulics(tenantId, actor, machineId, payload) {
  const machine = await repo.findTenantMachine(tenantId, machineId);
  if (!machine) throw httpError(404, 'MACHINE_NOT_FOUND', 'Registered machine not found.');

  const profile = await repo.getHeavyProfile(tenantId, machineId);
  const ratedBar = Number(
    (profile && profile.rated_hydraulic_pressure_bar) ||
    (machine.generation_specs && machine.generation_specs.ratedHydraulicPressureBar) ||
    350
  );

  const issues = [];
  let severity = 'LOW';

  if (payload.mainPumpPressureBar !== undefined && payload.mainPumpPressureBar !== null) {
    if (payload.mainPumpPressureBar < ratedBar * 0.55) {
      severity = 'CRITICAL';
      issues.push(`Severe main pump pressure loss (${payload.mainPumpPressureBar} bar vs ${ratedBar} bar rated).`);
    } else if (payload.mainPumpPressureBar < ratedBar * 0.8) {
      if (severity !== 'CRITICAL') severity = 'HIGH';
      issues.push(`Low main hydraulic circuit pressure (${payload.mainPumpPressureBar} bar vs ${ratedBar} bar rated).`);
    }
  }
  if (payload.oilTempC !== undefined && payload.oilTempC >= 95) {
    severity = 'CRITICAL';
    issues.push(`Dangerous hydraulic oil overheating (${payload.oilTempC}C >= 95C).`);
  } else if (payload.oilTempC !== undefined && payload.oilTempC >= 82) {
    if (severity !== 'CRITICAL') severity = 'HIGH';
    issues.push(`Elevated hydraulic oil temperature (${payload.oilTempC}C).`);
  }
  if (payload.cylinderLeakDetected) {
    severity = 'CRITICAL';
    issues.push('External or internal hydraulic cylinder leakage detected.');
  }
  if (payload.valveDriftDetected) {
    if (severity === 'LOW') severity = 'MEDIUM';
    issues.push('Implement control valve spool drift detected.');
  }
  if (payload.filterDifferentialBar !== undefined && payload.filterDifferentialBar >= 3.5) {
    if (severity === 'LOW') severity = 'MEDIUM';
    issues.push(`Hydraulic return/charge filter restriction (${payload.filterDifferentialBar} bar differential).`);
  }

  const assessment = issues.length > 0
    ? issues.join(' ')
    : `Hydraulic system operating within normal parameters (rated ${ratedBar} bar).`;

  const res = await query(
    `INSERT INTO hydraulic_diagnostics
      (tenant_id, machine_id, main_pump_pressure_bar, pilot_pressure_bar, oil_temp_c, flow_rate_lpm,
       filter_differential_bar, cylinder_leak_detected, valve_drift_detected, severity, assessment)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)
     RETURNING *`,
    [
      tenantId,
      machineId,
      payload.mainPumpPressureBar ?? null,
      payload.pilotPressureBar ?? null,
      payload.oilTempC ?? null,
      payload.flowRateLpm ?? null,
      payload.filterDifferentialBar ?? null,
      Boolean(payload.cylinderLeakDetected),
      Boolean(payload.valveDriftDetected),
      severity,
      assessment
    ]
  );

  if (severity === 'CRITICAL') {
    await emitCriticalHeavySafetyAlert(
      tenantId,
      machine,
      `CRITICAL HYDRAULIC FAULT: ${machine.vin_or_serial}`,
      `${assessment} Lower all implements safely and stop engine; do NOT open pressurized hydraulic fittings.`,
      'HYDRAULIC_CRITICAL_ALERT',
      { mainPumpPressureBar: payload.mainPumpPressureBar, oilTempC: payload.oilTempC }
    );
  }

  await recordActivity({
    tenantId,
    userId: actor.id,
    moduleName: 'M25_Hydraulic_Intelligence_Engine',
    activityDescription: `Hydraulic evaluation (${severity}) on ${machine.vin_or_serial}: ${assessment}`
  });

  return { diagnostic: res.rows[0], ratedHydraulicPressureBar: ratedBar, issues };
}

/**
 * Mechanical Wear Detection Engine (M26 / REQ-026)
 */
async function recordWearAssessment(tenantId, actor, machineId, payload) {
  const machine = await repo.findTenantMachine(tenantId, machineId);
  if (!machine) throw httpError(404, 'MACHINE_NOT_FOUND', 'Registered machine not found.');

  let severity = 'LOW';
  if (payload.wearPercent >= 85 || (payload.vibrationMmS !== undefined && payload.vibrationMmS >= 11.2)) {
    severity = 'CRITICAL';
  } else if (payload.wearPercent >= 70 || (payload.vibrationMmS !== undefined && payload.vibrationMmS >= 7.1)) {
    severity = 'HIGH';
  } else if (payload.wearPercent >= 45) {
    severity = 'MEDIUM';
  }

  const res = await query(
    `INSERT INTO wear_assessments (tenant_id, machine_id, component_group, wear_percent, vibration_mm_s, severity, notes)
     VALUES ($1,$2,$3,$4,$5,$6,$7)
     RETURNING *`,
    [tenantId, machineId, payload.componentGroup, payload.wearPercent, payload.vibrationMmS ?? null, severity, payload.notes]
  );

  if (['CRITICAL', 'HIGH'].includes(severity)) {
    await query(
      `INSERT INTO early_warnings (tenant_id, machine_id, warning_type, severity, message, trigger_metrics)
       VALUES ($1,$2,$3,$4,$5,$6)`,
      [
        tenantId,
        machineId,
        `WEAR_${payload.componentGroup}`,
        severity,
        `${payload.componentGroup} mechanical wear reached ${payload.wearPercent}% (${severity}). ${payload.notes}`,
        JSON.stringify({ wearPercent: payload.wearPercent, vibrationMmS: payload.vibrationMmS ?? null })
      ]
    );
  }

  return res.rows[0];
}

/**
 * Machine Load Analysis Engine (M28 / REQ-026)
 */
async function analyzeLoadProfile(tenantId, actor, machineId, payload) {
  const machine = await repo.findTenantMachine(tenantId, machineId);
  if (!machine) throw httpError(404, 'MACHINE_NOT_FOUND', 'Registered machine not found.');

  const overloaded = payload.measuredLoadTonnes > payload.ratedCapacityTonnes;
  const utilizationPct = Number(((payload.measuredLoadTonnes / payload.ratedCapacityTonnes) * 100).toFixed(2));
  const duty = payload.operatingDutyCycle || (overloaded ? 'SEVERE' : (utilizationPct > 85 ? 'HEAVY' : 'NORMAL'));

  const res = await query(
    `INSERT INTO load_profiles (tenant_id, machine_id, measured_load_tonnes, rated_capacity_tonnes, overload_warning_triggered, operating_duty_cycle)
     VALUES ($1,$2,$3,$4,$5,$6)
     RETURNING *`,
    [tenantId, machineId, payload.measuredLoadTonnes, payload.ratedCapacityTonnes, overloaded, duty]
  );

  if (overloaded) {
    await emitCriticalHeavySafetyAlert(
      tenantId,
      machine,
      `OVERLOAD WARNING: ${machine.vin_or_serial}`,
      `Measured load ${payload.measuredLoadTonnes}t exceeds rated capacity ${payload.ratedCapacityTonnes}t (${utilizationPct}%). Reduce load immediately to avoid tip-over or structural failure.`,
      'MACHINE_OVERLOAD_ALERT',
      { measuredLoadTonnes: payload.measuredLoadTonnes, ratedCapacityTonnes: payload.ratedCapacityTonnes, utilizationPct }
    );
  }

  return { loadProfile: res.rows[0], utilizationPct, overloaded };
}

/**
 * Structural Inspection Intelligence Engine (M29 & M31 / REQ-026)
 */
async function recordStructuralInspection(tenantId, actor, machineId, payload) {
  const machine = await repo.findTenantMachine(tenantId, machineId);
  if (!machine) throw httpError(404, 'MACHINE_NOT_FOUND', 'Registered machine not found.');

  let severity = 'LOW';
  if (payload.crackDetected || payload.deformationDetected || payload.corrosionLevel === 'SEVERE') {
    severity = 'CRITICAL';
  } else if (payload.corrosionLevel === 'MODERATE') {
    severity = 'HIGH';
  } else if (payload.corrosionLevel === 'MINOR') {
    severity = 'MEDIUM';
  }

  const res = await query(
    `INSERT INTO structural_inspections
      (tenant_id, machine_id, inspector_user_id, structure_zone, crack_detected, deformation_detected,
       corrosion_level, image_evidence_urls, severity, findings)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)
     RETURNING *`,
    [
      tenantId,
      machineId,
      actor.id,
      payload.structureZone,
      Boolean(payload.crackDetected),
      Boolean(payload.deformationDetected),
      payload.corrosionLevel || 'NONE',
      JSON.stringify(payload.imageEvidenceUrls || []),
      severity,
      payload.findings
    ]
  );

  if (severity === 'CRITICAL') {
    await emitCriticalHeavySafetyAlert(
      tenantId,
      machine,
      `CRITICAL STRUCTURAL DEFECT: ${machine.vin_or_serial}`,
      `Structural damage (${payload.structureZone}): ${payload.findings}. Stop lifting/digging operations safely and arrange certified structural inspection.`,
      'STRUCTURAL_CRITICAL_DAMAGE',
      { structureZone: payload.structureZone, crackDetected: payload.crackDetected, deformationDetected: payload.deformationDetected }
    );
  }

  return res.rows[0];
}

async function getHeavyMachineDashboard(tenantId, machineId) {
  const machine = await repo.findTenantMachine(tenantId, machineId);
  if (!machine) throw httpError(404, 'MACHINE_NOT_FOUND', 'Registered machine not found.');

  const [profile, checklists, hydraulics, wear, load, structural] = await Promise.all([
    repo.getHeavyProfile(tenantId, machineId),
    repo.listExcavatorChecklists(tenantId, machineId),
    repo.listHydraulicDiagnostics(tenantId, machineId),
    repo.listWearAssessments(tenantId, machineId),
    repo.listLoadProfiles(tenantId, machineId),
    repo.listStructuralInspections(tenantId, machineId)
  ]);

  return {
    machine,
    profile,
    excavatorChecklists: checklists,
    hydraulicDiagnostics: hydraulics,
    wearAssessments: wear,
    loadProfiles: load,
    structuralInspections: structural
  };
}

module.exports = {
  EXCAVATOR_15_POINTS,
  listHeavyProfiles: repo.listHeavyProfiles,
  configureHeavyProfile,
  submitExcavator15PointChecklist,
  analyzeHydraulics,
  recordWearAssessment,
  analyzeLoadProfile,
  recordStructuralInspection,
  getHeavyMachineDashboard
};
