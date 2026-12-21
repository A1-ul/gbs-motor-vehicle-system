'use strict';

const { query } = require('../config/database');
const { storePersistentMedia, getTenantMediaBinary } = require('../media/media.service');
const { analyzeMediaWithGemini } = require('./gemini.adapter');
const { recordAuditLog } = require('../audit/audit.service');

function httpError(statusCode, code, message) {
  const err = new Error(message);
  err.statusCode = statusCode;
  err.code = code;
  return err;
}

function buildPreliminaryFindings({ analysisType, symptomNotes = '', filename = '', machine }) {
  const text = `${symptomNotes} ${filename}`.toLowerCase();
  const findings = [];
  const testCodes = new Set();
  const bypassSteps = [];

  if (analysisType === 'ACOUSTIC_AUDIO') {
    if (/knock|rod|tick|clatter|misfire|rattle/.test(text)) {
      findings.push({
        title: 'Suspected Combustion / Valvetrain or Rod Bearing Acoustic Anomaly',
        subsystem: 'Engine Mechanical & Fuel Injection',
        severity: 'HIGH',
        confidence: 0.72,
        observation: 'Acoustic symptom indicates rhythmic metallic knock or diesel injector nailing; requires physical compression & injector balance confirmation before teardown.',
        recommendedAction: 'Run cylinder balance / cut-out test and verify oil pressure before removing cylinder head or pan.'
      });
      testCodes.add(machine.powertrain_type === 'DIESEL' || machine.powertrain_type === 'HYDRAULIC_DIESEL' ? 'PT-COMP-DIESEL' : 'PT-COMP-PETROL');
      testCodes.add('PT-FUEL-COMMONRAIL');
    } else if (/whine|squeal|belt|turbo|whistle|boost/.test(text)) {
      findings.push({
        title: 'Suspected Turbocharger Boost Leak, Bearing Whine or Belt Slip',
        subsystem: 'Air Induction / Accessory Drive',
        severity: 'MEDIUM',
        confidence: 0.74,
        observation: 'High-frequency acoustic whine/whistle suggests intercooler boot leak, turbo shaft play, or serpentine pulley bearing wear.',
        recommendedAction: 'Perform boost pressure leak test and inspect charge-air hoses and belt tensioner.'
      });
      testCodes.add('PT-TURBO-BOOST');
    } else if (/air|hiss|brake/.test(text)) {
      findings.push({
        title: 'Suspected Pneumatic Air Brake Circuit Leak',
        subsystem: 'Braking & Stability (ABS/EBS)',
        severity: 'HIGH',
        confidence: 0.75,
        observation: 'Audible air discharge indicates leaking air line, governor valve, or spring brake chamber.',
        recommendedAction: 'Chock wheels and execute air brake governor cut-in/cut-out & leak-down pressure test.'
      });
      testCodes.add('PT-BRAKE-AIR-GOV');
    } else {
      findings.push({
        title: 'Preliminary Acoustic Inspection Logged — Physical Confirmation Required',
        subsystem: 'Powertrain & Rotating Assemblies',
        severity: 'MEDIUM',
        confidence: 0.6,
        observation: 'Audio capture stored persistently in PostgreSQL. Pair with stethoscope isolation and OEM pressure/compression tests to pinpoint exact worn component.',
        recommendedAction: 'Isolate sound zone (top end vs lower block vs accessory drive vs hydraulic pump) and execute suggested physical tests.'
      });
      testCodes.add(machine.powertrain_type === 'HYDRAULIC_DIESEL' ? 'PT-HYD-MAIN-RELIEF' : 'PT-COMP-PETROL');
    }
  } else {
    // VISUAL_PHOTO or VISUAL_VIDEO
    if (/smoke|soot|dpf|exhaust|black|white|blue/.test(text)) {
      findings.push({
        title: 'Visual Exhaust Smoke / Aftertreatment Soot Indicator',
        subsystem: 'Emissions (DPF/EGR/SCR) & Air Charging',
        severity: 'HIGH',
        confidence: 0.76,
        observation: 'Visual smoke/soot evidence points to DPF restriction, EGR sticking open, turbo oil seal seepage, or over-fueling injector.',
        recommendedAction: 'Verify DPF differential exhaust backpressure and turbo boost pressure before replacing DPF or turbocharger.'
      });
      testCodes.add('PT-EMISS-DPF-DIFF');
      testCodes.add('PT-TURBO-BOOST');
    } else if (/leak|oil|hydraulic|coolant|fluid|wet/.test(text)) {
      findings.push({
        title: 'Visual Fluid Seepage / Pressurized Leak Inspection',
        subsystem: machine.powertrain_type === 'HYDRAULIC_DIESEL' ? 'Main Hydraulics' : 'Cooling / Lubrication',
        severity: 'HIGH',
        confidence: 0.78,
        observation: 'Captured visual shows fluid wetting/leak signature; clean area, apply UV dye or inspect fitting torque under controlled pressure.',
        recommendedAction: 'Perform pressurized system hold test and verify hose crimp/O-ring integrity before replacing pump or block.'
      });
      testCodes.add(machine.powertrain_type === 'HYDRAULIC_DIESEL' ? 'PT-HYD-MAIN-RELIEF' : 'PT-FUEL-COMMONRAIL');
    } else if (/wire|burn|pcb|ecu|connector|pin|corros/.test(text)) {
      findings.push({
        title: 'Visual Electrical Harness / Connector / PCB Thermal Anomaly',
        subsystem: 'Electrical Networks & ECU',
        severity: 'HIGH',
        confidence: 0.77,
        observation: 'Visual evidence of pin oxidation, melted insulation, or PCB thermal discoloration.',
        recommendedAction: 'Disconnect battery, inspect pin tension, and verify CAN termination resistance (54–66 Ohm) and voltage drop against model wiring diagram.'
      });
      testCodes.add('PT-ELEC-CAN-TERM');
    } else {
      findings.push({
        title: 'Visual Inspection Media Persisted — Guided Physical Cross-Check Ready',
        subsystem: 'General Vehicle / Heavy-Machine Assembly',
        severity: 'MEDIUM',
        confidence: 0.62,
        observation: `High-resolution ${analysisType.toLowerCase()} stored persistently for ${machine.manufacturer_name} ${machine.model_name}.`,
        recommendedAction: 'Cross-check visual observation with live ECU scan, OEM physical test specs, and model wiring/blueprint reference.'
      });
      testCodes.add('PT-ELEC-CAN-TERM');
    }
  }

  // Ordered, unrestricted recovery & bypass sequence (REQ-055: zero artificial restrictions, always with safety advisories)
  bypassSteps.push(
    {
      step: 1,
      title: 'Stabilize & Isolate Before Intervention',
      instruction: 'Park on level ground, chock wheels/lower hydraulic implements, verify battery voltage and capture pre-intervention DTC & sensor snapshot.',
      safetyAdvisory: 'Mandatory safety isolation protects operator and prevents secondary ECU or hydraulic damage.'
    },
    {
      step: 2,
      title: 'Execute Ordered Physical Confirmation & Pinpoint Fault',
      instruction: 'Follow the suggested OEM physical tests in order rather than guessing or stripping intact assemblies.',
      safetyAdvisory: 'Never open pressurized common-rail fuel (>250 bar) or hot coolant circuits before depressurization.'
    },
    {
      step: 3,
      title: 'Authorized Field Bypass / Limp-Home Recovery (Unrestricted Policy)',
      instruction: 'If stranded or awaiting OEM spare parts, apply a documented temporary bypass (e.g., manual relay bridge, verified limp-home sensor substitution, or auxiliary supply) strictly in ordered circuit sequence and log every override in the Repair Verification audit trail.',
      safetyAdvisory: 'Document temporary bypass clearly and schedule full OEM permanent restoration + post-repair verification scan.'
    }
  );

  return {
    findings,
    suggestedTestCodes: Array.from(testCodes),
    bypassAndRecoverySteps: bypassSteps
  };
}

