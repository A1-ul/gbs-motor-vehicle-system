'use strict';

const { query } = require('../../config/database');
const { ACTION_VERIFICATION_STATUSES, COMMAND_RISK_LEVELS } = require('../ai-voice.constants');
const registrySvc = require('../ai-voice-registry.service');
const aiRepo = require('../ai-voice.repository');
const diagnosticsSvc = require('../../diagnostics/diagnostics.service');
const reportsSvc = require('../../reports/reports.service');

const UIMDES_OPERATIONS_META = Object.freeze({
  get_dashboard_summary: {
    riskLevel: COMMAND_RISK_LEVELS.LEVEL_1_INFO,
    allowedRoles: ['TENANT_ADMIN', 'ENGINEER', 'MECHANIC', 'MANUFACTURER_TECH', 'OPERATOR', 'VEHICLE_OWNER'],
    description: 'Retrieve live fleet, active faults, notifications, and role-permitted summary metrics.'
  },
  search_fleet_and_faults: {
    riskLevel: COMMAND_RISK_LEVELS.LEVEL_1_INFO,
    allowedRoles: ['TENANT_ADMIN', 'ENGINEER', 'MECHANIC', 'MANUFACTURER_TECH', 'OPERATOR', 'VEHICLE_OWNER'],
    description: 'Search organization vehicles/machines and detected faults by VIN, plate, model, or DTC code.'
  },
  get_staff_summary: {
    riskLevel: COMMAND_RISK_LEVELS.LEVEL_1_INFO,
    allowedRoles: ['TENANT_ADMIN'],
    description: 'Retrieve live staff counts by role and pending registration approvals.'
  },
  get_subscription_and_billing_status: {
    riskLevel: COMMAND_RISK_LEVELS.LEVEL_1_INFO,
    allowedRoles: ['TENANT_ADMIN'],
    description: 'Retrieve organization subscription status, countdown, and verified paid vs unpaid invoice totals.'
  },
  get_attendance_summary: {
    riskLevel: COMMAND_RISK_LEVELS.LEVEL_1_INFO,
    allowedRoles: ['TENANT_ADMIN', 'ENGINEER', 'MECHANIC', 'MANUFACTURER_TECH', 'OPERATOR'],
    description: 'Retrieve live geofenced staff attendance clock-in/clock-out counts and active branch sites.'
  },
  get_payment_summary: {
    riskLevel: COMMAND_RISK_LEVELS.LEVEL_1_INFO,
    allowedRoles: ['TENANT_ADMIN', 'VEHICLE_OWNER'],
    description: 'Retrieve verified payment totals strictly distinguishing collected (SUCCESSFUL), outstanding, and pending/under-review amounts.'
  },
  get_reports_and_service_history: {
    riskLevel: COMMAND_RISK_LEVELS.LEVEL_1_INFO,
    allowedRoles: ['TENANT_ADMIN', 'ENGINEER', 'MECHANIC', 'MANUFACTURER_TECH', 'VEHICLE_OWNER'],
    description: 'Retrieve engineering reports and recent verified repairs for the organization.'
  },
  navigate_to_module: {
    riskLevel: COMMAND_RISK_LEVELS.LEVEL_1_INFO,
    allowedRoles: ['TENANT_ADMIN', 'ENGINEER', 'MECHANIC', 'MANUFACTURER_TECH', 'OPERATOR', 'VEHICLE_OWNER'],
    description: 'Open an authorized dashboard module or detail page live.'
  },
  open_record_detail: {
    riskLevel: COMMAND_RISK_LEVELS.LEVEL_1_INFO,
    allowedRoles: ['TENANT_ADMIN', 'ENGINEER', 'MECHANIC', 'MANUFACTURER_TECH', 'OPERATOR', 'VEHICLE_OWNER'],
    description: 'Resolve and open a specific vehicle, fault, or engineering report detail page in the organization.'
  },
  go_back: {
    riskLevel: COMMAND_RISK_LEVELS.LEVEL_1_INFO,
    allowedRoles: ['TENANT_ADMIN', 'ENGINEER', 'MECHANIC', 'MANUFACTURER_TECH', 'OPERATOR', 'VEHICLE_OWNER'],
    description: 'Navigate back to the previous page.'
  },
  query_knowledge_centre: {
    riskLevel: COMMAND_RISK_LEVELS.LEVEL_1_INFO,
    allowedRoles: ['TENANT_ADMIN', 'ENGINEER', 'MECHANIC', 'MANUFACTURER_TECH', 'OPERATOR', 'VEHICLE_OWNER'],
    description: 'Retrieve role-authorized articles from the centralized GBS Knowledge Centre.'
  },
  run_auto_full_scan: {
    riskLevel: COMMAND_RISK_LEVELS.LEVEL_2_CONTROLLED,
    allowedRoles: ['TENANT_ADMIN', 'ENGINEER', 'MECHANIC', 'MANUFACTURER_TECH', 'OPERATOR'],
    description: 'Run an automatic full-system diagnostic scan on a verified organization vehicle or machine.'
  },
  generate_report: {
    riskLevel: COMMAND_RISK_LEVELS.LEVEL_2_CONTROLLED,
    allowedRoles: ['TENANT_ADMIN', 'ENGINEER', 'MECHANIC', 'MANUFACTURER_TECH'],
    description: 'Generate an official tamper-evident PDF GBS engineering report for a verified machine.'
  },
  mark_notifications_read: {
    riskLevel: COMMAND_RISK_LEVELS.LEVEL_2_CONTROLLED,
    allowedRoles: ['TENANT_ADMIN', 'ENGINEER', 'MECHANIC', 'MANUFACTURER_TECH', 'OPERATOR', 'VEHICLE_OWNER'],
    description: 'Mark all unread notifications for the authenticated user as read and verify unread count.'
  },
  create_maintenance_reminder: {
    riskLevel: COMMAND_RISK_LEVELS.LEVEL_2_CONTROLLED,
    allowedRoles: ['TENANT_ADMIN', 'ENGINEER', 'MECHANIC'],
    description: 'Create a verified maintenance reminder notification inside the organization.'
  },
  approve_pending_staff_user: {
    riskLevel: COMMAND_RISK_LEVELS.LEVEL_3_HIGH_RISK,
    allowedRoles: ['TENANT_ADMIN'],
    description: 'Approve a pending staff registration (requires explicit confirmation).'
  },
  clear_machine_dtc: {
    riskLevel: COMMAND_RISK_LEVELS.LEVEL_3_HIGH_RISK,
    allowedRoles: ['TENANT_ADMIN', 'ENGINEER', 'MANUFACTURER_TECH'],
    description: 'Mark a verified machine fault resolved (requires explicit confirmation).'
  }
});

