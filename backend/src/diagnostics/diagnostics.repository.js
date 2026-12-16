'use strict';

const { query } = require('../config/database');

async function findTenantMachine(tenantId, machineId) {
  const res = await query(
    `SELECT rm.*, mm.model_code, mm.model_name, mm.machine_category, mm.heavy_category, mm.powertrain_type,
            mfr.name AS manufacturer_name, mg.generation_code
     FROM registered_machines rm
     JOIN machine_models mm ON mm.id = rm.model_id
     JOIN manufacturers mfr ON mfr.id = mm.manufacturer_id
     JOIN machine_generations mg ON mg.id = rm.generation_id
     WHERE rm.id = $1 AND rm.tenant_id = $2`,
    [machineId, tenantId]
  );
  return res.rows[0] || null;
}

async function listTenantScans(tenantId, machineId = null) {
  const params = [tenantId];
  let where = 'WHERE ds.tenant_id = $1';
  if (machineId) {
    params.push(machineId);
    where += ` AND ds.machine_id = $2`;
  }
  const res = await query(
    `SELECT ds.*, rm.vin_or_serial, mm.model_name, mfr.name AS manufacturer_name
     FROM diagnostic_scans ds
     JOIN registered_machines rm ON rm.id = ds.machine_id
     JOIN machine_models mm ON mm.id = rm.model_id
     JOIN manufacturers mfr ON mfr.id = mm.manufacturer_id
     ${where}
     ORDER BY ds.started_at DESC
     LIMIT 100`,
    params
  );
  return res.rows;
}

async function findScanDetails(tenantId, scanId) {
  const scanRes = await query(
    `SELECT ds.*, rm.vin_or_serial, mm.model_name, mfr.name AS manufacturer_name
     FROM diagnostic_scans ds
     JOIN registered_machines rm ON rm.id = ds.machine_id
     JOIN machine_models mm ON mm.id = rm.model_id
     JOIN manufacturers mfr ON mfr.id = mm.manufacturer_id
     WHERE ds.id = $1 AND ds.tenant_id = $2`,
    [scanId, tenantId]
  );
  if (scanRes.rows.length === 0) return null;

  const [subRes, faultsRes, healthRes] = await Promise.all([
    query('SELECT * FROM scan_subsystem_results WHERE scan_id = $1 ORDER BY subsystem_name ASC', [scanId]),
    query('SELECT * FROM detected_faults WHERE scan_id = $1 ORDER BY severity ASC, detected_at DESC', [scanId]),
    query('SELECT * FROM engine_health_assessments WHERE scan_id = $1 ORDER BY assessed_at DESC LIMIT 1', [scanId])
  ]);

  return {
    scan: scanRes.rows[0],
    subsystems: subRes.rows,
    faults: faultsRes.rows,
    engineHealth: healthRes.rows[0] || null
  };
}

async function listMachineEngineHealth(tenantId, machineId) {
  const res = await query(
    `SELECT * FROM engine_health_assessments
     WHERE tenant_id = $1 AND machine_id = $2
     ORDER BY assessed_at DESC
     LIMIT 25`,
    [tenantId, machineId]
  );
  return res.rows;
}

async function listTenantFaults(tenantId, filters = {}) {
  const params = [tenantId];
  const where = ['df.tenant_id = $1'];
  if (filters.machineId) {
    params.push(filters.machineId);
    where.push(`df.machine_id = $${params.length}`);
  }
  if (filters.status) {
    params.push(filters.status);
    where.push(`df.status = $${params.length}`);
  }
  if (filters.severity) {
    params.push(filters.severity);
    where.push(`df.severity = $${params.length}`);
  }
  const res = await query(
    `SELECT df.*, rm.vin_or_serial, mm.model_name, c.component_code, c.name AS component_name, c.oem_part_number
     FROM detected_faults df
     JOIN registered_machines rm ON rm.id = df.machine_id
     JOIN machine_models mm ON mm.id = rm.model_id
     LEFT JOIN components c ON c.id = df.component_id
     WHERE ${where.join(' AND ')}
     ORDER BY df.detected_at DESC
     LIMIT 200`,
    params
  );
  return res.rows;
}

async function findTenantFaultById(tenantId, faultId) {
  const res = await query(
    `SELECT df.*, rm.vin_or_serial, mm.model_name, mfr.name AS manufacturer_name
     FROM detected_faults df
     JOIN registered_machines rm ON rm.id = df.machine_id
     JOIN machine_models mm ON mm.id = rm.model_id
     JOIN manufacturers mfr ON mfr.id = mm.manufacturer_id
     WHERE df.id = $1 AND df.tenant_id = $2`,
    [faultId, tenantId]
  );
  return res.rows[0] || null;
}

async function listSensorReadings(tenantId, machineId, limit = 100) {
  const res = await query(
    `SELECT * FROM sensor_readings
     WHERE tenant_id = $1 AND machine_id = $2
     ORDER BY recorded_at DESC
     LIMIT $3`,
    [tenantId, machineId, Math.min(Number(limit) || 100, 300)]
  );
  return res.rows;
}

async function listEarlyWarnings(tenantId, machineId = null) {
  const params = [tenantId];
  let extra = '';
  if (machineId) {
    params.push(machineId);
    extra = 'AND ew.machine_id = $2';
  }
  const res = await query(
    `SELECT ew.*, rm.vin_or_serial, mm.model_name
     FROM early_warnings ew
     JOIN registered_machines rm ON rm.id = ew.machine_id
     JOIN machine_models mm ON mm.id = rm.model_id
     WHERE ew.tenant_id = $1 ${extra}
     ORDER BY ew.acknowledged ASC, ew.created_at DESC
     LIMIT 100`,
    params
  );
  return res.rows;
}

async function listFaultInvestigations(tenantId, faultId) {
  const invRes = await query(
    `SELECT * FROM root_cause_investigations
     WHERE tenant_id = $1 AND fault_id = $2
     ORDER BY created_at DESC`,
    [tenantId, faultId]
  );
  const items = [];
  for (const inv of invRes.rows) {
    const evRes = await query(
      `SELECT fei.*, c.component_code, c.oem_part_number
       FROM fault_evidence_items fei
       LEFT JOIN components c ON c.id = fei.component_id
       WHERE fei.investigation_id = $1
       ORDER BY fei.component_name ASC`,
      [inv.id]
    );
    items.push({ ...inv, evidenceItems: evRes.rows });
  }
  return items;
}

async function listPredictiveOverview(tenantId, machineId) {
  const [predictions, lifespans] = await Promise.all([
    query(
      `SELECT * FROM predictive_assessments
       WHERE tenant_id = $1 AND machine_id = $2
       ORDER BY computed_at DESC
       LIMIT 30`,
      [tenantId, machineId]
    ),
    query(
      `SELECT cle.*, c.component_code, c.name AS component_name, c.oem_part_number
       FROM component_lifespan_estimates cle
       JOIN components c ON c.id = cle.component_id
       WHERE cle.tenant_id = $1 AND cle.machine_id = $2
       ORDER BY cle.estimated_remaining_hours ASC`,
      [tenantId, machineId]
    )
  ]);
  return {
    predictiveAssessments: predictions.rows,
    componentLifespans: lifespans.rows
  };
}

module.exports = {
  findTenantMachine,
  listTenantScans,
  findScanDetails,
  listMachineEngineHealth,
  listTenantFaults,
  findTenantFaultById,
  listSensorReadings,
  listEarlyWarnings,
  listFaultInvestigations,
  listPredictiveOverview
};
