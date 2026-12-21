'use strict';

const { query } = require('../config/database');
const { recordAuditLog } = require('../audit/audit.service');

function httpError(statusCode, code, message) {
  const err = new Error(message);
  err.statusCode = statusCode;
  err.code = code;
  return err;
}

async function verifyTenantMachine(tenantId, machineId) {
  const res = await query(
    `SELECT rm.*, mm.model_code, mm.model_name, mm.machine_category, mm.powertrain_type,
            m.id AS manufacturer_id, m.code AS manufacturer_code, m.name AS manufacturer_name,
            mg.generation_code
     FROM registered_machines rm
     JOIN machine_models mm ON mm.id = rm.model_id
     JOIN manufacturers m ON m.id = mm.manufacturer_id
     JOIN machine_generations mg ON mg.id = rm.generation_id
     WHERE rm.id = $1 AND rm.tenant_id = $2`,
    [machineId, tenantId]
  );
  if (res.rows.length === 0) {
    throw httpError(404, 'MACHINE_NOT_FOUND', 'Machine not found in this organization');
  }
  return res.rows[0];
}

// 1. Guided Physical Tests (REQ-081)
async function listPhysicalTestProtocols({ category = null } = {}) {
  const params = [];
  let where = '';
  if (category) {
    params.push(category);
    where = 'WHERE category = $1';
  }
  const res = await query(
    `SELECT p.*, kd.id AS linked_wiring_diagram_id, kd.title AS linked_wiring_diagram_title
     FROM physical_test_protocols p
     LEFT JOIN knowledge_documents kd ON kd.doc_code = p.wiring_diagram_code
     ${where}
     ORDER BY p.category ASC, p.test_code ASC`,
    params
  );
  return res.rows;
}

function evaluatePhysicalVerdict(measuredValue, specMin, specMax) {
  const val = Number(measuredValue);
  const min = Number(specMin);
  const max = Number(specMax);
  if (val >= min && val <= max) {
    return 'PASS';
  }
  // Severe deviation (> 25% outside OEM bounds) flags FAIL_CRITICAL
  const span = Math.max(Math.abs(max - min), 1);
  if (val < min - span * 0.25 || val > max + span * 0.25) {
    return 'FAIL_CRITICAL';
  }
  return val < min ? 'BELOW_SPEC' : 'ABOVE_SPEC';
}

async function recordPhysicalTestResult({
  tenantId,
  userId,
  roleCode,
  machineId,
  faultId = null,
  protocolId,
  measuredValue,
  cylinderOrCircuitReadings = [],
  technicianNotes = null
}) {
  const machine = await verifyTenantMachine(tenantId, machineId);
  const protoRes = await query(
    `SELECT p.*, kd.id AS linked_wiring_diagram_id, kd.doc_code AS linked_wiring_doc_code, kd.title AS linked_wiring_title
     FROM physical_test_protocols p
     LEFT JOIN knowledge_documents kd ON kd.doc_code = p.wiring_diagram_code
     WHERE p.id = $1`,
    [protocolId]
  );
  if (protoRes.rows.length === 0) {
    throw httpError(404, 'PROTOCOL_NOT_FOUND', 'Physical test protocol not found');
  }
  const proto = protoRes.rows[0];

  if (faultId) {
    const fRes = await query('SELECT id FROM detected_faults WHERE id = $1 AND tenant_id = $2', [faultId, tenantId]);
    if (fRes.rows.length === 0) {
      throw httpError(404, 'FAULT_NOT_FOUND', 'Fault record not found in this organization');
    }
  }

  const verdict = evaluatePhysicalVerdict(measuredValue, proto.spec_min, proto.spec_max);
  const ins = await query(
    `INSERT INTO physical_test_results
      (tenant_id, machine_id, fault_id, protocol_id, recorded_by_user_id, measured_value, unit,
       spec_min, spec_max, verdict, cylinder_or_circuit_readings, technician_notes)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11::jsonb,$12)
     RETURNING *`,
    [
      tenantId,
      machineId,
      faultId,
      protocolId,
      userId,
      measuredValue,
      proto.unit,
      proto.spec_min,
      proto.spec_max,
      verdict,
      JSON.stringify(cylinderOrCircuitReadings || []),
      technicianNotes
    ]
  );

  await recordAuditLog({
    tenantId,
    actorType: 'USER',
    actorId: userId,
    actorRole: roleCode,
    action: 'PHYSICAL_TEST_RECORDED',
    entityType: 'physical_test_results',
    entityId: ins.rows[0].id,
    afterState: {
      machineId,
      vinOrSerial: machine.vin_or_serial,
      testCode: proto.test_code,
      measuredValue,
      unit: proto.unit,
      verdict
    }
  });

  return {
    result: ins.rows[0],
    protocol: proto,
    specComparison: {
      measuredValue: Number(measuredValue),
      specMin: Number(proto.spec_min),
      specMax: Number(proto.spec_max),
      unit: proto.unit,
      verdict,
      withinOemSpec: verdict === 'PASS'
    },
    linkedWiringDiagram: proto.linked_wiring_diagram_id
      ? {
          id: proto.linked_wiring_diagram_id,
          docCode: proto.linked_wiring_doc_code,
          title: proto.linked_wiring_title
        }
      : null
  };
}

