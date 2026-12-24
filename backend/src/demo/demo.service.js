'use strict';

const crypto = require('crypto');
const { v4: uuidv4 } = require('uuid');
const { getPool, getPrimaryPool, query } = require('../config/database');
const { hashPassword } = require('../security/password.service');
const { signAccessToken, generateRefreshToken } = require('../security/token.service');
const { ROLES } = require('../config/constants');
const { isSeparateDemoDatabaseConfigured } = require('../config/demo-database');
const { stampDatabaseEnvironment } = require('../config/environment');
const { migrateUp, seedReferenceCatalogs } = require('../../../scripts/run-migrations');
const { markTenantRowsProvenance } = require('../monitoring/data-audit.service');
const { seedFullDemoLearningDataset } = require('./demo-dataset');

let demoDbBootstrapped = false;

async function ensureDemoDatabaseReady() {
  if (!isSeparateDemoDatabaseConfigured() || demoDbBootstrapped) {
    return;
  }
  await migrateUp({ silent: true });
  try {
    await stampDatabaseEnvironment(undefined, { forceEnvironment: 'DEMO' });
  } catch (err) {
    if (err.code !== '42P01') throw err;
  }
  await seedReferenceCatalogs({ silent: true });
  demoDbBootstrapped = true;
}

function httpError(statusCode, code, message) {
  const err = new Error(message);
  err.statusCode = statusCode;
  err.code = code;
  return err;
}

const DEMO_ROLES = [
  ROLES.TENANT_ADMIN,
  ROLES.ENGINEER,
  ROLES.MECHANIC,
  ROLES.MANUFACTURER_TECH,
  ROLES.OPERATOR,
  ROLES.VEHICLE_OWNER
];

/**
 * Isolated Full-Fidelity Demo Sandbox Provisioning (M43 / REQ-038):
 * Creates an isolated tenant strictly tagged is_demo_sandbox = TRUE with realistic vehicles/equipment,
 * fault diagnostics, sensor readings, and role-switcher tokens across all 6 selectable roles.
 * ZERO DEVELOPER access is ever granted and ZERO production tenant counts are affected.
 */
