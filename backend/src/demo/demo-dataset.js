'use strict';

/**
 * Seeds a rich, realistic, full-fidelity learning dataset inside an isolated Demo Sandbox tenant
 * so users and organizations can learn every role workflow (Admin, Engineer, Mechanic, OEM Tech,
 * Operator, Vehicle Owner) with live interactive records identical to Live Production.
 */
async function seedFullDemoLearningDataset(client, {
  tenant,
  deptId,
  tokenHex,
  demoPasswordHash,
  userByRole,
  priusMachine,
  priusPumpId,
  priusFaultId,
  priusCaseId,
  catMachine
}) {
  // 1. Root Cause Investigation + Step-by-Step Repair Workflow for Toyota Prius Cooling Fault (Engineer & Mechanic learning)
  if (priusMachine && priusFaultId && priusCaseId) {
    await client.query(
      `INSERT INTO root_cause_investigations
        (tenant_id, fault_id, origin_category, confirmed_component_id, physical_test_confirmed,
         replacement_approved, conclusion, next_required_checks, investigated_by, record_source, app_environment)
       VALUES ($1,$2,'COMPONENT_FAILURE',$3,TRUE,TRUE,
               'PWM feedback deviation (>18%) and thermal delta verified across Coolant Pump B; radiator fan and thermostat passed physical check.',
               $4,$5,'DEMO_SANDBOX','DEMO')`,
      [
        tenant.id,
        priusFaultId,
        priusPumpId || null,
        JSON.stringify(['Confirm 12V supply at pump harness pin 1', 'Bleed hybrid inverter & engine coolant loop after replacement']),
        userByRole.ENGINEER.id
      ]
    );

    const wfRes = await client.query(
      `INSERT INTO repair_workflows
        (tenant_id, case_id, machine_id, repair_method, unnecessary_dismantling_prevented,
         simpler_procedure_explanation, alternative_solutions, manufacturer_manual_ref, overall_status, record_source, app_environment)
       VALUES ($1,$2,$3,'DIRECT_FIX_NO_DISASSEMBLY',TRUE,
               'Electric Coolant Pump B is accessible from the lower engine splash shield without removing the radiator or intake manifold.',
               $4,'TOYOTA-XW60-RM-COOL-014','IN_PROGRESS','DEMO_SANDBOX','DEMO')
       RETURNING id`,
      [
        tenant.id,
        priusCaseId,
        priusMachine.id,
        JSON.stringify(['Flush cooling passage and re-test PWM duty cycle if impeller debris is found'])
      ]
    );

    const wfId = wfRes.rows[0].id;
    const steps = [
      [1, 'SAFETY_PREPARATION', 'Thermal & HV Isolation Preparation', 'Switch off hybrid ignition and allow coolant temperature to drop below 40C before opening reservoir.', 'Verify IG-OFF, remove Smart Key >3m away, confirm ECT < 40C via OBD-II PID 0x05.', ['Infrared Thermometer', 'Insulated Gloves'], [], 0, 'COMPLETED'],
      [2, 'INSPECT_COMPONENT', 'Inspect Coolant Pump B Harness & Fuse', 'Check connector lock and 12V feed at electric water pump before unbolting.', 'Back-probe pin 1 (12.6V) and pin 3 (PWM signal 100Hz) with oscilloscope.', ['Digital Multimeter', 'Back-Probe Kit'], [], 2, 'COMPLETED'],
      [3, 'REMOVE_REPLACE_REPAIR', 'Replace Electric Water Pump Assembly', 'Drain coolant into catch pan, disconnect hose clamps, unbolt 3 mounting bolts, install OEM pump with new gasket.', 'Torque 3x M6 flange bolts to 10 N·m in star pattern; verify O-ring seating.', ['10mm Socket', 'Torque Wrench', 'Hose Clamp Pliers'], [{ fastener: 'M6 Flange Bolt x3', torqueNm: 10 }], 2, 'PENDING'],
      [4, 'VERIFICATION_PREP', 'Vacuum Fill, Bleed & Post-Repair Verification Scan', 'Refill approved SLLC coolant, run maintenance bleed mode, and run GBS Repair Verification Scan.', 'Run active coolant pump bleed via UDS routine, confirm zero P261B pending codes and ECT <= 92C.', ['Vacuum Coolant Filler', 'GBS OBD-II Bridge'], [], 2, 'PENDING']
    ];

    for (const st of steps) {
      await client.query(
        `INSERT INTO repair_workflow_steps
          (workflow_id, step_number, stage_category, title, simple_instruction, technical_instruction,
           tools_required, fasteners_and_torque, highlighted_component_id, min_competence_tier, step_status, confirmed_by_user_id, confirmed_at)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13)`,
        [
          wfId, st[0], st[1], st[2], st[3], st[4],
          JSON.stringify(st[5]), JSON.stringify(st[6]), priusPumpId || null, st[7], st[8],
          st[8] === 'COMPLETED' ? userByRole.MECHANIC.id : null,
          st[8] === 'COMPLETED' ? new Date().toISOString() : null
        ]
      );
    }

    await client.query(
      `INSERT INTO maintenance_schedules
        (tenant_id, machine_id, title, maintenance_type, priority, assigned_to_user_id, due_date, status, notes, record_source, app_environment)
       VALUES ($1,$2,'Post-Pump Replacement Hybrid Coolant Pressure Check','CORRECTIVE','HIGH',$3,NOW() + INTERVAL '3 days','SCHEDULED',
               'Verify cooling loop pressure holds 108 kPa for 5 minutes with zero weeping.','DEMO_SANDBOX','DEMO')`,
      [tenant.id, priusMachine.id, userByRole.MECHANIC.id]
    );
  }

  // 2. Heavy-Duty CAT 336 Excavator Hydraulic Diagnostics & 15-Point Checklist (Heavy-Duty & Operator learning)
  if (catMachine) {
    await client.query(
      `INSERT INTO hydraulic_diagnostics
        (tenant_id, machine_id, main_pump_pressure_bar, pilot_pressure_bar, oil_temp_c, flow_rate_lpm,
         filter_differential_bar, cylinder_leak_detected, valve_drift_detected, severity, assessment)
       VALUES ($1,$2,342.5,41.0,68.4,276.0,1.1,FALSE,FALSE,'LOW',
               'Main hydraulic pump pressure (342.5 bar) and pilot pressure (41.0 bar) within CAT 336 factory operating tolerances.')`,
      [tenant.id, catMachine.id]
    );

    await client.query(
      `INSERT INTO excavator_checklists
        (tenant_id, machine_id, inspector_user_id, items_15_point, isolated_source, summary)
       VALUES ($1,$2,$3,$4,'NORMAL',
               'All 15 CAT 336 Next Gen heavy-duty inspection points passed baseline telemetry verification.')`,
      [
        tenant.id,
        catMachine.id,
        userByRole.ENGINEER.id,
        JSON.stringify({
          engineEcm: 'NORMAL',
          mainHydraulicPump: 'NORMAL',
          hydraulicCylinders: 'NORMAL',
          boomAndArm: 'NORMAL',
          bucketOperation: 'NORMAL',
          swingMotorAndBearing: 'NORMAL',
          travelMotors: 'NORMAL',
          trackChainsAndRollers: 'NORMAL',
          coolingSystem: 'NORMAL',
          fuelInjection: 'NORMAL',
          electricalControl: 'NORMAL',
          joystickControls: 'NORMAL',
          pressureTempSensors: 'NORMAL',
          hydraulicFiltersAndOil: 'NORMAL',
          safetyAndWarnings: 'NORMAL'
        })
      ]
    );

    await client.query(
      `INSERT INTO maintenance_schedules
        (tenant_id, machine_id, title, maintenance_type, priority, assigned_to_user_id, due_date, status, notes, record_source, app_environment)
       VALUES ($1,$2,'1500-Hour Hydraulic Return Filter & Oil Sample Analysis','PREVENTIVE','MEDIUM',$3,NOW() + INTERVAL '10 days','SCHEDULED',
               'Scheduled preventive service before 1500 operating hours on CAT 336 Next Gen.','DEMO_SANDBOX','DEMO')`,
      [tenant.id, catMachine.id, userByRole.MANUFACTURER_TECH.id]
    );
  }

  // 3. Pending Staff Signup inside Demo Tenant so Demo Tenant Admin can practice verifying & approving staff
  await client.query(
    `INSERT INTO users
      (tenant_id, department_id, role_code, full_name, email, password_hash, certification_ref,
       email_verified, approval_status, account_status, profile_metadata, record_source, app_environment)
     VALUES ($1,$2,'MECHANIC','Demo Trainee Mechanic (Pending Approval)',$3,$4,'ASE-DEMO-901',
             TRUE,'PENDING_REVIEW','INACTIVE',$5,'DEMO_SANDBOX','DEMO')`,
    [
      tenant.id,
      deptId,
      `trainee-mechanic@demo-${tokenHex.toLowerCase()}.sandbox.internal`,
      demoPasswordHash,
      JSON.stringify({ isDemoSandboxUser: true, learningExample: 'Approve or reject this trainee inside Tenant Admin dashboard' })
    ]
  );

  // 4. Role-Tailored Learning Notifications across all dashboards
  const notifs = [
    [userByRole.TENANT_ADMIN.id, 'USER_REGISTRATION', 'INFO', '1 Staff Registration Awaiting Your Approval', 'Demo Trainee Mechanic signed up under your organization. Open Role Counts or Pending Approvals to verify and approve.'],
    [userByRole.ENGINEER.id, 'CRITICAL_FAULT', 'CRITICAL', 'Toyota Prius XW60: Confirmed P261B Cooling Pump Fault', 'Full diagnostic scan & 3D Digital Twin localized Coolant Pump B. Review root-cause analysis and repair workflow.'],
    [userByRole.MECHANIC.id, 'REPAIR_VERIFICATION', 'HIGH', 'Assigned Guided Repair: Prius Coolant Pump B', 'Non-disassembly repair workflow is active (2/4 steps completed). Follow step 3 torque spec (10 N·m) and run verification scan.'],
    [userByRole.OPERATOR.id, 'CRITICAL_FAULT', 'CRITICAL', 'Active Operating Advisory: Prius Hybrid Overheating Risk', 'Do not drive DEMO-EV-01 while P261B is active. CAT 336 Excavator is cleared for normal field operation.'],
    [userByRole.VEHICLE_OWNER.id, 'SYSTEM_NOTICE', 'HIGH', 'Your Toyota Prius Requires Cooling Pump Service', 'Plain-language summary: electric water pump needs replacement. Mechanic is assigned and parts compatibility is verified.']
  ];

  for (const [uid, cat, sev, title, msg] of notifs) {
    await client.query(
      `INSERT INTO notifications (tenant_id, recipient_user_id, category, severity, title, message, record_source, app_environment)
       VALUES ($1,$2,$3,$4,$5,$6,'DEMO_SANDBOX','DEMO')`,
      [tenant.id, uid, cat, sev, title, msg]
    );
  }
}

module.exports = {
  seedFullDemoLearningDataset
};