async function listPhysicalTestResults(tenantId, { machineId = null } = {}) {
  const params = [tenantId];
  let where = 'WHERE r.tenant_id = $1';
  if (machineId) {
    params.push(machineId);
    where += ' AND r.machine_id = $2';
  }
  const res = await query(
    `SELECT r.*, p.test_code, p.category, p.title AS protocol_title, p.wiring_diagram_code,
            rm.vin_or_serial, mm.model_name, u.full_name AS technician_name
     FROM physical_test_results r
     JOIN physical_test_protocols p ON p.id = r.protocol_id
     JOIN registered_machines rm ON rm.id = r.machine_id
     JOIN machine_models mm ON mm.id = rm.model_id
     JOIN users u ON u.id = r.recorded_by_user_id
     ${where}
     ORDER BY r.recorded_at DESC
     LIMIT 100`,
    params
  );
  return res.rows;
}

// 2. Testing Instrument Readings (Multimeter, Pressure Gauge, Oscilloscope, Thermal Camera) (REQ-082, REQ-086)
async function recordInstrumentReading({
  tenantId,
  userId,
  roleCode,
  machineId,
  faultId = null,
  instrumentType,
  captureMode = 'MANUAL_ENTRY',
  parameterName,
  measuredValue,
  unit,
  specMin = null,
  specMax = null,
  probeLocation = null,
  wiringDiagramId = null,
  waveformOrThermalPayload = {},
  notes = null
}) {
  await verifyTenantMachine(tenantId, machineId);
  if (faultId) {
    const fRes = await query('SELECT id FROM detected_faults WHERE id = $1 AND tenant_id = $2', [faultId, tenantId]);
    if (fRes.rows.length === 0) {
      throw httpError(404, 'FAULT_NOT_FOUND', 'Fault record not found in this organization');
    }
  }

  let withinSpec = null;
  if (specMin !== null && specMax !== null) {
    withinSpec = Number(measuredValue) >= Number(specMin) && Number(measuredValue) <= Number(specMax);
  } else if (specMin !== null) {
    withinSpec = Number(measuredValue) >= Number(specMin);
  } else if (specMax !== null) {
    withinSpec = Number(measuredValue) <= Number(specMax);
  }

  const ins = await query(
    `INSERT INTO instrument_readings
      (tenant_id, machine_id, fault_id, recorded_by_user_id, instrument_type, capture_mode,
       parameter_name, measured_value, unit, spec_min, spec_max, within_spec, probe_location,
       wiring_diagram_id, waveform_or_thermal_payload, notes)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15::jsonb,$16)
     RETURNING *`,
    [
      tenantId,
      machineId,
      faultId,
      userId,
      instrumentType,
      captureMode,
      parameterName,
      measuredValue,
      unit,
      specMin,
      specMax,
      withinSpec,
      probeLocation,
      wiringDiagramId,
      JSON.stringify(waveformOrThermalPayload || {}),
      notes
    ]
  );

  await recordAuditLog({
    tenantId,
    actorType: 'USER',
    actorId: userId,
    actorRole: roleCode,
    action: 'INSTRUMENT_READING_RECORDED',
    entityType: 'instrument_readings',
    entityId: ins.rows[0].id,
    afterState: { machineId, instrumentType, captureMode, parameterName, measuredValue, unit, withinSpec }
  });

  return ins.rows[0];
}