async function createIsolatedDemoSession() {
  await ensureDemoDatabaseReady();
  const pool = getPool();
  const client = await pool.connect();

  try {
    await client.query('BEGIN');

    const tokenHex = crypto.randomBytes(4).toString('hex').toUpperCase();
    const year = new Date().getUTCFullYear();
    const tenantUid = `DEMO-${year}-${tokenHex}`;
    const tenantCode = `GBS-DEMO-${tokenHex}`;
    const institutionUid = `INS-DEMO-${tokenHex}`;
    const subscriptionUid = `SUB-DEMO-${tokenHex}`;
    const expiresAt = new Date(Date.now() + 2 * 60 * 60 * 1000).toISOString();

    const planRes = await client.query(
      `SELECT * FROM subscription_plans WHERE is_active = TRUE ORDER BY monthly_price_usd DESC LIMIT 1`
    );
    if (planRes.rows.length === 0) {
      throw httpError(500, 'MISSING_REFERENCE_PLANS', 'Reference subscription plans not seeded.');
    }
    const plan = planRes.rows[0];

    const tenantRes = await client.query(
      `INSERT INTO tenants
        (tenant_uid, tenant_code, institution_uid, subscription_uid, name, status,
         is_demo_sandbox, email_verified, phone_verified, approved_at, provisioned_at, settings)
       VALUES ($1,$2,$3,$4,$5,'ACTIVE_TRIAL',TRUE,TRUE,TRUE,NOW(),NOW(),$6)
       RETURNING *`,
      [
        tenantUid,
        tenantCode,
        institutionUid,
        subscriptionUid,
        `GBS Isolated Demo Workshop (${tokenHex})`,
        JSON.stringify({ demoSandbox: true, expiresAt, isolatedFromProduction: true })
      ]
    );
    const tenant = tenantRes.rows[0];

    await client.query(
      `INSERT INTO institutions
        (tenant_id, institution_name, institution_type, country, region, city, physical_address,
         official_email, official_phone, registration_number, business_license_number, tax_id_number,
         rep_full_name, rep_position, rep_email, rep_phone, terms_accepted, privacy_accepted, data_processing_consent)
       VALUES ($1,$2,'DEMO_TRAINING_SANDBOX','United Kingdom','Greater London','London','Demo Sandbox Virtual Facility',
               $3,'+44-20-7946-0101',$4,$5,$6,'Demo Coordinator','Sandbox Host',$3,'+44-20-7946-0101',TRUE,TRUE,TRUE)`,
      [
        tenant.id,
        tenant.name,
        `demo-${tokenHex.toLowerCase()}@sandbox.gbs.internal`,
        `REG-DEMO-${tokenHex}`,
        `LIC-DEMO-${tokenHex}`,
        `TAX-DEMO-${tokenHex}`
      ]
    );

    await client.query(
      `INSERT INTO subscriptions (tenant_id, subscription_uid, plan_id, status, billing_cycle, trial_start_at, trial_end_at)
       VALUES ($1,$2,$3,'ACTIVE_TRIAL','MONTHLY',NOW(),$4)`,
      [tenant.id, subscriptionUid, plan.id, expiresAt]
    );

    const deptRes = await client.query(
      `INSERT INTO departments (tenant_id, name, code, description)
       VALUES ($1,'Demo Diagnostic Operations','DEMO-OPS','Isolated sandbox diagnostic bay')
       RETURNING id`,
      [tenant.id]
    );
    const deptId = deptRes.rows[0].id;

    const demoPasswordHash = await hashPassword(`${crypto.randomBytes(12).toString('hex')}!Demo9`);
    const roleAccounts = [];
    const userByRole = {};

    for (const roleCode of DEMO_ROLES) {
      const email = `${roleCode.toLowerCase()}@demo-${tokenHex.toLowerCase()}.sandbox.internal`;
      const fullName = `Demo ${roleCode.replace('_', ' ')}`;
      const uRes = await client.query(
        `INSERT INTO users
          (tenant_id, department_id, role_code, full_name, email, password_hash,
           email_verified, approval_status, account_status, approved_at, profile_metadata)
         VALUES ($1,$2,$3,$4,$5,$6,TRUE,'APPROVED','ACTIVE',NOW(),$7)
         RETURNING *`,
        [tenant.id, deptId, roleCode, fullName, email, demoPasswordHash, JSON.stringify({ isDemoSandboxUser: true })]
      );
      const user = uRes.rows[0];
      userByRole[roleCode] = user;

      const sessionId = uuidv4();
      const { rawToken, tokenHash } = generateRefreshToken();

      await client.query(
        `INSERT INTO user_sessions (id, user_id, tenant_id, refresh_token_hash, device_fingerprint, expires_at)
         VALUES ($1,$2,$3,$4,'DEMO_SANDBOX',$5)`,
        [sessionId, user.id, tenant.id, tokenHash, expiresAt]
      );

      const accessToken = signAccessToken({
        userId: user.id,
        tenantId: tenant.id,
        roleCode,
        isDemoSandbox: true,
        competenceTier: roleCode === 'TENANT_ADMIN' || roleCode === 'MANUFACTURER_TECH' ? 4
          : (roleCode === 'ENGINEER' ? 3 : (roleCode === 'MECHANIC' ? 2 : (roleCode === 'OPERATOR' ? 1 : 0)))
      });

      roleAccounts.push({
        roleCode,
        userId: user.id,
        fullName: user.full_name,
        email: user.email,
        accessToken,
        refreshToken: rawToken
      });
    }

    // Seed realistic Demo Vehicles/Equipment linked to reference generations
    const priusGen = await client.query(`SELECT id, model_id FROM machine_generations WHERE generation_code = 'GEN-2023-XW60' LIMIT 1`);
    const catGen = await client.query(`SELECT id, model_id FROM machine_generations WHERE generation_code = 'GEN-CAT336-NEXTGEN' LIMIT 1`);

    const demoMachines = [];
    let priusMachine = null;
    let priusPumpId = null;
    let priusFaultId = null;
    let priusCaseId = null;
    let catMachine = null;

    if (priusGen.rows.length > 0) {
      const pg = priusGen.rows[0];
      const mRes = await client.query(
        `INSERT INTO registered_machines
          (tenant_id, model_id, generation_id, vin_or_serial, registration_plate, production_year,
           odometer_km, health_score, diagnostic_status, owner_user_id, assigned_operator_id, metadata)
         VALUES ($1,$2,$3,$4,'DEMO-EV-01',2023,48200,72.5,'FAULT_ACTIVE',$5,$6,$7)
         RETURNING *`,
        [
          tenant.id, pg.model_id, pg.id,
          `JTDKN3DU-DEMO-${tokenHex}`,
          userByRole.VEHICLE_OWNER.id,
          userByRole.OPERATOR.id,
          JSON.stringify({ isDemoAsset: true })
        ]
      );
      const pm = mRes.rows[0];
      priusMachine = pm;
      demoMachines.push(pm);

      const pumpComp = await client.query(`SELECT id FROM components WHERE generation_id = $1 AND component_code = 'CMP-WATER-PUMP' LIMIT 1`, [pg.id]);
      const pumpId = pumpComp.rows[0] ? pumpComp.rows[0].id : null;
      priusPumpId = pumpId;

      await client.query(
        `INSERT INTO digital_twins (tenant_id, machine_id, generation_id, component_states, active_fault_component_ids)
         VALUES ($1,$2,$3,$4,$5)`,
        [
          tenant.id, pm.id, pg.id,
          JSON.stringify(pumpId ? { [pumpId]: { condition: 'FAULT_ACTIVE', tempC: 109.2 } } : {}),
          JSON.stringify(pumpId ? [pumpId] : [])
        ]
      );

      const sRes = await client.query(
        `INSERT INTO diagnostic_scans
          (tenant_id, machine_id, initiated_by_user_id, scan_type, all_supported_tests_completed, overall_status, engine_health_score, summary, completed_at)
         VALUES ($1,$2,$3,'AUTOMATIC_FULL_SCAN',TRUE,'FULLY_DIAGNOSED_FAULTS_FOUND',72.5,'Demo full scan detected cooling pump fault P261B.',NOW())
         RETURNING id`,
        [tenant.id, pm.id, userByRole.ENGINEER.id]
      );

      const fRes = await client.query(
        `INSERT INTO detected_faults
          (tenant_id, machine_id, scan_id, component_id, fault_code, subsystem, title,
           simple_explanation, technical_explanation, confirmation_status, severity, status)
         VALUES ($1,$2,$3,$4,'P261B','Cooling System','Coolant Pump B Control Circuit Performance',
                 'The electric water pump cooling the hybrid engine is responding slower than expected.',
                 'ECM detected coolant pump B speed deviation > 18% relative to PWM command at 109.2C coolant temp.',
                 'CONFIRMED_HARDWARE_FAULT','CRITICAL','OPEN')
         RETURNING id`,
        [tenant.id, pm.id, sRes.rows[0].id, pumpId]
      );
      priusFaultId = fRes.rows[0].id;

      const caseRes = await client.query(
        `INSERT INTO fault_response_cases
          (tenant_id, machine_id, fault_id, assigned_technician_id, severity, attendance_stage,
           can_continue_safely, immediate_safety_instruction, consequence_if_ignored, prohibited_actions, recommended_solution_type, case_status)
         VALUES ($1,$2,$3,$4,'CRITICAL',3,FALSE,
                 'Pull over safely and shut down hybrid system. Never open hot coolant cap.',
                 'Engine overheating and cylinder head warp risk.',
                 '["Do not open pressurized coolant reservoir above 40C"]'::jsonb,
                 'REPLACE_COMPONENT','OPEN')
         RETURNING id`,
        [tenant.id, pm.id, fRes.rows[0].id, userByRole.MECHANIC.id]
      );
      priusCaseId = caseRes.rows[0].id;
    }

    if (catGen.rows.length > 0) {
      const cg = catGen.rows[0];
      const catRes = await client.query(
        `INSERT INTO registered_machines
          (tenant_id, model_id, generation_id, vin_or_serial, production_year, operating_hours,
           health_score, diagnostic_status, assigned_operator_id, metadata)
         VALUES ($1,$2,$3,$4,2024,1420.5,88.0,'FULLY_DIAGNOSED',$5,$6)
         RETURNING *`,
        [
          tenant.id, cg.model_id, cg.id,
          `CAT0336-DEMO-${tokenHex}`,
          userByRole.OPERATOR.id,
          JSON.stringify({ isDemoAsset: true })
        ]
      );
      catMachine = catRes.rows[0];
      demoMachines.push(catMachine);
      await client.query(
        `INSERT INTO digital_twins (tenant_id, machine_id, generation_id, component_states, active_fault_component_ids)
         VALUES ($1,$2,$3,'{}'::jsonb,'[]'::jsonb)`,
        [tenant.id, catMachine.id, cg.id]
      );
    }

    await seedFullDemoLearningDataset(client, {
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
    });

    await markTenantRowsProvenance(client, tenant.id, 'DEMO_SANDBOX', 'DEMO');

    await client.query('COMMIT');

    return {
      demoSession: {
        tenantId: tenant.id,
        tenantUid,
        tenantCode,
        isDemoSandbox: true,
        isolatedFromProduction: true,
        storageMode: isSeparateDemoDatabaseConfigured() ? 'SEPARATE_DEMO_DATABASE' : 'ISOLATED_TENANT_FALLBACK',
        expiresAt
      },
      demoTrialQuota: { used: 0, limit: 10, remaining: 10, limitReached: false },
      roleAccounts,
      demoMachines
    };
  } catch (err) {
    await client.query('ROLLBACK');
    throw err;
  } finally {
    client.release();
  }
}