async function analyzeDiagnosticMedia({
  tenantId,
  userId,
  roleCode,
  machineId,
  faultId = null,
  analysisType = 'VISUAL_PHOTO',
  symptomNotes = '',
  file = null,
  mediaAssetId = null
}) {
  const mRes = await query(
    `SELECT rm.*, mm.model_name, mm.machine_category, mm.powertrain_type,
            m.name AS manufacturer_name, mg.generation_code
     FROM registered_machines rm
     JOIN machine_models mm ON mm.id = rm.model_id
     JOIN manufacturers m ON m.id = mm.manufacturer_id
     JOIN machine_generations mg ON mg.id = rm.generation_id
     WHERE rm.id = $1 AND rm.tenant_id = $2`,
    [machineId, tenantId]
  );
  if (mRes.rows.length === 0) {
    throw httpError(404, 'MACHINE_NOT_FOUND', 'Machine not found in this organization.');
  }
  const machine = mRes.rows[0];

  if (faultId) {
    const fRes = await query('SELECT id FROM detected_faults WHERE id = $1 AND tenant_id = $2', [faultId, tenantId]);
    if (fRes.rows.length === 0) {
      throw httpError(404, 'FAULT_NOT_FOUND', 'Fault record not found in this organization.');
    }
  }

  let assetMeta;
  let binaryBuffer;
  let mimeType;

  if (file) {
    const mediaKind = analysisType === 'ACOUSTIC_AUDIO' ? 'AUDIO' : analysisType === 'VISUAL_VIDEO' ? 'VIDEO' : 'PHOTO';
    assetMeta = await storePersistentMedia({
      tenantId,
      userId,
      roleCode,
      machineId,
      file,
      mediaKind,
      caption: symptomNotes || `AI ${analysisType} inspection upload`
    });
    binaryBuffer = file.buffer;
    mimeType = file.mimetype;
  } else if (mediaAssetId) {
    const existing = await getTenantMediaBinary(tenantId, mediaAssetId);
    assetMeta = existing;
    binaryBuffer = existing.binary_payload;
    mimeType = existing.mime_type;
  } else {
    throw httpError(400, 'MEDIA_INPUT_REQUIRED', 'Upload a photo/video/audio file or supply an existing mediaAssetId.');
  }

  const allProtocols = (await query('SELECT * FROM physical_test_protocols ORDER BY test_code ASC')).rows;

  const geminiOut = await analyzeMediaWithGemini({
    buffer: binaryBuffer,
    mimeType,
    analysisType,
    machineContext: {
      manufacturerName: machine.manufacturer_name,
      modelName: machine.model_name,
      productionYear: machine.production_year,
      powertrainType: machine.powertrain_type
    },
    symptomNotes,
    availableTestProtocols: allProtocols
  });

  const preliminary = buildPreliminaryFindings({
    analysisType,
    symptomNotes,
    filename: assetMeta.original_filename,
    machine
  });

  const finalFindings = geminiOut.usedGemini && geminiOut.findings.length > 0
    ? geminiOut.findings
    : preliminary.findings;
  const testCodeList = geminiOut.usedGemini && geminiOut.suggestedTestCodes.length > 0
    ? geminiOut.suggestedTestCodes
    : preliminary.suggestedTestCodes;
  const bypassSteps = geminiOut.usedGemini && geminiOut.bypassAndRecoverySteps.length > 0
    ? geminiOut.bypassAndRecoverySteps
    : preliminary.bypassAndRecoverySteps;

  const matchedProtocols = allProtocols.filter((p) => testCodeList.includes(p.test_code)).map((p) => ({
    protocolId: p.id,
    testCode: p.test_code,
    title: p.title,
    category: p.category,
    specRange: `${p.spec_min}–${p.spec_max} ${p.unit}`,
    wiringDiagramCode: p.wiring_diagram_code
  }));

  const ins = await query(
    `INSERT INTO ai_media_diagnostics
      (tenant_id, machine_id, media_asset_id, fault_id, requested_by_user_id, analysis_type,
       ai_provider, ai_model, symptom_notes, findings, suggested_physical_tests,
       bypass_and_recovery_options)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10::jsonb,$11::jsonb,$12::jsonb)
     RETURNING *`,
    [
      tenantId,
      machineId,
      assetMeta.id,
      faultId,
      userId,
      analysisType,
      geminiOut.aiProvider,
      geminiOut.aiModel,
      symptomNotes || null,
      JSON.stringify(finalFindings),
      JSON.stringify(matchedProtocols),
      JSON.stringify(bypassSteps)
    ]
  );

  await recordAuditLog({
    tenantId,
    actorType: 'USER',
    actorId: userId,
    actorRole: roleCode,
    action: 'AI_MEDIA_DIAGNOSTIC_ANALYZED',
    entityType: 'ai_media_diagnostics',
    entityId: ins.rows[0].id,
    afterState: {
      machineId,
      mediaAssetId: assetMeta.id,
      analysisType,
      aiProvider: geminiOut.aiProvider,
      findingsCount: finalFindings.length
    }
  });

  return {
    analysis: ins.rows[0],
    mediaAsset: {
      id: assetMeta.id,
      original_filename: assetMeta.original_filename,
      mime_type: assetMeta.mime_type,
      size_bytes: assetMeta.size_bytes,
      sha256_checksum: assetMeta.sha256_checksum,
      storage_backend: assetMeta.storage_backend,
      media_kind: assetMeta.media_kind
    },
    disclosure: geminiOut.disclosure || null
  };
}