async function listInstrumentReadings(tenantId, { machineId = null, instrumentType = null } = {}) {
  const params = [tenantId];
  let where = 'WHERE ir.tenant_id = $1';
  if (machineId) {
    params.push(machineId);
    where += ` AND ir.machine_id = $${params.length}`;
  }
  if (instrumentType) {
    params.push(instrumentType);
    where += ` AND ir.instrument_type = $${params.length}`;
  }
  const res = await query(
    `SELECT ir.*, rm.vin_or_serial, mm.model_name, u.full_name AS technician_name,
            kd.doc_code AS wiring_doc_code, kd.title AS wiring_doc_title
     FROM instrument_readings ir
     JOIN registered_machines rm ON rm.id = ir.machine_id
     JOIN machine_models mm ON mm.id = rm.model_id
     JOIN users u ON u.id = ir.recorded_by_user_id
     LEFT JOIN knowledge_documents kd ON kd.id = ir.wiring_diagram_id
     ${where}
     ORDER BY ir.recorded_at DESC
     LIMIT 100`,
    params
  );
  return res.rows;
}

// 3. Expanded Fault Families & Classification (REQ-084)
async function listFaultFamilies({ category = null } = {}) {
  const params = [];
  let where = '';
  if (category) {
    params.push(category);
    where = 'WHERE family_category = $1';
  }
  const res = await query(
    `SELECT * FROM fault_family_profiles ${where} ORDER BY family_category ASC`,
    params
  );
  return res.rows;
}

async function classifyFaultFamily({ dtcCode = '', symptomText = '', machineId = null, tenantId = null }) {
  const families = await listFaultFamilies();
  const codeUpper = String(dtcCode || '').trim().toUpperCase();
  const symLower = String(symptomText || '').trim().toLowerCase();

  let matched = families.find((f) =>
    (f.dtc_pattern_prefixes || []).some((prefix) => codeUpper && codeUpper.startsWith(String(prefix).toUpperCase()))
  );

  if (!matched && symLower) {
    matched = families.find((f) => {
      const hay = `${f.title} ${f.repair_advisory} ${(f.symptoms || []).join(' ')}`.toLowerCase();
      return symLower.split(/\s+/).filter((w) => w.length >= 3).some((w) => hay.includes(w));
    });
  }

  let machine = null;
  if (machineId && tenantId) {
    machine = await verifyTenantMachine(tenantId, machineId);
  }

  const requiredTestCodes = matched?.required_physical_tests || [];
  const protocolsRes = requiredTestCodes.length > 0
    ? await query('SELECT * FROM physical_test_protocols WHERE test_code = ANY($1::text[])', [requiredTestCodes])
    : { rows: [] };

  const wiringRes = matched
    ? await query(
        `SELECT kd.*, m.name AS manufacturer_name, mm.model_name, mg.generation_code
         FROM knowledge_documents kd
         LEFT JOIN manufacturers m ON m.id = kd.manufacturer_id
         LEFT JOIN machine_models mm ON mm.id = kd.model_id
         LEFT JOIN machine_generations mg ON mg.id = kd.generation_id
         WHERE kd.applicable_fault_families ? $1
         ORDER BY CASE WHEN $2::uuid IS NOT NULL AND kd.generation_id = $2::uuid THEN 0 ELSE 1 END, kd.doc_code ASC`,
        [matched.family_code, machine ? machine.generation_id : null]
      )
    : { rows: [] };

  return {
    matched: Boolean(matched),
    faultFamily: matched || null,
    recommendedPhysicalTests: protocolsRes.rows,
    linkedWiringDocuments: wiringRes.rows
  };
}

