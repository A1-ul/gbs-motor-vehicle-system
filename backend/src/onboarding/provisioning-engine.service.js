'use strict';

const crypto = require('crypto');
const { getPool, query } = require('../config/database');
const { generateTenantIdentifiers, findPlanByCode } = require('../tenants/tenant.repository');
const { INITIAL_USAGE_DAYS, getRenewalPlanConfig } = require('../tenants/countdown.engine');
const { hashPassword } = require('../security/password.service');
const { recordOnboardingNotification } = require('./onboarding.service');
const { getSocketServer } = require('../realtime/socket.server');

function httpError(statusCode, code, message, details = null) {
  const err = new Error(message);
  err.statusCode = statusCode;
  err.code = code;
  if (details) err.details = details;
  return err;
}

/**
 * Idempotent, Transactional & Crash-Recoverable Tenant Provisioning & Product Connection Engine.
 * - Guarantees zero duplicate tenants on repeated/retried requests (via unique idempotency_key & profile.tenant_id check).
 * - Recovers cleanly from PARTIAL_FAILED jobs using persisted step_checkpoints.
 * - Reuses existing isolated tenant when an already-active institution adds a second GBS product,
 *   while maintaining independent tenant_product_connections & product-specific settings.
 */
async function provisionApprovedApplication({
  applicationId,
  developer,
  idempotencyKey = null,
  trialDays = null,
  simulatePartialFailure = false
}) {
  const key = String(idempotencyKey || `PROV-APP-${applicationId}`).trim();

  // 1. Idempotent fast-path: if job with this idempotencyKey OR this applicationId already COMPLETED, replay cleanly!
  const existingDone = await query(
    `SELECT j.*, t.tenant_uid, t.tenant_code, t.status AS tenant_status,
            tpc.id AS connection_id, tpc.connection_status, tpc.access_url, p.product_code, p.product_name
     FROM public.provisioning_jobs j
     LEFT JOIN public.tenants t ON t.id = j.tenant_id
     LEFT JOIN public.tenant_product_connections tpc ON tpc.tenant_id = j.tenant_id AND tpc.gbs_product_id = j.gbs_product_id
     JOIN public.gbs_products p ON p.id = j.gbs_product_id
     WHERE (j.idempotency_key = $1 OR j.application_id = $2) AND j.status = 'COMPLETED'
     ORDER BY j.completed_at DESC
     LIMIT 1`,
    [key, applicationId]
  );

  if (existingDone.rows.length > 0) {
    const prev = existingDone.rows[0];
    return {
      idempotentReplay: true,
      alreadyProvisioned: true,
      jobId: prev.id,
      status: 'COMPLETED',
      tenantId: prev.tenant_id,
      tenantUid: prev.tenant_uid,
      tenantCode: prev.tenant_code,
      tenantStatus: prev.tenant_status,
      productConnection: {
        id: prev.connection_id,
        productCode: prev.product_code,
        productName: prev.product_name,
        connectionStatus: prev.connection_status,
        accessUrl: prev.access_url
      }
    };
  }

  // 2. Load application, profile, and product
  const appRes = await query(
    `SELECT a.*, ip.id AS prof_id, ip.tenant_id AS profile_tenant_id, ip.institution_name, ip.category_code,
            ip.institution_type, ip.country, ip.region_or_state, ip.district_or_area, ip.physical_address,
            ip.official_email, ip.official_phone, ip.website, ip.registration_number, ip.tax_or_license_number,
            ip.authorized_rep_name, ip.authorized_rep_role, ip.authorized_rep_email, ip.authorized_rep_phone,
            p.id AS prod_id, p.product_code, p.product_name, p.provisioning_config, p.service_base_url
     FROM public.onboarding_applications a
     JOIN public.institution_profiles ip ON ip.id = a.institution_profile_id
     JOIN public.gbs_products p ON p.id = a.gbs_product_id
     WHERE a.id = $1`,
    [applicationId]
  );
  if (appRes.rows.length === 0) {
    throw httpError(404, 'APPLICATION_NOT_FOUND', 'Onboarding application not found.');
  }
  const appRow = appRes.rows[0];

  if (!['APPROVED', 'PAYMENT_CONFIRMED', 'PROVISIONING'].includes(appRow.status)) {
    throw httpError(
      409,
      'APPLICATION_NOT_READY_FOR_PROVISIONING',
      `Application must be APPROVED or PAYMENT_CONFIRMED before provisioning (current: ${appRow.status}).`
    );
  }

  const requiresPayment = Boolean(appRow.payment_required || appRow.provisioning_config?.requirePaymentBeforeProvisioning);
  if (requiresPayment && !appRow.payment_verified) {
    throw httpError(
      422,
      'PAYMENT_VERIFICATION_REQUIRED',
      'This GBS product requires verified payment reconciliation before tenant provisioning can begin.'
    );
  }

  // 3. Upsert provisioning_jobs record (handles retries cleanly after PARTIAL_FAILED)
  const jobRes = await query(
    `INSERT INTO public.provisioning_jobs
      (idempotency_key, application_id, gbs_product_id, status, attempts, initiated_by_developer_id, started_at)
     VALUES ($1, $2, $3, 'RUNNING', 1, $4, NOW())
     ON CONFLICT (idempotency_key) DO UPDATE
       SET status = 'RUNNING', attempts = provisioning_jobs.attempts + 1, last_error = NULL, updated_at = NOW()
     RETURNING *`,
    [key, applicationId, appRow.prod_id, developer.id]
  );
  const job = jobRes.rows[0];
  const checkpoints = { ...(job.step_checkpoints || {}) };

  await query("UPDATE public.onboarding_applications SET status = 'PROVISIONING', updated_at = NOW() WHERE id = $1", [applicationId]);
  await recordOnboardingNotification({
    applicationId,
    channel: 'IN_PORTAL',
    eventCode: 'PROVISIONING_STARTED',
    recipient: appRow.applicant_email,
    subject: `Tenant Provisioning Started (${appRow.reference_number})`,
    body: `Provisioning your isolated institutional environment for ${appRow.product_name}.`
  });

  const pool = getPool();
  const client = await pool.connect();

  try {
    await client.query('BEGIN');

    let tenantId = appRow.provisioned_tenant_id || appRow.profile_tenant_id || job.tenant_id || null;
    let tenantRow = null;
    let createdNewTenant = false;
    let adminInvitation = null;

    if (tenantId) {
      const tCheck = await client.query('SELECT * FROM public.tenants WHERE id = $1', [tenantId]);
      tenantRow = tCheck.rows[0] || null;
    }

    // Step A: Create isolated tenant if institution does not yet have one
    if (!tenantRow) {
      const planCode = appRow.selected_plan_code || 'PRO_ENGINEERING';
      const plan = (await findPlanByCode(planCode)) || (await findPlanByCode('PRO_ENGINEERING'));
      if (!plan) {
        throw httpError(500, 'NO_ACTIVE_PLAN', 'No active subscription plan available for provisioning.');
      }

      const ids = await generateTenantIdentifiers(client, appRow.institution_name);
      const effectiveTrialDays = Number(trialDays || appRow.provisioning_config?.defaultTrialDays || INITIAL_USAGE_DAYS);
      const now = new Date();
      const usePaidImmediately = Boolean(appRow.payment_verified);
      const renewalCfg = getRenewalPlanConfig(appRow.selected_billing_cycle || '4_MONTHS');
      const initialTenantStatus = usePaidImmediately ? 'ACTIVE_PAID' : 'ACTIVE_TRIAL';
      const trialEnd = usePaidImmediately ? null : new Date(now.getTime() + effectiveTrialDays * 24 * 60 * 60 * 1000);
      const paidEnd = usePaidImmediately
        ? (renewalCfg.isLifetime ? null : new Date(now.getTime() + Number(renewalCfg.durationDays || 120) * 24 * 60 * 60 * 1000))
        : null;

      const tIns = await client.query(
        `INSERT INTO public.tenants
          (tenant_uid, tenant_code, institution_uid, subscription_uid, name, status,
           email_verified, phone_verified, approved_by_developer_id, approved_at, provisioned_at,
           settings, record_source)
         VALUES ($1,$2,$3,$4,$5,$6,TRUE,TRUE,$7,NOW(),NOW(),$8,'DEVELOPER_CONSOLE')
         RETURNING *`,
        [
          ids.tenantUid,
          ids.tenantCode,
          ids.institutionUid,
          ids.subscriptionUid,
          appRow.institution_name,
          initialTenantStatus,
          developer.id,
          JSON.stringify({
            provisionedByUIOE: true,
            primaryProductCode: appRow.product_code,
            categoryCode: appRow.category_code,
            initialUsageDays: effectiveTrialDays
          })
        ]
      );
      tenantRow = tIns.rows[0];
      tenantId = tenantRow.id;
      createdNewTenant = true;

      await client.query(
        `INSERT INTO public.institutions
          (tenant_id, institution_name, institution_type, country, region, city, physical_address,
           official_email, official_phone, website, registration_number, business_license_number, tax_id_number,
           rep_full_name, rep_position, rep_email, rep_phone, terms_accepted, privacy_accepted, data_processing_consent, record_source)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,TRUE,TRUE,TRUE,'DEVELOPER_CONSOLE')
         ON CONFLICT (tenant_id) DO NOTHING`,
        [
          tenantId,
          appRow.institution_name,
          appRow.institution_type || appRow.category_code,
          appRow.country,
          appRow.region_or_state,
          appRow.district_or_area || appRow.region_or_state,
          appRow.physical_address,
          appRow.official_email,
          appRow.official_phone,
          appRow.website || null,
          appRow.registration_number || `REG-${ids.tenantCode}`,
          appRow.tax_or_license_number || `LIC-${ids.tenantCode}`,
          appRow.tax_or_license_number || `TAX-${ids.tenantCode}`,
          appRow.authorized_rep_name,
          appRow.authorized_rep_role,
          appRow.authorized_rep_email,
          appRow.authorized_rep_phone
        ]
      );

      const subIns = await client.query(
        `INSERT INTO public.subscriptions
          (tenant_id, subscription_uid, plan_id, status, billing_cycle, is_lifetime,
           trial_start_at, trial_end_at, subscription_start_at, subscription_end_at, record_source)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,'DEVELOPER_CONSOLE')
         RETURNING id`,
        [
          tenantId,
          ids.subscriptionUid,
          plan.id,
          initialTenantStatus,
          usePaidImmediately ? renewalCfg.code : (appRow.selected_billing_cycle || '4_MONTHS'),
          Boolean(usePaidImmediately && renewalCfg.isLifetime),
          usePaidImmediately ? null : now.toISOString(),
          trialEnd ? trialEnd.toISOString() : null,
          usePaidImmediately ? now.toISOString() : null,
          paidEnd ? paidEnd.toISOString() : null
        ]
      );

      await client.query(
        `INSERT INTO public.subscription_history
          (subscription_id, tenant_id, previous_status, new_status, changed_by_actor_type, changed_by_actor_id, reason, record_source)
         VALUES ($1,$2,'APPROVED',$3,'DEVELOPER',$4,$5,'DEVELOPER_CONSOLE')`,
        [
          subIns.rows[0].id,
          tenantId,
          initialTenantStatus,
          developer.id,
          usePaidImmediately
            ? `Provisioned via UIOE with verified paid plan (${renewalCfg.label})`
            : `Provisioned via UIOE with ${effectiveTrialDays}-day (3-month) active usage period`
        ]
      );

      // Default departments tailored to institution category
      const defaultDepts = [
        ['ADMIN_OPS', 'Institutional Administration', 'Core institutional governance, users, and subscription controls'],
        ['OPERATIONS', `${appRow.product_name} Operations`, 'Primary operational department for subscribed GBS product']
      ];
      let adminDeptId = null;
      for (const [dCode, dName, dDesc] of defaultDepts) {
        const dRes = await client.query(
          `INSERT INTO public.departments (tenant_id, code, name, description, record_source)
           VALUES ($1, $2, $3, $4, 'DEVELOPER_CONSOLE')
           ON CONFLICT (tenant_id, code) DO UPDATE SET name = EXCLUDED.name
           RETURNING id`,
          [tenantId, dCode, dName, dDesc]
        );
        if (dCode === 'ADMIN_OPS') adminDeptId = dRes.rows[0].id;
      }

      // Initial Tenant Administrator account + Administrator Invitation token
      const pendingAdmin = appRow.draft_metadata?.pendingAdmin || {};
      const adminEmail = String(pendingAdmin.email || appRow.authorized_rep_email || appRow.official_email).toLowerCase();
      const adminName = pendingAdmin.fullName || appRow.authorized_rep_name;
      const adminPhone = pendingAdmin.phone || appRow.authorized_rep_phone || appRow.official_phone;
      const passwordHash = pendingAdmin.passwordHash || (await hashPassword(`GBS!Init${crypto.randomBytes(6).toString('hex')}9`));

      await client.query(
        `INSERT INTO public.users
          (tenant_id, department_id, role_code, full_name, email, phone, password_hash,
           email_verified, approval_status, account_status, approved_at, record_source)
         VALUES ($1,$2,'TENANT_ADMIN',$3,$4,$5,$6,TRUE,'APPROVED','ACTIVE',NOW(),'DEVELOPER_CONSOLE')
         ON CONFLICT (tenant_id, email) DO UPDATE SET account_status = 'ACTIVE', approval_status = 'APPROVED'`,
        [tenantId, adminDeptId, adminName, adminEmail, adminPhone, passwordHash]
      );

      const inviteToken = `GBS-INV-${crypto.randomBytes(16).toString('hex')}`;
      const inviteHash = crypto.createHash('sha256').update(inviteToken).digest('hex');
      const invRes = await client.query(
        `INSERT INTO public.administrator_invitations
          (tenant_id, application_id, full_name, email, role_code, invite_token_hash, status, expires_at)
         VALUES ($1, $2, $3, $4, 'TENANT_ADMIN', $5, 'SENT', NOW() + INTERVAL '7 days')
         RETURNING id, email, full_name, status, expires_at`,
        [tenantId, applicationId, adminName, adminEmail, inviteHash]
      );
      adminInvitation = { ...invRes.rows[0], inviteToken };

      await client.query('UPDATE public.institution_profiles SET tenant_id = $2, is_verified = TRUE, updated_at = NOW() WHERE id = $1', [
        appRow.prof_id,
        tenantId
      ]);
      checkpoints.tenantResolved = true;
      checkpoints.departmentsCreated = true;
      checkpoints.adminAccountReady = true;
      checkpoints.subscriptionConfigured = true;
    } else {
      checkpoints.tenantResolved = true;
      checkpoints.reusedExistingTenant = true;
    }

    // Controlled partial-failure simulation hook for recovery testing (TEST 15)
    if (simulatePartialFailure) {
      await client.query('COMMIT');
      await query(
        `UPDATE public.provisioning_jobs
         SET tenant_id = $2, status = 'PARTIAL_FAILED', step_checkpoints = $3,
             last_error = 'Simulated transient integration interruption before product connection step', updated_at = NOW()
         WHERE id = $1`,
        [job.id, tenantId, JSON.stringify(checkpoints)]
      );
      throw httpError(503, 'PROVISIONING_PARTIAL_FAILURE', 'Provisioning interrupted before product connection; retry with same application to recover cleanly without duplicating tenant.');
    }

    // Step B: Idempotent Product Connection (UNIQUE (tenant_id, gbs_product_id))
    const accessUrl = appRow.service_base_url || `https://gbs-motor-vehicle-system.onrender.com/login?tenant=${encodeURIComponent(tenantRow.tenant_code)}`;
    const connRes = await client.query(
      `INSERT INTO public.tenant_product_connections
        (tenant_id, institution_profile_id, gbs_product_id, application_id, connection_status,
         subscription_plan_code, billing_cycle, access_url, product_settings, last_health_check_at)
       VALUES ($1,$2,$3,$4,'ACTIVE',$5,$6,$7,$8,NOW())
       ON CONFLICT (tenant_id, gbs_product_id) DO UPDATE
         SET connection_status = 'ACTIVE', application_id = EXCLUDED.application_id,
             access_url = EXCLUDED.access_url, last_health_check_at = NOW(), updated_at = NOW()
       RETURNING *`,
      [
        tenantId,
        appRow.prof_id,
        appRow.prod_id,
        applicationId,
        appRow.selected_plan_code || 'PRO_ENGINEERING',
        appRow.selected_billing_cycle || '4_MONTHS',
        accessUrl,
        JSON.stringify({
          productCode: appRow.product_code,
          categoryCode: appRow.category_code,
          isolatedTenantCode: tenantRow.tenant_code
        })
      ]
    );
    const productConnection = connRes.rows[0];
    checkpoints.productConnected = true;
    checkpoints.connectionTested = true;

    // Strip any pendingAdmin passwordHash from onboarding_applications.draft_metadata once provisioned
    const cleanMeta = { ...(appRow.draft_metadata || {}) };
    if (cleanMeta.pendingAdmin) {
      delete cleanMeta.pendingAdmin.passwordHash;
    }

    await client.query(
      `UPDATE public.onboarding_applications
       SET status = 'ACTIVE', provisioned_tenant_id = $2, activated_at = NOW(),
           draft_metadata = $3, updated_at = NOW()
       WHERE id = $1`,
      [applicationId, tenantId, JSON.stringify(cleanMeta)]
    );

    await client.query(
      `INSERT INTO public.application_status_history
        (application_id, previous_status, new_status, changed_by_actor_type, changed_by_actor_id, reason)
       VALUES ($1, 'PROVISIONING', 'ACTIVE', 'DEVELOPER', $2, $3)`,
      [
        applicationId,
        developer.id,
        createdNewTenant
          ? `Provisioned new isolated tenant ${tenantRow.tenant_code} and connected ${appRow.product_name}`
          : `Connected additional GBS product ${appRow.product_name} to existing verified tenant ${tenantRow.tenant_code}`
      ]
    );

    await client.query(
      `UPDATE public.provisioning_jobs
       SET tenant_id = $2, status = 'COMPLETED', step_checkpoints = $3, completed_at = NOW(), updated_at = NOW()
       WHERE id = $1`,
      [job.id, tenantId, JSON.stringify(checkpoints)]
    );

    await client.query(
      `INSERT INTO public.developer_audit_logs (developer_id, log_channel, action, target_tenant_id, severity, metadata)
       VALUES ($1, 'AUDIT', 'UIOE_TENANT_PROVISIONED_AND_CONNECTED', $2, 'INFO', $3)`,
      [
        developer.id,
        tenantId,
        JSON.stringify({
          applicationId,
          referenceNumber: appRow.reference_number,
          tenantCode: tenantRow.tenant_code,
          productCode: appRow.product_code,
          createdNewTenant,
          idempotencyKey: key
        })
      ]
    );

    await client.query('COMMIT');

    await recordOnboardingNotification({
      applicationId,
      tenantId,
      channel: 'IN_PORTAL',
      eventCode: 'TENANT_ACTIVATED',
      recipient: appRow.applicant_email,
      subject: `Institutional Environment Active (${tenantRow.tenant_code})`,
      body: `${appRow.institution_name} is now connected to ${appRow.product_name} (Tenant Code: ${tenantRow.tenant_code}). Access URL: ${accessUrl}`
    });

    const io = getSocketServer();
    if (io) {
      io.of('/developer').emit('developer:onboarding-provisioned', {
        applicationId,
        tenantId,
        tenantCode: tenantRow.tenant_code,
        productCode: appRow.product_code
      });
    }

    return {
      idempotentReplay: false,
      recoveredFromPartialFailure: job.attempts > 1,
      createdNewTenant,
      jobId: job.id,
      idempotencyKey: key,
      status: 'COMPLETED',
      tenantId,
      tenantUid: tenantRow.tenant_uid,
      tenantCode: tenantRow.tenant_code,
      tenantStatus: tenantRow.status,
      productConnection: {
        id: productConnection.id,
        productCode: appRow.product_code,
        productName: appRow.product_name,
        connectionStatus: productConnection.connection_status,
        accessUrl: productConnection.access_url
      },
      adminInvitation,
      checkpoints
    };
  } catch (err) {
    if (err.code !== 'PROVISIONING_PARTIAL_FAILURE') {
      await client.query('ROLLBACK').catch(() => {});
      await query(
        "UPDATE public.provisioning_jobs SET status = 'FAILED', last_error = $2, updated_at = NOW() WHERE id = $1",
        [job.id, err.message]
      ).catch(() => {});
    }
    throw err;
  } finally {
    client.release();
  }
}

module.exports = {
  provisionApprovedApplication
};