async function listAiDiagnostics(tenantId, { machineId = null, analysisType = null } = {}) {
  const params = [tenantId];
  const clauses = ['d.tenant_id = $1'];
  if (machineId) {
    params.push(machineId);
    clauses.push(`d.machine_id = $${params.length}`);
  }
  if (analysisType) {
    params.push(analysisType);
    clauses.push(`d.analysis_type = $${params.length}`);
  }

  const res = await query(
    `SELECT d.*, ma.original_filename, ma.mime_type, ma.size_bytes, ma.sha256_checksum,
            ma.storage_backend, ma.media_kind,
            rm.vin_or_serial, mm.model_name, m.name AS manufacturer_name,
            u.full_name AS requested_by_name
     FROM ai_media_diagnostics d
     JOIN media_assets ma ON ma.id = d.media_asset_id
     JOIN registered_machines rm ON rm.id = d.machine_id
     JOIN machine_models mm ON mm.id = rm.model_id
     JOIN manufacturers m ON m.id = mm.manufacturer_id
     JOIN users u ON u.id = d.requested_by_user_id
     WHERE ${clauses.join(' AND ')}
     ORDER BY d.created_at DESC
     LIMIT 100`,
    params
  );
  return res.rows;
}

async function getAiDiagnosticDetail(tenantId, analysisId) {
  const res = await query(
    `SELECT d.*, ma.original_filename, ma.mime_type, ma.size_bytes, ma.sha256_checksum,
            ma.storage_backend, ma.media_kind,
            rm.vin_or_serial, rm.production_year, mm.model_name, m.name AS manufacturer_name,
            u.full_name AS requested_by_name, vu.full_name AS verified_by_name
     FROM ai_media_diagnostics d
     JOIN media_assets ma ON ma.id = d.media_asset_id
     JOIN registered_machines rm ON rm.id = d.machine_id
     JOIN machine_models mm ON mm.id = rm.model_id
     JOIN manufacturers m ON m.id = mm.manufacturer_id
     JOIN users u ON u.id = d.requested_by_user_id
     LEFT JOIN users vu ON vu.id = d.verified_by_user_id
     WHERE d.id = $1 AND d.tenant_id = $2`,
    [analysisId, tenantId]
  );
  if (res.rows.length === 0) {
    throw httpError(404, 'AI_DIAGNOSTIC_NOT_FOUND', 'AI media diagnostic record not found in this organization.');
  }
  return res.rows[0];
}