// 4. Technical Knowledge Centre & Wiring Diagnostics (REQ-085, REQ-086)
async function listKnowledgeDocuments({ docType = null, manufacturerId = null, generationId = null, search = null } = {}) {
  const params = [];
  const clauses = [];
  if (docType) {
    params.push(docType);
    clauses.push(`kd.doc_type = $${params.length}`);
  }
  if (manufacturerId) {
    params.push(manufacturerId);
    clauses.push(`kd.manufacturer_id = $${params.length}`);
  }
  if (generationId) {
    params.push(generationId);
    clauses.push(`kd.generation_id = $${params.length}`);
  }
  if (search) {
    params.push(`%${search.trim()}%`);
    clauses.push(`(kd.title ILIKE $${params.length} OR kd.doc_code ILIKE $${params.length} OR kd.subsystem ILIKE $${params.length} OR kd.summary ILIKE $${params.length})`);
  }
  const where = clauses.length > 0 ? `WHERE ${clauses.join(' AND ')}` : '';
  const res = await query(
    `SELECT kd.*, m.code AS manufacturer_code, m.name AS manufacturer_name,
            mm.model_code, mm.model_name, mg.generation_code
     FROM knowledge_documents kd
     LEFT JOIN manufacturers m ON m.id = kd.manufacturer_id
     LEFT JOIN machine_models mm ON mm.id = kd.model_id
     LEFT JOIN machine_generations mg ON mg.id = kd.generation_id
     ${where}
     ORDER BY kd.doc_type ASC, kd.doc_code ASC`,
    params
  );
  return res.rows;
}

async function getKnowledgeDocumentById(docId) {
  const res = await query(
    `SELECT kd.*, m.code AS manufacturer_code, m.name AS manufacturer_name,
            mm.model_code, mm.model_name, mg.generation_code, mg.year_start, mg.year_end
     FROM knowledge_documents kd
     LEFT JOIN manufacturers m ON m.id = kd.manufacturer_id
     LEFT JOIN machine_models mm ON mm.id = kd.model_id
     LEFT JOIN machine_generations mg ON mg.id = kd.generation_id
     WHERE kd.id = $1`,
    [docId]
  );
  if (res.rows.length === 0) {
    throw httpError(404, 'KNOWLEDGE_DOC_NOT_FOUND', 'Knowledge document not found');
  }
  return res.rows[0];
}

async function getWiringDiagnostics(tenantId, { machineId = null, generationId = null } = {}) {
  let machine = null;
  let targetGenId = generationId;
  let targetMfrId = null;

  if (machineId) {
    machine = await verifyTenantMachine(tenantId, machineId);
    targetGenId = machine.generation_id;
    targetMfrId = machine.manufacturer_id;
  }

  const diagramsRes = await query(
    `SELECT kd.*, m.code AS manufacturer_code, m.name AS manufacturer_name,
            mm.model_name, mg.generation_code
     FROM knowledge_documents kd
     LEFT JOIN manufacturers m ON m.id = kd.manufacturer_id
     LEFT JOIN machine_models mm ON mm.id = kd.model_id
     LEFT JOIN machine_generations mg ON mg.id = kd.generation_id
     WHERE kd.doc_type IN ('WIRING_DIAGRAM', 'HYDRAULIC_SCHEMATIC')
       AND ($1::uuid IS NULL OR kd.generation_id = $1::uuid OR kd.manufacturer_id = $2::uuid)
     ORDER BY CASE WHEN kd.generation_id = $1::uuid THEN 0 ELSE 1 END, kd.doc_code ASC`,
    [targetGenId, targetMfrId]
  );

  // If no generation-specific diagram exists yet, truthfully disclose and return general wiring references
  const exactMatch = diagramsRes.rows.some((d) => targetGenId && d.generation_id === targetGenId);
  const recentElectricalReadings = machineId
    ? (
        await query(
          `SELECT * FROM instrument_readings
           WHERE tenant_id = $1 AND machine_id = $2 AND instrument_type IN ('MULTIMETER', 'OSCILLOSCOPE', 'CLAMP_METER')
           ORDER BY recorded_at DESC LIMIT 20`,
          [tenantId, machineId]
        )
      ).rows
    : [];

  return {
    machine,
    exactGenerationDiagramAvailable: exactMatch,
    disclosure: exactMatch
      ? null
      : 'Exact model-generation wiring diagram not yet uploaded for this generation; showing available OEM wiring references.',
    wiringDiagrams: diagramsRes.rows.length > 0 ? diagramsRes.rows : await listKnowledgeDocuments({ docType: 'WIRING_DIAGRAM' }),
    recentElectricalReadings
  };
}