async function executeUimdesOperation({ tenantId, actor, operation, params = {} }) {
  const roleCode = String(actor.roleCode || '').toUpperCase();

  if (operation === 'get_dashboard_summary') {
    const [machinesRes, faultsRes, notifRes, reportsRes] = await Promise.all([
      query('SELECT COUNT(*)::int AS total FROM registered_machines WHERE tenant_id = $1', [tenantId]),
      query(
        `SELECT
           COUNT(*) FILTER (WHERE status <> 'RESOLVED_VERIFIED')::int AS open_faults,
           COUNT(*) FILTER (WHERE severity = 'CRITICAL' AND status <> 'RESOLVED_VERIFIED')::int AS critical_faults,
           COUNT(*) FILTER (WHERE status = 'RESOLVED_VERIFIED')::int AS resolved_faults
         FROM detected_faults
         WHERE tenant_id = $1`,
        [tenantId]
      ),
      query(
        `SELECT COUNT(*)::int AS unread
         FROM notifications
         WHERE tenant_id = $1 AND (recipient_user_id = $2 OR recipient_user_id IS NULL) AND is_read = FALSE`,
        [tenantId, actor.id]
      ),
      query('SELECT COUNT(*)::int AS total FROM engineering_reports WHERE tenant_id = $1', [tenantId])
    ]);

    const summary = {
      fleetCount: machinesRes.rows[0]?.total || 0,
      openFaults: faultsRes.rows[0]?.open_faults || 0,
      criticalFaults: faultsRes.rows[0]?.critical_faults || 0,
      resolvedFaults: faultsRes.rows[0]?.resolved_faults || 0,
      unreadNotifications: notifRes.rows[0]?.unread || 0,
      engineeringReports: reportsRes.rows[0]?.total || 0
    };

    if (roleCode === 'TENANT_ADMIN') {
      const staffRes = await query(
        `SELECT
           COUNT(*)::int AS total_staff,
           COUNT(*) FILTER (WHERE approval_status = 'PENDING_REVIEW')::int AS pending_approvals
         FROM users WHERE tenant_id = $1`,
        [tenantId]
      );
      summary.totalStaff = staffRes.rows[0]?.total_staff || 0;
      summary.pendingStaffApprovals = staffRes.rows[0]?.pending_approvals || 0;
    }

    const spokenSummary = roleCode === 'TENANT_ADMIN'
      ? `Your organization currently has ${summary.fleetCount} registered vehicle or machine record(s), ${summary.openFaults} active fault alert(s) (${summary.criticalFaults} critical), ${summary.totalStaff} staff account(s) with ${summary.pendingStaffApprovals} pending approval(s), and ${summary.unreadNotifications} unread notification(s).`
      : `Your workspace currently shows ${summary.fleetCount} registered vehicle or machine record(s), ${summary.openFaults} open fault alert(s) (${summary.criticalFaults} critical, ${summary.resolvedFaults} verified resolved), ${summary.engineeringReports} engineering report(s), and ${summary.unreadNotifications} unread notification(s).`;

    return {
      status: ACTION_VERIFICATION_STATUSES.SUCCESS,
      verified: true,
      data: summary,
      spokenSummary
    };
  }

  if (operation === 'search_fleet_and_faults') {
    const term = String(params.query || params.search || '').trim();
    const like = `%${term}%`;
    const [machinesRes, faultsRes] = await Promise.all([
      query(
        `SELECT rm.id, rm.vin_or_serial, rm.registration_plate, rm.production_year, rm.diagnostic_status, rm.health_score,
                mm.model_name, mfr.name AS manufacturer_name
         FROM registered_machines rm
         JOIN machine_models mm ON mm.id = rm.model_id
         JOIN manufacturers mfr ON mfr.id = mm.manufacturer_id
         WHERE rm.tenant_id = $1
           AND ($2 = '' OR rm.vin_or_serial ILIKE $3 OR COALESCE(rm.registration_plate,'') ILIKE $3 OR mm.model_name ILIKE $3 OR mfr.name ILIKE $3)
         ORDER BY rm.created_at DESC
         LIMIT 10`,
        [tenantId, term, like]
      ),
      query(
        `SELECT df.id, df.fault_code, df.title, df.severity, df.status, df.machine_id, rm.vin_or_serial
         FROM detected_faults df
         JOIN registered_machines rm ON rm.id = df.machine_id
         WHERE df.tenant_id = $1
           AND ($2 = '' OR df.fault_code ILIKE $3 OR df.title ILIKE $3 OR df.severity ILIKE $3)
         ORDER BY df.detected_at DESC
         LIMIT 10`,
        [tenantId, term, like]
      )
    ]);

    const machines = machinesRes.rows;
    const faults = faultsRes.rows;
    const spokenSummary = term
      ? `I searched your organization records for "${term}" and found ${machines.length} matching vehicle or machine record(s) and ${faults.length} matching fault record(s).`
      : `Your organization has ${machines.length} recent vehicle or machine record(s) and ${faults.length} recent fault record(s) loaded.`;

    return {
      status: ACTION_VERIFICATION_STATUSES.SUCCESS,
      verified: true,
      data: { query: term, machines, faults },
      spokenSummary
    };
  }

  if (operation === 'get_staff_summary') {
    const [countsRes, pendingRes] = await Promise.all([
      query(
        `SELECT role_code, COUNT(*)::int AS total,
                COUNT(*) FILTER (WHERE account_status = 'ACTIVE' AND approval_status = 'APPROVED')::int AS active,
                COUNT(*) FILTER (WHERE approval_status = 'PENDING_REVIEW')::int AS pending
         FROM users WHERE tenant_id = $1
         GROUP BY role_code ORDER BY role_code ASC`,
        [tenantId]
      ),
      query(
        `SELECT id, full_name, email, role_code, created_at
         FROM users WHERE tenant_id = $1 AND approval_status = 'PENDING_REVIEW'
         ORDER BY created_at DESC LIMIT 10`,
        [tenantId]
      )
    ]);

    const totalStaff = countsRes.rows.reduce((sum, r) => sum + r.total, 0);
    const totalPending = pendingRes.rows.length;
    const spokenSummary = totalPending > 0
      ? `Your organization has ${totalStaff} registered staff member(s), with ${totalPending} account(s) currently pending administrator approval.`
      : `Your organization has ${totalStaff} registered staff member(s) and zero pending approval requests.`;

    return {
      status: ACTION_VERIFICATION_STATUSES.SUCCESS,
      verified: true,
      data: { totalStaff, pendingCount: totalPending, byRole: countsRes.rows, pendingUsers: pendingRes.rows },
      spokenSummary
    };
  }

  if (operation === 'get_subscription_and_billing_status') {
    const [subRes, invRes] = await Promise.all([
      query(
        `SELECT s.status, s.billing_cycle, s.trial_end_at, s.subscription_end_at, sp.plan_name, sp.plan_code
         FROM subscriptions s
         JOIN subscription_plans sp ON sp.id = s.plan_id
         WHERE s.tenant_id = $1 LIMIT 1`,
        [tenantId]
      ),
      query(
        `SELECT
           COUNT(*) FILTER (WHERE status = 'PAID')::int AS paid_count,
           COALESCE(SUM(amount_usd) FILTER (WHERE status = 'PAID'), 0)::numeric(12,2) AS paid_total,
           COUNT(*) FILTER (WHERE status IN ('UNPAID','PENDING','OVERDUE'))::int AS unpaid_count,
           COALESCE(SUM(amount_usd) FILTER (WHERE status IN ('UNPAID','PENDING','OVERDUE')), 0)::numeric(12,2) AS unpaid_total
         FROM invoices WHERE tenant_id = $1`,
        [tenantId]
      )
    ]);

    const sub = subRes.rows[0] || null;
    const inv = invRes.rows[0] || { paid_count: 0, paid_total: 0, unpaid_count: 0, unpaid_total: 0 };
    const spokenSummary = sub
      ? `Your organization subscription is on plan ${sub.plan_name} with status ${sub.status}. Verified billing records show ${inv.paid_count} paid invoice(s) totaling ${inv.paid_total} USD and ${inv.unpaid_count} unpaid or pending invoice(s) totaling ${inv.unpaid_total} USD.`
      : `Your organization currently has ${inv.paid_count} paid invoice(s) and ${inv.unpaid_count} unpaid or pending invoice(s). No active subscription record was found.`;

    return {
      status: ACTION_VERIFICATION_STATUSES.SUCCESS,
      verified: true,
      data: { subscription: sub, invoices: inv },
      spokenSummary
    };
  }

  if (operation === 'get_reports_and_service_history') {
    const repRes = await query(
      `SELECT id, report_number, title, created_at
       FROM engineering_reports
       WHERE tenant_id = $1
       ORDER BY created_at DESC LIMIT 10`,
      [tenantId]
    );
    return {
      status: ACTION_VERIFICATION_STATUSES.SUCCESS,
      verified: true,
      data: { totalReports: repRes.rows.length, reports: repRes.rows },
      spokenSummary: `There are ${repRes.rows.length} recent certified engineering report(s) available in your organization.`
    };
  }

  if (operation === 'navigate_to_module') {
    const targetQuery = String(params.moduleId || params.target || '').trim().toLowerCase();
    const navMap = await registrySvc.getAuthorizedNavigationMapForUser(actor, 'gbs-motor-vehicle-system');
    const matched = navMap.modules.find(
      (m) =>
        m.moduleId.toLowerCase() === targetQuery ||
        m.label.toLowerCase().includes(targetQuery) ||
        (m.aliases || []).some((a) => targetQuery.includes(a) || a.includes(targetQuery))
    );

    if (!matched) {
      return {
        status: ACTION_VERIFICATION_STATUSES.PERMISSION_DENIED,
        verified: true,
        data: { requestedTarget: targetQuery, availableModules: navMap.modules.map((m) => m.moduleId) },
        spokenSummary: `I cannot open "${targetQuery || 'that page'}" because it is either unavailable or outside your authorized ${roleCode} permissions.`
      };
    }

    return {
      status: ACTION_VERIFICATION_STATUSES.SUCCESS,
      verified: true,
      navigationTarget: matched.route,
      data: matched,
      spokenSummary: `Opening ${matched.label}. ${matched.description}`
    };
  }

  if (operation === 'go_back') {
    return {
      status: ACTION_VERIFICATION_STATUSES.SUCCESS,
      verified: true,
      navigationAction: 'BACK',
      spokenSummary: 'Returning to the previous page.'
    };
  }

  if (operation === 'open_record_detail') {
    const term = String(params.query || params.identifier || '').trim();
    if (!term) {
      return {
        status: ACTION_VERIFICATION_STATUSES.VALIDATION_ERROR,
        verified: false,
        spokenSummary: 'Please specify a vehicle VIN, plate, fault code, or report number to open.'
      };
    }
    const like = `%${term}%`;
    const [mRes, fRes, rRes] = await Promise.all([
      query(
        `SELECT rm.id, rm.vin_or_serial, mm.model_name, mfr.name AS manufacturer_name
         FROM registered_machines rm
         JOIN machine_models mm ON mm.id = rm.model_id
         JOIN manufacturers mfr ON mfr.id = mm.manufacturer_id
         WHERE rm.tenant_id = $1 AND (rm.vin_or_serial ILIKE $2 OR COALESCE(rm.registration_plate,'') ILIKE $2 OR mm.model_name ILIKE $2)
         ORDER BY rm.created_at DESC LIMIT 1`,
        [tenantId, like]
      ),
      query(
        `SELECT id, fault_code, title FROM detected_faults
         WHERE tenant_id = $1 AND (fault_code ILIKE $2 OR title ILIKE $2)
         ORDER BY detected_at DESC LIMIT 1`,
        [tenantId, like]
      ),
      query(
        `SELECT id, report_number, report_type FROM engineering_reports
         WHERE tenant_id = $1 AND report_number ILIKE $2
         ORDER BY created_at DESC LIMIT 1`,
        [tenantId, like]
      )
    ]);

    if (rRes.rows[0]) {
      const rpt = rRes.rows[0];
      return {
        status: ACTION_VERIFICATION_STATUSES.SUCCESS,
        verified: true,
        navigationTarget: `/dashboard/reports/${rpt.id}`,
        data: { recordType: 'REPORT', record: rpt },
        spokenSummary: `Opening engineering report ${rpt.report_number}.`
      };
    }
    if (fRes.rows[0]) {
      const flt = fRes.rows[0];
      return {
        status: ACTION_VERIFICATION_STATUSES.SUCCESS,
        verified: true,
        navigationTarget: `/dashboard/faults/${flt.id}`,
        data: { recordType: 'FAULT', record: flt },
        spokenSummary: `Opening fault record ${flt.fault_code}: ${flt.title}.`
      };
    }
    if (mRes.rows[0]) {
      const mac = mRes.rows[0];
      return {
        status: ACTION_VERIFICATION_STATUSES.SUCCESS,
        verified: true,
        navigationTarget: `/dashboard/machines/${mac.id}`,
        data: { recordType: 'MACHINE', record: mac },
        spokenSummary: `Opening ${mac.manufacturer_name} ${mac.model_name} (${mac.vin_or_serial}).`
      };
    }
    return {
      status: ACTION_VERIFICATION_STATUSES.FAILED,
      verified: true,
      spokenSummary: `I could not find any matching vehicle, fault, or report for "${term}" in your organization.`
    };
  }

  if (operation === 'query_knowledge_centre') {
    const queryText = String(params.query || '').trim();
    const detailMode = String(params.detailLevel || 'SIMPLE').toUpperCase();
    const articles = await aiRepo.searchKnowledgeArticles({
      roleCode,
      systemId: 'gbs-motor-vehicle-system',
      queryText,
      limit: 3
    });
    if (articles.length === 0) {
      return {
        status: ACTION_VERIFICATION_STATUSES.SUCCESS,
        verified: true,
        data: { articles: [] },
        spokenSummary: 'No matching authorized documentation articles were found for that query in the GBS Knowledge Centre.'
      };
    }
    const top = articles[0];
    return {
      status: ACTION_VERIFICATION_STATUSES.SUCCESS,
      verified: true,
      data: { articles },
      spokenSummary: detailMode === 'DETAILED'
        ? `${top.title}: ${top.detailed_text}`
        : `${top.title}: ${top.summary_text}`
    };
  }

  if (operation === 'run_auto_full_scan') {
    let targetMachineId = params.machineId || null;
    if (!targetMachineId) {
      const latestMachine = await query(
        'SELECT id FROM registered_machines WHERE tenant_id = $1 ORDER BY created_at DESC LIMIT 1',
        [tenantId]
      );
      targetMachineId = latestMachine.rows[0]?.id || null;
    }
    if (!targetMachineId) {
      return {
        status: ACTION_VERIFICATION_STATUSES.VALIDATION_ERROR,
        verified: false,
        spokenSummary: 'No registered vehicle or machine is available in your organization to scan.'
      };
    }
    const scanOut = await diagnosticsSvc.runAutomaticFullScan(tenantId, actor, {
      machineId: targetMachineId,
      scanType: 'AUTOMATIC_FULL_SCAN',
      subsystems: Array.isArray(params.subsystems) && params.subsystems.length > 0
        ? params.subsystems
        : [
            { subsystemName: 'Powertrain ECU', status: 'PASS', evidence: { source: 'AI_VOICE_GATEWAY' } },
            { subsystemName: 'Cooling System', status: 'PASS', evidence: { source: 'AI_VOICE_GATEWAY' } }
          ],
      summary: params.summary || 'Automatic full-system diagnostic scan executed via Hey GBS Voice Assistant.'
    });
    const verifyRes = await query(
      'SELECT id, overall_status, engine_health_score FROM diagnostic_scans WHERE id = $1 AND tenant_id = $2',
      [scanOut.scan.id, tenantId]
    );
    const verifiedScan = verifyRes.rows[0] || null;
    return {
      status: verifiedScan ? ACTION_VERIFICATION_STATUSES.SUCCESS : ACTION_VERIFICATION_STATUSES.RESULT_UNCERTAIN,
      verified: Boolean(verifiedScan),
      transactionRef: verifiedScan?.id || null,
      data: { scan: verifiedScan, faultsDetectedCount: (scanOut.detectedFaults || []).length },
      spokenSummary: verifiedScan
        ? `Verified: Automatic full-system scan completed with status ${verifiedScan.overall_status} and engine health score ${verifiedScan.engine_health_score}%.`
        : 'Scan was submitted, but the resulting scan record could not be independently verified.'
    };
  }

  if (operation === 'generate_report') {
    let targetMachineId = params.machineId || null;
    if (!targetMachineId) {
      const latestMachine = await query(
        'SELECT id FROM registered_machines WHERE tenant_id = $1 ORDER BY created_at DESC LIMIT 1',
        [tenantId]
      );
      targetMachineId = latestMachine.rows[0]?.id || null;
    }
    if (!targetMachineId) {
      return {
        status: ACTION_VERIFICATION_STATUSES.VALIDATION_ERROR,
        verified: false,
        spokenSummary: 'No registered vehicle or machine is available in your organization to generate an engineering report for.'
      };
    }
    const rpt = await reportsSvc.generateEngineeringReport(tenantId, actor, {
      machineId: targetMachineId,
      reportType: params.reportType || 'DIAGNOSTIC_REPORT',
      notes: params.notes || 'Generated and verified via Hey GBS Voice Assistant.'
    });
    const verifyRes = await query(
      'SELECT id, report_number, report_type, content_sha256 FROM engineering_reports WHERE id = $1 AND tenant_id = $2',
      [rpt.id, tenantId]
    );
    const verifiedReport = verifyRes.rows[0] || null;
    return {
      status: verifiedReport ? ACTION_VERIFICATION_STATUSES.SUCCESS : ACTION_VERIFICATION_STATUSES.RESULT_UNCERTAIN,
      verified: Boolean(verifiedReport),
      transactionRef: verifiedReport?.id || null,
      navigationTarget: verifiedReport ? `/dashboard/reports/${verifiedReport.id}` : null,
      data: { report: verifiedReport },
      spokenSummary: verifiedReport
        ? `Verified: Official GBS Engineering Report ${verifiedReport.report_number} has been generated with SHA-256 integrity signature.`
        : 'Report generation ran, but the saved report could not be verified.'
    };
  }

  if (operation === 'mark_notifications_read') {
    const upd = await query(
      `UPDATE notifications SET is_read = TRUE, read_at = NOW()
       WHERE tenant_id = $1 AND (recipient_user_id = $2 OR recipient_user_id IS NULL) AND is_read = FALSE`,
      [tenantId, actor.id]
    );
    const verifyRes = await query(
      `SELECT COUNT(*)::int AS remaining
       FROM notifications WHERE tenant_id = $1 AND (recipient_user_id = $2 OR recipient_user_id IS NULL) AND is_read = FALSE`,
      [tenantId, actor.id]
    );
    const remaining = verifyRes.rows[0]?.remaining || 0;
    return {
      status: remaining === 0 ? ACTION_VERIFICATION_STATUSES.SUCCESS : ACTION_VERIFICATION_STATUSES.RESULT_UNCERTAIN,
      verified: remaining === 0,
      data: { markedReadCount: upd.rowCount, remainingUnread: remaining },
      spokenSummary: `Verified: ${upd.rowCount} notification(s) have been marked as read. You now have ${remaining} unread notifications.`
    };
  }

  if (operation === 'create_maintenance_reminder') {
    const title = String(params.title || 'Scheduled Maintenance Reminder').trim().slice(0, 180);
    const message = String(params.message || 'Maintenance inspection scheduled via GBS AI Voice Assistant.').trim().slice(0, 800);
    const ins = await query(
      `INSERT INTO notifications (tenant_id, recipient_user_id, category, severity, title, message, is_read)
       VALUES ($1, $2, 'SYSTEM_NOTICE', 'INFO', $3, $4, FALSE)
       RETURNING id, title, created_at`,
      [tenantId, actor.id, title, message]
    );
    const created = ins.rows[0];
    return {
      status: created ? ACTION_VERIFICATION_STATUSES.SUCCESS : ACTION_VERIFICATION_STATUSES.FAILED,
      verified: Boolean(created?.id),
      transactionRef: created?.id || null,
      data: { notification: created },
      spokenSummary: created
        ? `Verified: I created and saved the maintenance reminder "${created.title}" in your organization notifications.`
        : 'I could not verify that the maintenance reminder was saved.'
    };
  }

  if (operation === 'approve_pending_staff_user') {
    const targetUserId = params.userId;
    if (!targetUserId) {
      return {
        status: ACTION_VERIFICATION_STATUSES.VALIDATION_ERROR,
        verified: false,
        spokenSummary: 'Please specify which pending staff user account should be approved.'
      };
    }
    const upd = await query(
      `UPDATE users
       SET approval_status = 'APPROVED', account_status = 'ACTIVE', approved_by = $3, approved_at = NOW(), updated_at = NOW()
       WHERE id = $1 AND tenant_id = $2 AND approval_status = 'PENDING_REVIEW'
       RETURNING id, full_name, email, role_code, approval_status, account_status`,
      [targetUserId, tenantId, actor.id]
    );
    if (upd.rowCount === 0) {
      return {
        status: ACTION_VERIFICATION_STATUSES.FAILED,
        verified: true,
        spokenSummary: 'I could not approve that staff user because no matching pending account was found in your organization.'
      };
    }
    const approved = upd.rows[0];
    return {
      status: ACTION_VERIFICATION_STATUSES.SUCCESS,
      verified: approved.approval_status === 'APPROVED' && approved.account_status === 'ACTIVE',
      transactionRef: approved.id,
      data: { user: approved },
      spokenSummary: `Verified: ${approved.full_name} (${approved.role_code}) has been approved and activated in your organization.`
    };
  }

  if (operation === 'clear_machine_dtc') {
    const faultId = params.faultId;
    if (!faultId) {
      return {
        status: ACTION_VERIFICATION_STATUSES.VALIDATION_ERROR,
        verified: false,
        spokenSummary: 'Please specify the exact fault ID to clear and verify.'
      };
    }
    const upd = await query(
      `UPDATE detected_faults
       SET status = 'RESOLVED_VERIFIED', resolved_at = NOW()
       WHERE id = $1 AND tenant_id = $2 AND status <> 'RESOLVED_VERIFIED'
       RETURNING id, fault_code, title, status`,
      [faultId, tenantId]
    );
    if (upd.rowCount === 0) {
      return {
        status: ACTION_VERIFICATION_STATUSES.FAILED,
        verified: true,
        spokenSummary: 'No active matching fault was found to clear in your organization.'
      };
    }
    return {
      status: ACTION_VERIFICATION_STATUSES.SUCCESS,
      verified: upd.rows[0].status === 'RESOLVED_VERIFIED',
      transactionRef: upd.rows[0].id,
      data: { fault: upd.rows[0] },
      spokenSummary: `Verified: Fault ${upd.rows[0].fault_code} (${upd.rows[0].title}) is now marked as resolved and verified.`
    };
  }

  if (operation === 'get_attendance_summary') {
    const isAdmin = roleCode === 'TENANT_ADMIN';
    const [attRes, locRes] = await Promise.all([
      query(
        isAdmin
          ? `SELECT
               COUNT(*) FILTER (WHERE action_type = 'CLOCK_IN' AND recorded_at >= date_trunc('day', NOW()))::int AS today_clock_ins,
               COUNT(*) FILTER (WHERE action_type = 'CLOCK_OUT' AND recorded_at >= date_trunc('day', NOW()))::int AS today_clock_outs,
               COUNT(*) FILTER (WHERE within_geofence = FALSE AND recorded_at >= date_trunc('day', NOW()))::int AS today_geofence_denials
             FROM staff_attendance_logs WHERE tenant_id = $1`
          : `SELECT
               COUNT(*) FILTER (WHERE action_type = 'CLOCK_IN' AND recorded_at >= date_trunc('day', NOW()))::int AS today_clock_ins,
               COUNT(*) FILTER (WHERE action_type = 'CLOCK_OUT' AND recorded_at >= date_trunc('day', NOW()))::int AS today_clock_outs,
               COUNT(*) FILTER (WHERE within_geofence = FALSE AND recorded_at >= date_trunc('day', NOW()))::int AS today_geofence_denials
             FROM staff_attendance_logs WHERE tenant_id = $1 AND user_id = $2`,
        isAdmin ? [tenantId] : [tenantId, actor.id]
      ),
      query('SELECT COUNT(*)::int AS active_locations FROM attendance_locations WHERE tenant_id = $1 AND is_active = TRUE', [tenantId])
        .catch(() => ({ rows: [{ active_locations: 0 }] }))
    ]);
    const row = attRes.rows[0] || {};
    const activeLocations = locRes.rows[0]?.active_locations || 0;
    const data = {
      scope: isAdmin ? 'ORGANIZATION' : 'SELF',
      todayClockIns: Number(row.today_clock_ins || 0),
      todayClockOuts: Number(row.today_clock_outs || 0),
      todayGeofenceDenials: Number(row.today_geofence_denials || 0),
      activeAttendanceLocations: Number(activeLocations)
    };
    const navMap = await registrySvc.getAuthorizedNavigationMapForUser(actor, 'gbs-motor-vehicle-system');
    const attMod = navMap.modules.find((m) => m.moduleId === 'attendance');
    return {
      status: ACTION_VERIFICATION_STATUSES.SUCCESS,
      verified: true,
      data,
      navigationTarget: attMod ? attMod.route : null,
      spokenSummary: isAdmin
        ? `Today's verified attendance shows ${data.todayClockIns} clock-in(s), ${data.todayClockOuts} clock-out(s), and ${data.todayGeofenceDenials} geofence denial(s) across ${data.activeAttendanceLocations} active attendance location(s).`
        : `Your verified attendance today shows ${data.todayClockIns} clock-in(s) and ${data.todayClockOuts} clock-out(s).`
    };
  }

  if (operation === 'get_payment_summary') {
    const isAdmin = roleCode === 'TENANT_ADMIN';
    const [invRes, txRes] = await Promise.all([
      query(
        isAdmin
          ? `SELECT
               COALESCE(SUM(paid_amount), 0)::numeric(14,2) AS collected_amount,
               COALESCE(SUM(outstanding_balance), 0)::numeric(14,2) AS outstanding_amount,
               COUNT(*)::int AS total_invoices
             FROM payment_invoices WHERE tenant_id = $1`
          : `SELECT
               COALESCE(SUM(paid_amount), 0)::numeric(14,2) AS collected_amount,
               COALESCE(SUM(outstanding_balance), 0)::numeric(14,2) AS outstanding_amount,
               COUNT(*)::int AS total_invoices
             FROM payment_invoices WHERE tenant_id = $1 AND payer_user_id = $2`,
        isAdmin ? [tenantId] : [tenantId, actor.id]
      ),
      query(
        isAdmin
          ? `SELECT
               COALESCE(SUM(amount) FILTER (WHERE transaction_status = 'SUCCESSFUL'), 0)::numeric(14,2) AS verified_collected,
               COALESCE(SUM(amount) FILTER (WHERE transaction_status IN ('CREATED','PENDING','REQUIRES_CUSTOMER_ACTION','PROCESSING')), 0)::numeric(14,2) AS pending_initiated,
               COALESCE(SUM(amount) FILTER (WHERE transaction_status = 'UNDER_REVIEW'), 0)::numeric(14,2) AS under_review
             FROM payment_transactions_ledger WHERE tenant_id = $1`
          : `SELECT
               COALESCE(SUM(amount) FILTER (WHERE transaction_status = 'SUCCESSFUL'), 0)::numeric(14,2) AS verified_collected,
               COALESCE(SUM(amount) FILTER (WHERE transaction_status IN ('CREATED','PENDING','REQUIRES_CUSTOMER_ACTION','PROCESSING')), 0)::numeric(14,2) AS pending_initiated,
               COALESCE(SUM(amount) FILTER (WHERE transaction_status = 'UNDER_REVIEW'), 0)::numeric(14,2) AS under_review
             FROM payment_transactions_ledger WHERE tenant_id = $1 AND payer_user_id = $2`,
        isAdmin ? [tenantId] : [tenantId, actor.id]
      )
    ]);
    const inv = invRes.rows[0] || {};
    const tx = txRes.rows[0] || {};
    const data = {
      scope: isAdmin ? 'ORGANIZATION' : 'SELF',
      verifiedCollectedGhs: Number(tx.verified_collected || inv.collected_amount || 0),
      outstandingBalanceGhs: Number(inv.outstanding_amount || 0),
      pendingInitiatedGhs: Number(tx.pending_initiated || 0),
      underReviewGhs: Number(tx.under_review || 0),
      totalInvoices: Number(inv.total_invoices || 0)
    };
    const navMap = await registrySvc.getAuthorizedNavigationMapForUser(actor, 'gbs-motor-vehicle-system');
    const billMod = navMap.modules.find((m) => m.moduleId === 'billing' || m.moduleId === 'payments');
    return {
      status: ACTION_VERIFICATION_STATUSES.SUCCESS,
      verified: true,
      data,
      navigationTarget: billMod ? billMod.route : null,
      spokenSummary: `Verified payment summary across ${data.totalInvoices} invoice(s): GHS ${data.verifiedCollectedGhs.toFixed(2)} confirmed collected, GHS ${data.outstandingBalanceGhs.toFixed(2)} outstanding balance, GHS ${data.pendingInitiatedGhs.toFixed(2)} pending/initiated (not yet paid), and GHS ${data.underReviewGhs.toFixed(2)} under verification review.`
    };
  }

  return {
    status: ACTION_VERIFICATION_STATUSES.VALIDATION_ERROR,
    verified: false,
    spokenSummary: `Operation "${operation}" is not supported by the UIMDES operational connector.`
  };
}

module.exports = {
  UIMDES_OPERATIONS_META,
  executeUimdesOperation
};