async function getDemoSessionInfo(tenantId) {
  const tRes = await query(
    `SELECT id, tenant_uid, name, status, is_demo_sandbox, settings, demo_trial_entries_used, demo_trial_entries_limit, created_at
     FROM tenants WHERE id = $1 AND is_demo_sandbox = TRUE`,
    [tenantId]
  );
  if (tRes.rows.length === 0) {
    throw httpError(404, 'DEMO_SESSION_NOT_FOUND', 'Isolated demo sandbox session not found.');
  }

  const [usersRes, machinesRes] = await Promise.all([
    query(`SELECT id, role_code, full_name, email FROM users WHERE tenant_id = $1`, [tenantId]),
    query(`SELECT rm.id, rm.vin_or_serial, rm.diagnostic_status, mm.model_name FROM registered_machines rm JOIN machine_models mm ON mm.id = rm.model_id WHERE rm.tenant_id = $1`, [tenantId])
  ]);

  const t = tRes.rows[0];
  const limit = Number(t.demo_trial_entries_limit ?? 10);
  const used = Math.min(limit, Math.max(0, Number(t.demo_trial_entries_used ?? 0)));

  return {
    demoTenant: t,
    demoTrialQuota: { used, limit, remaining: Math.max(0, limit - used), limitReached: used >= limit },
    roleUsers: usersRes.rows,
    machines: machinesRes.rows
  };
}