// 5. Fleet Management & Multi-Machine Diagnostic History Centre (REQ-089)
async function getFleetDiagnosticHistory(tenantId, { status = null, search = null } = {}) {
  const params = [tenantId];
  const clauses = ['rm.tenant_id = $1'];
  if (status) {
    params.push(status);
    clauses.push(`rm.diagnostic_status = $${params.length}`);
  }
  if (search) {
    params.push(`%${search.trim()}%`);
    clauses.push(`(rm.vin_or_serial ILIKE $${params.length} OR mm.model_name ILIKE $${params.length} OR m.name ILIKE $${params.length} OR COALESCE(rm.registration_plate,'') ILIKE $${params.length})`);
  }

  const machinesRes = await query(
    `SELECT rm.id, rm.vin_or_serial, rm.registration_plate, rm.production_year, rm.diagnostic_status,
            rm.health_score, rm.odometer_km, rm.operating_hours, rm.created_at,
            m.name AS manufacturer_name, m.code AS manufacturer_code,
            mm.model_name, mm.machine_category, mm.powertrain_type, mg.generation_code,
            (SELECT COUNT(*)::int FROM diagnostic_scans ds WHERE ds.machine_id = rm.id AND ds.tenant_id = rm.tenant_id) AS scan_count,
            (SELECT COUNT(*)::int FROM detected_faults df WHERE df.machine_id = rm.id AND df.tenant_id = rm.tenant_id AND df.status <> 'RESOLVED_VERIFIED') AS active_fault_count,
            (SELECT COUNT(*)::int FROM detected_faults df WHERE df.machine_id = rm.id AND df.tenant_id = rm.tenant_id) AS total_fault_count,
            (SELECT COUNT(*)::int FROM physical_test_results pt WHERE pt.machine_id = rm.id AND pt.tenant_id = rm.tenant_id) AS physical_test_count,
            (SELECT COUNT(*)::int FROM instrument_readings ir WHERE ir.machine_id = rm.id AND ir.tenant_id = rm.tenant_id) AS instrument_reading_count,
            (SELECT COUNT(*)::int FROM engineering_reports er WHERE er.machine_id = rm.id AND er.tenant_id = rm.tenant_id) AS report_count,
            (SELECT COUNT(*)::int FROM service_history sh WHERE sh.machine_id = rm.id AND sh.tenant_id = rm.tenant_id) AS service_count,
            (SELECT MAX(ds.started_at) FROM diagnostic_scans ds WHERE ds.machine_id = rm.id AND ds.tenant_id = rm.tenant_id) AS last_scan_at
     FROM registered_machines rm
     JOIN machine_models mm ON mm.id = rm.model_id
     JOIN manufacturers m ON m.id = mm.manufacturer_id
     JOIN machine_generations mg ON mg.id = rm.generation_id
     WHERE ${clauses.join(' AND ')}
     ORDER BY active_fault_count DESC, rm.created_at DESC`,
    params
  );

  const rows = machinesRes.rows;
  const summary = {
    totalMachines: rows.length,
    machinesWithActiveFaults: rows.filter((r) => r.active_fault_count > 0).length,
    totalActiveFaults: rows.reduce((acc, r) => acc + r.active_fault_count, 0),
    totalScans: rows.reduce((acc, r) => acc + r.scan_count, 0),
    totalPhysicalTests: rows.reduce((acc, r) => acc + r.physical_test_count, 0),
    totalInstrumentReadings: rows.reduce((acc, r) => acc + r.instrument_reading_count, 0),
    totalReports: rows.reduce((acc, r) => acc + r.report_count, 0)
  };

  return { summary, fleet: rows };
}

