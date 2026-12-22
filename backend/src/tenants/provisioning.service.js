'use strict';

const { getPool } = require('../config/database');
const { hashPassword, validatePasswordStrength } = require('../security/password.service');
const { generateTenantIdentifiers, findPlanByCode } = require('./tenant.repository');
const { recordAuditLog } = require('../audit/audit.service');
const { getSocketServer } = require('../realtime/socket.server');

function httpError(statusCode, code, message, details = null) {
  const err = new Error(message);
  err.statusCode = statusCode;
  err.code = code;
  if (details) err.details = details;
  return err;
}

/**
 * Step 1 of Enterprise Tenant Onboarding Flow:
 * Institution submits complete registration form -> enters PENDING state awaiting Developer Review & Approval.
 * NO organization may self-activate a production tenant without Developer approval!
 */
async function submitTenantRegistration(payload) {
  const strength = validatePasswordStrength(payload.adminPassword);
  if (!strength.valid) {
    throw httpError(400, 'WEAK_PASSWORD', 'Administrator password does not meet security standards.', strength.issues);
  }
  if (payload.adminPassword !== payload.confirmPassword) {
    throw httpError(400, 'PASSWORD_MISMATCH', 'Password and confirm password do not match.');
  }

  const planCode = payload.planCode || 'PRO_ENGINEERING';
  const plan = await findPlanByCode(planCode);
  if (!plan) {
    throw httpError(404, 'PLAN_NOT_FOUND', `Subscription plan ${planCode} was not found.`);
  }

  const adminPasswordHash = await hashPassword(payload.adminPassword);
  const pool = getPool();
  const client = await pool.connect();

  try {
    await client.query('BEGIN');
    const ids = await generateTenantIdentifiers(client, payload.institutionName);

    const tenantRes = await client.query(
      `INSERT INTO tenants
        (tenant_uid, tenant_code, institution_uid, subscription_uid, name, status, record_source, settings)
       VALUES ($1, $2, $3, $4, $5, 'PENDING', 'PUBLIC_REGISTRATION', $6)
       RETURNING *`,
      [
        ids.tenantUid,
        ids.tenantCode,
        ids.institutionUid,
        ids.subscriptionUid,
        payload.institutionName,
        JSON.stringify({
          pendingAdmin: {
            fullName: payload.administratorName,
            email: payload.administratorEmail.toLowerCase(),
            phone: payload.administratorPhone,
            passwordHash: adminPasswordHash
          },
          requestedPlanCode: plan.plan_code,
          billingCycle: payload.billingCycle || 'MONTHLY'
        })
      ]
    );
    const tenant = tenantRes.rows[0];

    await client.query(
      `INSERT INTO institutions
        (tenant_id, institution_name, institution_type, country, region, city, physical_address,
         gps_latitude, gps_longitude, official_email, official_phone, website, registration_number,
         business_license_number, tax_id_number, institution_logo_url, rep_full_name, rep_position,
         rep_email, rep_phone, terms_accepted, privacy_accepted, data_processing_consent, record_source)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20,$21,$22,$23,'PUBLIC_REGISTRATION')`,
      [
        tenant.id,
        payload.institutionName,
        payload.institutionType,
        payload.country,
        payload.region,
        payload.city,
        payload.physicalAddress,
        payload.gpsLatitude ?? null,
        payload.gpsLongitude ?? null,
        payload.officialEmail.toLowerCase(),
        payload.officialPhone,
        payload.website || null,
        payload.registrationNumber,
        payload.businessLicenseNumber,
        payload.taxIdNumber,
        payload.institutionLogoUrl || null,
        payload.repFullName,
        payload.repPosition,
        payload.repEmail.toLowerCase(),
        payload.repPhone,
        payload.termsAccepted,
        payload.privacyAccepted,
        payload.dataProcessingConsent
      ]
    );

    const subRes = await client.query(
      `INSERT INTO subscriptions (tenant_id, subscription_uid, plan_id, status, billing_cycle, record_source)
       VALUES ($1, $2, $3, 'PENDING', $4, 'PUBLIC_REGISTRATION')
       RETURNING *`,
      [tenant.id, ids.subscriptionUid, plan.id, payload.billingCycle || 'MONTHLY']
    );

    await client.query(
      `INSERT INTO subscription_history (subscription_id, tenant_id, previous_status, new_status, changed_by_actor_type, reason, record_source)
       VALUES ($1, $2, NULL, 'PENDING', 'TENANT_ADMIN', 'Institution registration submitted awaiting Developer review', 'PUBLIC_REGISTRATION')`,
      [subRes.rows[0].id, tenant.id]
    );

    await client.query('COMMIT');

    await recordAuditLog({
      tenantId: tenant.id,
      actorType: 'SYSTEM',
      action: 'TENANT_REGISTRATION_SUBMITTED',
      entityType: 'tenants',
      entityId: tenant.id,
      afterState: { tenantUid: tenant.tenant_uid, tenantCode: tenant.tenant_code, status: tenant.status }
    });

    const io = getSocketServer();
    if (io) {
      io.of('/developer').emit('developer:tenant-registered', {
        tenantId: tenant.id,
        tenantUid: tenant.tenant_uid,
        tenantCode: tenant.tenant_code,
        name: tenant.name,
        status: tenant.status,
        registeredAt: new Date().toISOString()
      });
    }

    return {
      tenantId: tenant.id,
      tenantUid: tenant.tenant_uid,
      tenantCode: tenant.tenant_code,
      institutionUid: tenant.institution_uid,
      subscriptionUid: tenant.subscription_uid,
      status: tenant.status,
      message: 'Institution registration submitted cleanly. Awaiting GBS Developer verification and approval before automated provisioning.'
    };
  } catch (err) {
    await client.query('ROLLBACK');
    throw err;
  } finally {
    client.release();
  }
}