/**
 * Cleanly destroys an ephemeral isolated demo sandbox tenant (STRICTLY refuses non-demo tenants).
 */
async function destroyDemoSession(tenantId) {
  await ensureDemoDatabaseReady();
  const check = await query('SELECT id, is_demo_sandbox FROM tenants WHERE id = $1', [tenantId]);
  if (check.rows.length === 0) {
    if (isSeparateDemoDatabaseConfigured()) {
      const primaryCheck = await getPrimaryPool().query(
        'SELECT id, is_demo_sandbox FROM public.tenants WHERE id = $1',
        [tenantId]
      );
      if (primaryCheck.rows.length > 0 && !primaryCheck.rows[0].is_demo_sandbox) {
        throw httpError(403, 'NOT_A_DEMO_SANDBOX', 'Cannot destroy a non-demo production tenant via demo teardown.');
      }
    }
    throw httpError(404, 'DEMO_SESSION_NOT_FOUND', 'Demo sandbox session not found.');
  }
  if (!check.rows[0].is_demo_sandbox) {
    throw httpError(403, 'NOT_A_DEMO_SANDBOX', 'Cannot destroy a non-demo production tenant via demo teardown.');
  }

  const pool = getPool();
  const client = await pool.connect();
  try {
    await client.query('BEGIN');

    // Clean child records inside demo tenant strictly scoped by tenant_id
    await client.query('DELETE FROM audit_logs WHERE tenant_id = $1', [tenantId]);
    await client.query('DELETE FROM security_events WHERE tenant_id = $1', [tenantId]);
    await client.query('DELETE FROM activity_logs WHERE tenant_id = $1', [tenantId]);
    await client.query('DELETE FROM notifications WHERE tenant_id = $1', [tenantId]);
    await client.query('DELETE FROM subscription_history WHERE tenant_id = $1', [tenantId]);

    await client.query('DELETE FROM verification_measurements WHERE verification_id IN (SELECT id FROM repair_verifications WHERE tenant_id = $1)', [tenantId]);
    await client.query('DELETE FROM repair_verifications WHERE tenant_id = $1', [tenantId]);
    await client.query('DELETE FROM repair_workflow_steps WHERE workflow_id IN (SELECT id FROM repair_workflows WHERE tenant_id = $1)', [tenantId]);
    await client.query('DELETE FROM repair_workflows WHERE tenant_id = $1', [tenantId]);
    await client.query('DELETE FROM escalations WHERE tenant_id = $1', [tenantId]);
    await client.query('DELETE FROM wrong_action_alerts WHERE tenant_id = $1', [tenantId]);
    await client.query('DELETE FROM fault_response_cases WHERE tenant_id = $1', [tenantId]);

    await client.query('DELETE FROM consultations WHERE tenant_id = $1', [tenantId]);
    await client.query('DELETE FROM service_history WHERE tenant_id = $1', [tenantId]);
    await client.query('DELETE FROM maintenance_schedules WHERE tenant_id = $1', [tenantId]);
    await client.query('DELETE FROM engineering_reports WHERE tenant_id = $1', [tenantId]);
    await client.query('DELETE FROM firmware_update_logs WHERE tenant_id = $1', [tenantId]);
    await client.query('DELETE FROM firmware_versions WHERE tenant_id = $1', [tenantId]);
    await client.query('DELETE FROM replacement_decisions WHERE tenant_id = $1', [tenantId]);

    await client.query('DELETE FROM migration_jobs WHERE tenant_id = $1', [tenantId]);
    await client.query('DELETE FROM migration_templates WHERE tenant_id = $1', [tenantId]);

    await client.query('DELETE FROM root_cause_investigations WHERE tenant_id = $1', [tenantId]);
    await client.query('DELETE FROM early_warnings WHERE tenant_id = $1', [tenantId]);
    await client.query('DELETE FROM detected_faults WHERE tenant_id = $1', [tenantId]);
    await client.query('DELETE FROM sensor_readings WHERE tenant_id = $1', [tenantId]);
    await client.query('DELETE FROM engine_health_assessments WHERE tenant_id = $1', [tenantId]);
    await client.query('DELETE FROM diagnostic_scans WHERE tenant_id = $1', [tenantId]);

    await client.query('DELETE FROM excavator_checklists WHERE tenant_id = $1', [tenantId]);
    await client.query('DELETE FROM hydraulic_diagnostics WHERE tenant_id = $1', [tenantId]);
    await client.query('DELETE FROM wear_assessments WHERE tenant_id = $1', [tenantId]);
    await client.query('DELETE FROM load_profiles WHERE tenant_id = $1', [tenantId]);
    await client.query('DELETE FROM structural_inspections WHERE tenant_id = $1', [tenantId]);
    await client.query('DELETE FROM predictive_assessments WHERE tenant_id = $1', [tenantId]);
    await client.query('DELETE FROM component_lifespan_estimates WHERE tenant_id = $1', [tenantId]);
    await client.query('DELETE FROM heavy_equipment_profiles WHERE tenant_id = $1', [tenantId]);

    await client.query('DELETE FROM active_test_authorizations WHERE tenant_id = $1', [tenantId]);
    await client.query('DELETE FROM signal_captures WHERE tenant_id = $1', [tenantId]);
    await client.query('DELETE FROM motherboard_readings WHERE tenant_id = $1', [tenantId]);
    await client.query('DELETE FROM device_connections WHERE tenant_id = $1', [tenantId]);
    await client.query('DELETE FROM hardware_devices WHERE tenant_id = $1', [tenantId]);

    await client.query('DELETE FROM component_failure_history WHERE tenant_id = $1', [tenantId]);
    await client.query('DELETE FROM digital_twins WHERE tenant_id = $1', [tenantId]);
    await client.query('DELETE FROM registered_machines WHERE tenant_id = $1', [tenantId]);

    await client.query('DELETE FROM user_sessions WHERE tenant_id = $1', [tenantId]);
    await client.query('DELETE FROM users WHERE tenant_id = $1', [tenantId]);
    await client.query('DELETE FROM departments WHERE tenant_id = $1', [tenantId]);
    await client.query('DELETE FROM billing_transactions WHERE tenant_id = $1', [tenantId]);
    await client.query('DELETE FROM invoices WHERE tenant_id = $1', [tenantId]);
    await client.query('DELETE FROM subscriptions WHERE tenant_id = $1', [tenantId]);
    await client.query('DELETE FROM institutions WHERE tenant_id = $1', [tenantId]);
    await client.query('DELETE FROM tenants WHERE id = $1 AND is_demo_sandbox = TRUE', [tenantId]);

    await client.query('COMMIT');
    return { destroyed: true, tenantId };
  } catch (err) {
    await client.query('ROLLBACK');
    throw err;
  } finally {
    client.release();
  }
}

module.exports = {
  createIsolatedDemoSession,
  getDemoSessionInfo,
  destroyDemoSession
};