// 6. Manufacturer & Model Coverage Matrix (REQ-090)
async function listManufacturerCoverageMatrix({ coverageStatus = null, manufacturerCode = null, search = null } = {}) {
  const params = [];
  const clauses = [];
  if (coverageStatus) {
    params.push(coverageStatus);
    clauses.push(`mcm.coverage_status = $${params.length}`);
  }
  if (manufacturerCode) {
    params.push(manufacturerCode.toUpperCase());
    clauses.push(`m.code = $${params.length}`);
  }
  if (search) {
    params.push(`%${search.trim()}%`);
    clauses.push(`(m.name ILIKE $${params.length} OR mcm.model_name ILIKE $${params.length} OR mcm.vehicle_class ILIKE $${params.length})`);
  }
  const where = clauses.length > 0 ? `WHERE ${clauses.join(' AND ')}` : '';
  const res = await query(
    `SELECT mcm.*, m.code AS manufacturer_code, m.name AS manufacturer_name, m.country, m.sector
     FROM manufacturer_coverage_matrix mcm
     JOIN manufacturers m ON m.id = mcm.manufacturer_id
     ${where}
     ORDER BY CASE mcm.coverage_status
       WHEN 'TESTED_VERIFIED' THEN 0
       WHEN 'PARTIALLY_TESTED' THEN 1
       ELSE 2
     END, m.name ASC`,
    params
  );

  const summary = {
    totalEntries: res.rows.length,
    testedVerified: res.rows.filter((r) => r.coverage_status === 'TESTED_VERIFIED').length,
    partiallyTested: res.rows.filter((r) => r.coverage_status === 'PARTIALLY_TESTED').length,
    untestedPlanned: res.rows.filter((r) => r.coverage_status === 'UNTESTED_PLANNED').length
  };

  return { summary, matrix: res.rows };
}