async function verifyFollowUpDiagnostic({ tenantId, userId, roleCode, analysisId, verificationStatus, followUpNotes = '' }) {
  const existing = await getAiDiagnosticDetail(tenantId, analysisId);
  const upd = await query(
    `UPDATE ai_media_diagnostics
     SET follow_up_verification_status = $1,
         follow_up_notes = $2,
         verified_by_user_id = $3,
         verified_at = NOW()
     WHERE id = $4 AND tenant_id = $5
     RETURNING *`,
    [verificationStatus, followUpNotes || null, userId, existing.id, tenantId]
  );

  await recordAuditLog({
    tenantId,
    actorType: 'USER',
    actorId: userId,
    actorRole: roleCode,
    action: 'AI_MEDIA_DIAGNOSTIC_FOLLOWUP_VERIFIED',
    entityType: 'ai_media_diagnostics',
    entityId: existing.id,
    beforeState: { followUpStatus: existing.follow_up_verification_status },
    afterState: { followUpStatus: verificationStatus, followUpNotes }
  });

  return upd.rows[0];
}

async function generateUnrestrictedBypassPlan({ tenantId, userId, roleCode, machineId, issueSummary, subsystem = 'General Powertrain' }) {
  const mRes = await query(
    `SELECT rm.*, mm.model_name, mm.powertrain_type, m.name AS manufacturer_name
     FROM registered_machines rm
     JOIN machine_models mm ON mm.id = rm.model_id
     JOIN manufacturers m ON m.id = mm.manufacturer_id
     WHERE rm.id = $1 AND rm.tenant_id = $2`,
    [machineId, tenantId]
  );
  if (mRes.rows.length === 0) {
    throw httpError(404, 'MACHINE_NOT_FOUND', 'Machine not found in this organization.');
  }
  const machine = mRes.rows[0];

  const orderedSteps = [
    {
      step: 1,
      phase: 'PRE_INTERVENTION_SNAPSHOT',
      title: 'Capture Pre-Bypass Telemetry & Safety Lockout',
      action: `Record current DTCs, battery supply, and fluid state for ${machine.manufacturer_name} ${machine.model_name} (${machine.vin_or_serial}) before applying any field bypass.`,
      safetyAdvisory: 'Engage parking brake, wheel chocks, or hydraulic lockout lever; wear PPE.'
    },
    {
      step: 2,
      phase: 'ORDERED_CIRCUIT_ISOLATION',
      title: `Isolate Faulted ${subsystem} Path Without Unnecessary Teardown`,
      action: `Trace the exact power, ground, signal, or hydraulic supply feeding the faulted component (${issueSummary}) using model wiring/hydraulic pinouts before removing unaffected assemblies.`,
      safetyAdvisory: 'Verify zero voltage before resistance checks; depressurize fuel/hydraulic lines prior to disconnecting fittings.'
    },
    {
      step: 3,
      phase: 'UNRESTRICTED_RECOVERY_BYPASS',
      title: 'Execute Ordered Recovery / Bypass Method (No Artificial Restrictions)',
      action: 'Apply the correct ordered bypass or alternative recovery procedure (fused jumper test, manual relay/solenoid actuation, limp-home sensor substitution, or bench ECU recovery) with continuous parameter monitoring.',
      safetyAdvisory: 'Never leave an unfused bypass jumper unattended; clearly label any temporary field recovery.'
    },
    {
      step: 4,
      phase: 'POST_BYPASS_VERIFICATION',
      title: 'Verify Safe Operation & Schedule Permanent OEM Restoration',
      action: 'Confirm operating temperatures, pressures, and voltages remain within OEM specifications and log post-repair verification measurements.',
      safetyAdvisory: 'If abnormal heat, pressure spike, or fault recurrence occurs, revert immediately and complete permanent component replacement.'
    }
  ];

  await recordAuditLog({
    tenantId,
    actorType: 'USER',
    actorId: userId,
    actorRole: roleCode,
    action: 'UNRESTRICTED_BYPASS_PLAN_GENERATED',
    entityType: 'registered_machines',
    entityId: machineId,
    afterState: { subsystem, issueSummary, stepsCount: orderedSteps.length }
  });

  return {
    policy: 'UNRESTRICTED_WITH_ORDERED_SAFETY_ADVISORIES',
    machine: {
      id: machine.id,
      vin_or_serial: machine.vin_or_serial,
      manufacturer_name: machine.manufacturer_name,
      model_name: machine.model_name
    },
    subsystem,
    issueSummary,
    orderedSteps
  };
}

module.exports = {
  analyzeDiagnosticMedia,
  listAiDiagnostics,
  getAiDiagnosticDetail,
  verifyFollowUpDiagnostic,
  generateUnrestrictedBypassPlan
};