/**
 * Automated Transactional Tenant Provisioning (Triggered EXCLUSIVELY by Developer Approval)
 * Creates default departments, owner/admin account, active 30-day trial countdown,
 * initial GPS location pin (Developer-only), billing invoice stub, and audit records.
 */
async function approveAndProvisionTenant(tenantId, developerId, options = {}) {
  const pool = getPool();
  const client = await pool.connect();

  try {
    await client.query('BEGIN');

    const tRes = await client.query(
      `SELECT t.*, i.institution_name, i.country, i.region, i.city, i.gps_latitude, i.gps_longitude,
              s.id AS subscription_id, p.trial_days, p.monthly_price_usd, p.plan_name
       FROM tenants t
       JOIN institutions i ON i.tenant_id = t.id
       JOIN subscriptions s ON s.tenant_id = t.id
       JOIN subscription_plans p ON p.id = s.plan_id
       WHERE t.id = $1
       FOR UPDATE OF t`,
      [tenantId]
    );

    if (tRes.rows.length === 0) {
      throw httpError(404, 'TENANT_NOT_FOUND', 'Tenant registration record not found.');
    }

    const tenant = tRes.rows[0];
    if (!['PENDING', 'VERIFICATION_REQUIRED', 'APPROVED'].includes(tenant.status)) {
      throw httpError(409, 'TENANT_ALREADY_PROVISIONED', `Tenant cannot be provisioned from status ${tenant.status}.`);
    }

    const pendingAdmin = tenant.settings && tenant.settings.pendingAdmin;
    if (!pendingAdmin || !pendingAdmin.email || !pendingAdmin.passwordHash) {
      throw httpError(422, 'MISSING_ADMIN_BOOTSTRAP_DATA', 'Pending administrator bootstrap data is missing.');
    }

    // 1. Provision default enterprise departments
    const defaultDepts = [
      ['ENG_DIAG', 'Engineering & Diagnostics', 'Deep ECU, motherboard, sensor and 3D anatomy engineering'],
      ['WORKSHOP', 'Workshop & Guided Repairs', 'Visual cable diagnostics, step-by-step repair and verification'],
      ['HEAVY_OPS', 'Heavy-Duty & Fleet Operations', 'Excavators, hydraulics, wear analysis and operator safety'],
      ['ADMIN_OPS', 'Organization Administration', 'User verification, billing, reporting and enterprise data migration']
    ];
    let adminDeptId = null;
    for (const [code, name, desc] of defaultDepts) {
      const dRes = await client.query(
        `INSERT INTO departments (tenant_id, code, name, description, record_source)
         VALUES ($1, $2, $3, $4, 'DEVELOPER_CONSOLE')
         ON CONFLICT (tenant_id, code) DO UPDATE SET name = EXCLUDED.name
         RETURNING id`,
        [tenantId, code, name, desc]
      );
      if (code === 'ADMIN_OPS') adminDeptId = dRes.rows[0].id;
    }

    // 2. Provision initial Organization Administrator (active & approved)
    const adminRes = await client.query(
      `INSERT INTO users
        (tenant_id, department_id, role_code, full_name, email, phone, password_hash, email_verified, approval_status, account_status, approved_at, record_source)
       VALUES ($1, $2, 'TENANT_ADMIN', $3, LOWER($4), $5, $6, TRUE, 'APPROVED', 'ACTIVE', NOW(), 'DEVELOPER_CONSOLE')
       ON CONFLICT (tenant_id, email) DO UPDATE SET account_status = 'ACTIVE', approval_status = 'APPROVED'
       RETURNING id, full_name, email, role_code`,
      [tenantId, adminDeptId, pendingAdmin.fullName, pendingAdmin.email, pendingAdmin.phone || null, pendingAdmin.passwordHash]
    );
    const adminUser = adminRes.rows[0];

    // 3. Remove sensitive bootstrap password hash from tenant.settings JSONB once provisioned
    const cleanSettings = { ...(tenant.settings || {}) };
    delete cleanSettings.pendingAdmin;
    cleanSettings.provisionedByDeveloper = true;
    cleanSettings.defaultDepartmentsCount = defaultDepts.length;

    // 4. Activate server-authoritative usage countdown (default 90 days / 3 months, or Developer override)
    const trialDays = Number(options.trialDays || tenant.trial_days || 90);
    const trialStart = new Date();
    const trialEnd = new Date(trialStart.getTime() + trialDays * 24 * 60 * 60 * 1000);

    await client.query(
      `UPDATE tenants
       SET status = 'ACTIVE_TRIAL',
           email_verified = TRUE,
           phone_verified = TRUE,
           approved_by_developer_id = $2,
           approved_at = NOW(),
           provisioned_at = NOW(),
           settings = $3,
           updated_at = NOW()
       WHERE id = $1`,
      [tenantId, developerId, JSON.stringify(cleanSettings)]
    );

    await client.query(
      `UPDATE subscriptions
       SET status = 'ACTIVE_TRIAL',
           trial_start_at = $2,
           trial_end_at = $3,
           updated_at = NOW()
       WHERE id = $1`,
      [tenant.subscription_id, trialStart.toISOString(), trialEnd.toISOString()]
    );

    await client.query(
      `INSERT INTO subscription_history
        (subscription_id, tenant_id, previous_status, new_status, changed_by_actor_type, changed_by_actor_id, reason, record_source)
       VALUES ($1, $2, $3, 'ACTIVE_TRIAL', 'DEVELOPER', $4, $5, 'DEVELOPER_CONSOLE')`,
      [tenant.subscription_id, tenantId, tenant.status, developerId, `Developer approved & provisioned ${trialDays}-day trial`]
    );

    // 5. Register initial headquarters GPS pin in Developer-only tenant_locations
    const lat = tenant.gps_latitude !== null ? Number(tenant.gps_latitude) : 5.6037;
    const lng = tenant.gps_longitude !== null ? Number(tenant.gps_longitude) : -0.1870;
    const locRes = await client.query(
      `INSERT INTO tenant_locations
        (tenant_id, branch_name, country, region, city, latitude, longitude, online_status, nearest_support_team, record_source)
       VALUES ($1, $2, $3, $4, $5, $6, $7, 'ONLINE', 'GBS Regional Engineering Desk', 'DEVELOPER_CONSOLE')
       RETURNING id`,
      [tenantId, `${tenant.institution_name} HQ`, tenant.country, tenant.region, tenant.city, lat, lng]
    );

    await client.query(
      `INSERT INTO location_history (tenant_location_id, tenant_id, latitude, longitude, event_type)
       VALUES ($1, $2, $3, $4, 'HEARTBEAT')`,
      [locRes.rows[0].id, tenantId, lat, lng]
    );

    // 6. Welcome notification for newly provisioned Tenant Admin
    await client.query(
      `INSERT INTO notifications (tenant_id, recipient_user_id, category, severity, title, message, record_source)
       VALUES ($1, $2, 'SYSTEM_NOTICE', 'INFO', 'Organization Provisioned & Active', $3, 'DEVELOPER_CONSOLE')`,
      [
        tenantId,
        adminUser.id,
        `Your organization ${tenant.institution_name} (Code: ${tenant.tenant_code}) is active with a ${trialDays}-day enterprise trial.`
      ]
    );

    await client.query(
      `INSERT INTO developer_audit_logs (developer_id, log_channel, action, target_tenant_id, severity, metadata)
       VALUES ($1, 'AUDIT', 'TENANT_APPROVED_AND_PROVISIONED', $2, 'INFO', $3)`,
      [developerId, tenantId, JSON.stringify({ tenantCode: tenant.tenant_code, trialDays, adminEmail: adminUser.email })]
    );

    await client.query('COMMIT');

    const io = getSocketServer();
    if (io) {
      io.of('/developer').emit('developer:tenant-updated', {
        tenantId,
        tenantCode: tenant.tenant_code,
        status: 'ACTIVE_TRIAL',
        updatedAt: new Date().toISOString()
      });
    }

    return {
      tenantId,
      tenantUid: tenant.tenant_uid,
      tenantCode: tenant.tenant_code,
      status: 'ACTIVE_TRIAL',
      trialStartAt: trialStart.toISOString(),
      trialEndAt: trialEnd.toISOString(),
      provisionedAdmin: adminUser,
      departmentsCreated: defaultDepts.length
    };
  } catch (err) {
    await client.query('ROLLBACK');
    throw err;
  } finally {
    client.release();
  }
}

module.exports = {
  submitTenantRegistration,
  approveAndProvisionTenant
};
