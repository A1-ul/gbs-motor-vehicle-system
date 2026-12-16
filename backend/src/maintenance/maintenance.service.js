'use strict';

const { query } = require('../config/database');
const { recordAuditLog } = require('../audit/audit.service');
const { createNotification } = require('../notifications/notification.service');

function httpError(statusCode, code, message) {
  const err = new Error(message);
  err.statusCode = statusCode;
  err.code = code;
  return err;
}

async function listSchedules(tenantId, filters = {}) {
  const params = [tenantId];
  const where = ['ms.tenant_id = $1'];
  if (filters.machineId) {
    params.push(filters.machineId);
    where.push(`ms.machine_id = $${params.length}`);
  }
  if (filters.status) {
    params.push(filters.status);
    where.push(`ms.status = $${params.length}`);
  }

  const res = await query(
    `SELECT ms.*, rm.vin_or_serial, mm.model_name, u.full_name AS assigned_to_name
     FROM maintenance_schedules ms
     JOIN registered_machines rm ON rm.id = ms.machine_id
     JOIN machine_models mm ON mm.id = rm.model_id
     LEFT JOIN users u ON u.id = ms.assigned_to_user_id
     WHERE ${where.join(' AND ')}
     ORDER BY ms.due_date ASC LIMIT 100`,
    params
  );
  return res.rows;
}

async function createSchedule(tenantId, actor, payload) {
  const mRes = await query('SELECT id, vin_or_serial FROM registered_machines WHERE id = $1 AND tenant_id = $2', [payload.machineId, tenantId]);
  if (mRes.rows.length === 0) throw httpError(404, 'MACHINE_NOT_FOUND', 'Registered machine not found.');

  const res = await query(
    `INSERT INTO maintenance_schedules
      (tenant_id, machine_id, title, maintenance_type, priority, assigned_to_user_id, due_date, status, notes)
     VALUES ($1,$2,$3,$4,$5,$6,$7,'SCHEDULED',$8)
     RETURNING *`,
    [
      tenantId,
      payload.machineId,
      payload.title,
      payload.maintenanceType,
      payload.priority,
      payload.assignedToUserId || null,
      payload.dueDate,
      payload.notes || null
    ]
  );

  if (payload.assignedToUserId) {
    await createNotification({
      tenantId,
      recipientUserId: payload.assignedToUserId,
      category: 'SYSTEM_NOTICE',
      severity: payload.priority === 'CRITICAL' ? 'CRITICAL' : 'MEDIUM',
      title: `Maintenance Assigned: ${payload.title}`,
      message: `${payload.maintenanceType} due ${payload.dueDate} for machine ${mRes.rows[0].vin_or_serial}.`
    }).catch(() => {});
  }

  await recordAuditLog({
    tenantId,
    actorType: 'USER',
    actorId: actor.id,
    actorRole: actor.roleCode,
    action: 'MAINTENANCE_SCHEDULE_CREATED',
    entityType: 'maintenance_schedules',
    entityId: res.rows[0].id,
    afterState: res.rows[0]
  });

  return res.rows[0];
}

async function updateScheduleStatus(tenantId, actor, scheduleId, { status, notes }) {
  const res = await query(
    `UPDATE maintenance_schedules
     SET status = $3, notes = COALESCE($4, notes), updated_at = NOW()
     WHERE id = $1 AND tenant_id = $2
     RETURNING *`,
    [scheduleId, tenantId, status, notes || null]
  );
  if (res.rows.length === 0) throw httpError(404, 'SCHEDULE_NOT_FOUND', 'Maintenance schedule not found.');
  return res.rows[0];
}

async function listMachineServiceHistory(tenantId, machineId) {
  const mRes = await query('SELECT id FROM registered_machines WHERE id = $1 AND tenant_id = $2', [machineId, tenantId]);
  if (mRes.rows.length === 0) throw httpError(404, 'MACHINE_NOT_FOUND', 'Registered machine not found.');

  const res = await query(
    `SELECT sh.*, u.full_name AS technician_name
     FROM service_history sh
     LEFT JOIN users u ON u.id = sh.technician_user_id
     WHERE sh.tenant_id = $1 AND sh.machine_id = $2
     ORDER BY sh.performed_at DESC LIMIT 100`,
    [tenantId, machineId]
  );
  return res.rows;
}

async function addServiceHistoryEntry(tenantId, actor, machineId, payload) {
  const mRes = await query('SELECT id FROM registered_machines WHERE id = $1 AND tenant_id = $2', [machineId, tenantId]);
  if (mRes.rows.length === 0) throw httpError(404, 'MACHINE_NOT_FOUND', 'Registered machine not found.');

  const res = await query(
    `INSERT INTO service_history
      (tenant_id, machine_id, technician_user_id, case_id, service_summary, parts_replaced, total_cost_usd, verified_resolved)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8)
     RETURNING *`,
    [
      tenantId,
      machineId,
      actor.id,
      payload.caseId || null,
      payload.serviceSummary,
      JSON.stringify(payload.partsReplaced || []),
      payload.totalCostUsd ?? null,
      Boolean(payload.verifiedResolved)
    ]
  );
  return res.rows[0];
}

module.exports = {
  listSchedules,
  createSchedule,
  updateScheduleStatus,
  listMachineServiceHistory,
  addServiceHistoryEntry
};