// 7. Offline PWA Queue Cloud Synchronization (REQ-091)
async function syncOfflineReadingsBatch({ tenantId, userId, roleCode, deviceLabel = 'PWA Device', queuedItems = [] }) {
  const results = [];
  let syncedCount = 0;
  let failedCount = 0;
  let deduplicatedCount = 0;
  const cloudBackupReceiptId = `CLOUD-SYNC-${Date.now().toString(36).toUpperCase()}-${Math.random().toString(36).slice(2, 6).toUpperCase()}`;

  for (const item of queuedItems) {
    const localId = item.localId || `item-${results.length + 1}`;
    try {
      // Idempotent deduplication by tenant + localId so reconnect retries never duplicate cloud records
      if (item.localId) {
        const dupRes = await query(
          `SELECT id FROM public.audit_logs
           WHERE tenant_id = $1 AND action = 'OFFLINE_RECORD_BACKED_UP' AND after_state->>'localId' = $2
           LIMIT 1`,
          [tenantId, String(item.localId)]
        ).catch(() => ({ rows: [] }));
        if (dupRes.rows.length > 0) {
          deduplicatedCount += 1;
          results.push({ localId, itemType: item.itemType, status: 'DEDUPLICATED', existingAuditId: dupRes.rows[0].id });
          continue;
        }
      }

      if (item.itemType === 'PHYSICAL_TEST') {
        const out = await recordPhysicalTestResult({
          tenantId,
          userId,
          roleCode,
          machineId: item.payload.machineId,
          faultId: item.payload.faultId || null,
          protocolId: item.payload.protocolId,
          measuredValue: Number(item.payload.measuredValue),
          cylinderOrCircuitReadings: item.payload.cylinderOrCircuitReadings || [],
          technicianNotes: `${item.payload.technicianNotes || ''}${item.capturedAt ? ` [Offline captured ${item.capturedAt}]` : ''}`.trim()
        });
        await recordAuditLog({
          tenantId,
          actorType: 'USER',
          actorId: userId,
          actorRole: roleCode,
          action: 'OFFLINE_RECORD_BACKED_UP',
          entityType: 'physical_test_results',
          entityId: out.result.id,
          afterState: { localId, itemType: item.itemType, cloudBackupReceiptId, capturedAt: item.capturedAt || null }
        });
        syncedCount += 1;
        results.push({ localId, itemType: item.itemType, status: 'SYNCED', serverId: out.result.id, verdict: out.specComparison.verdict });
      } else if (item.itemType === 'INSTRUMENT_READING') {
        const reading = await recordInstrumentReading({
          tenantId,
          userId,
          roleCode,
          machineId: item.payload.machineId,
          faultId: item.payload.faultId || null,
          instrumentType: item.payload.instrumentType,
          captureMode: item.payload.captureMode || 'MANUAL_ENTRY',
          parameterName: item.payload.parameterName,
          measuredValue: Number(item.payload.measuredValue),
          unit: item.payload.unit,
          specMin: item.payload.specMin ?? null,
          specMax: item.payload.specMax ?? null,
          probeLocation: item.payload.probeLocation || null,
          wiringDiagramId: item.payload.wiringDiagramId || null,
          notes: `${item.payload.notes || ''}${item.capturedAt ? ` [Offline captured ${item.capturedAt}]` : ''}`.trim()
        });
        await recordAuditLog({
          tenantId,
          actorType: 'USER',
          actorId: userId,
          actorRole: roleCode,
          action: 'OFFLINE_RECORD_BACKED_UP',
          entityType: 'instrument_readings',
          entityId: reading.id,
          afterState: { localId, itemType: item.itemType, cloudBackupReceiptId, capturedAt: item.capturedAt || null }
        });
        syncedCount += 1;
        results.push({ localId, itemType: item.itemType, status: 'SYNCED', serverId: reading.id, withinSpec: reading.within_spec });
      } else if (item.itemType === 'DIAGNOSTIC_NOTE' || item.itemType === 'FIELD_INSPECTION') {
        const title = String(item.payload.title || (item.itemType === 'FIELD_INSPECTION' ? 'Offline Field Inspection' : 'Offline Diagnostic Note')).trim().slice(0, 180);
        const notes = String(item.payload.notes || item.payload.summary || '').trim().slice(0, 2000);
        if (!notes) {
          throw httpError(400, 'EMPTY_OFFLINE_NOTE', 'Offline diagnostic note or inspection requires non-empty notes/summary.');
        }
        let verifiedMachineId = null;
        if (item.payload.machineId) {
          const machine = await verifyTenantMachine(tenantId, item.payload.machineId);
          verifiedMachineId = machine.id;
        }
        const savedAudit = await recordAuditLog({
          tenantId,
          actorType: 'USER',
          actorId: userId,
          actorRole: roleCode,
          action: 'OFFLINE_RECORD_BACKED_UP',
          entityType: item.itemType === 'FIELD_INSPECTION' ? 'field_inspection_offline' : 'diagnostic_note_offline',
          entityId: verifiedMachineId,
          afterState: {
            localId,
            itemType: item.itemType,
            cloudBackupReceiptId,
            deviceLabel,
            title,
            notes,
            machineId: verifiedMachineId,
            severity: item.payload.severity || 'INFO',
            capturedAt: item.capturedAt || null
          }
        });
        syncedCount += 1;
        results.push({ localId, itemType: item.itemType, status: 'SYNCED', serverId: savedAudit?.id || localId });
      } else {
        failedCount += 1;
        results.push({ localId, itemType: item.itemType, status: 'FAILED', error: `Unsupported offline queue itemType: ${item.itemType}` });
      }
    } catch (err) {
      failedCount += 1;
      results.push({ localId, itemType: item.itemType, status: 'FAILED', error: err.message, code: err.code || 'SYNC_ITEM_ERROR' });
    }
  }

  await recordAuditLog({
    tenantId,
    actorType: 'USER',
    actorId: userId,
    actorRole: roleCode,
    action: 'OFFLINE_PWA_BATCH_SYNCED',
    entityType: 'offline_sync_batch',
    afterState: { deviceLabel, cloudBackupReceiptId, totalQueued: queuedItems.length, syncedCount, deduplicatedCount, failedCount }
  });

  return {
    cloudBackupReceiptId,
    cloudHost: 'POSTGRESQL_CLOUD_PERSISTENT',
    deviceLabel,
    totalQueued: queuedItems.length,
    syncedCount,
    deduplicatedCount,
    failedCount,
    syncedAt: new Date().toISOString(),
    results
  };
}

module.exports = {
  listPhysicalTestProtocols,
  recordPhysicalTestResult,
  listPhysicalTestResults,
  recordInstrumentReading,
  listInstrumentReadings,
  listFaultFamilies,
  classifyFaultFamily,
  listKnowledgeDocuments,
  getKnowledgeDocumentById,
  getWiringDiagnostics,
  getFleetDiagnosticHistory,
  listManufacturerCoverageMatrix,
  syncOfflineReadingsBatch
};
