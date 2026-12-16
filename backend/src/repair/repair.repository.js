'use strict';

const { query } = require('../config/database');

async function findTenantFault(tenantId, faultId) {
  const res = await query(
    `SELECT df.*, rm.vin_or_serial, rm.generation_id, rm.operating_hours, rm.assigned_operator_id,
            mm.model_name, mm.machine_category, mfr.name AS manufacturer_name, mg.generation_code
     FROM detected_faults df
     JOIN registered_machines rm ON rm.id = df.machine_id
     JOIN machine_models mm ON mm.id = rm.model_id
     JOIN manufacturers mfr ON mfr.id = mm.manufacturer_id
     JOIN machine_generations mg ON mg.id = rm.generation_id
     WHERE df.id = $1 AND df.tenant_id = $2`,
    [faultId, tenantId]
  );
  return res.rows[0] || null;
}

async function listTenantCases(tenantId, filters = {}) {
  const params = [tenantId];
  const where = ['frc.tenant_id = $1'];
  if (filters.machineId) {
    params.push(filters.machineId);
    where.push(`frc.machine_id = $${params.length}`);
  }
  if (filters.status) {
    params.push(filters.status);
    where.push(`frc.case_status = $${params.length}`);
  }
  if (filters.severity) {
    params.push(filters.severity);
    where.push(`frc.severity = $${params.length}`);
  }

  const res = await query(
    `SELECT frc.*, df.fault_code, df.title AS fault_title, df.confirmation_status,
            rm.vin_or_serial, mm.model_name, u.full_name AS assigned_technician_name
     FROM fault_response_cases frc
     JOIN detected_faults df ON df.id = frc.fault_id
     JOIN registered_machines rm ON rm.id = frc.machine_id
     JOIN machine_models mm ON mm.id = rm.model_id
     LEFT JOIN users u ON u.id = frc.assigned_technician_id
     WHERE ${where.join(' AND ')}
     ORDER BY frc.created_at DESC LIMIT 150`,
    params
  );
  return res.rows;
}

async function findCaseDetails(tenantId, caseId) {
  const caseRes = await query(
    `SELECT frc.*, df.fault_code, df.title AS fault_title, df.simple_explanation, df.technical_explanation,
            df.confirmation_status, df.component_id, rm.vin_or_serial, rm.generation_id,
            mm.model_name, mm.machine_category, mfr.name AS manufacturer_name
     FROM fault_response_cases frc
     JOIN detected_faults df ON df.id = frc.fault_id
     JOIN registered_machines rm ON rm.id = frc.machine_id
     JOIN machine_models mm ON mm.id = rm.model_id
     JOIN manufacturers mfr ON mfr.id = mm.manufacturer_id
     WHERE frc.id = $1 AND frc.tenant_id = $2`,
    [caseId, tenantId]
  );
  if (caseRes.rows.length === 0) return null;

  const [alerts, escalations, workflows, verifications] = await Promise.all([
    query('SELECT * FROM wrong_action_alerts WHERE case_id = $1 ORDER BY created_at DESC', [caseId]),
    query('SELECT * FROM escalations WHERE case_id = $1 ORDER BY created_at DESC', [caseId]),
    query('SELECT * FROM repair_workflows WHERE case_id = $1 ORDER BY created_at DESC', [caseId]),
    query('SELECT * FROM repair_verifications WHERE case_id = $1 ORDER BY verified_at DESC', [caseId])
  ]);

  return {
    faultCase: caseRes.rows[0],
    wrongActionAlerts: alerts.rows,
    escalations: escalations.rows,
    workflows: workflows.rows,
    verifications: verifications.rows
  };
}

async function findWorkflowWithSteps(tenantId, workflowId) {
  const wfRes = await query(
    `SELECT rw.*, frc.fault_id, frc.severity, frc.case_status, rm.vin_or_serial, mm.model_name
     FROM repair_workflows rw
     JOIN fault_response_cases frc ON frc.id = rw.case_id
     JOIN registered_machines rm ON rm.id = rw.machine_id
     JOIN machine_models mm ON mm.id = rm.model_id
     WHERE rw.id = $1 AND rw.tenant_id = $2`,
    [workflowId, tenantId]
  );
  if (wfRes.rows.length === 0) return null;

  const stepsRes = await query(
    `SELECT rws.*, c.component_code, c.name AS component_name, c.oem_part_number
     FROM repair_workflow_steps rws
     LEFT JOIN components c ON c.id = rws.highlighted_component_id
     WHERE rws.workflow_id = $1
     ORDER BY rws.step_number ASC`,
    [workflowId]
  );

  return { workflow: wfRes.rows[0], steps: stepsRes.rows };
}

module.exports = {
  findTenantFault,
  listTenantCases,
  findCaseDetails,
  findWorkflowWithSteps
};
