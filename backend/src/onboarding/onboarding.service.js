'use strict';

const crypto = require('crypto');
const { getPool, query } = require('../config/database');
const { evaluateConditionalForm } = require('./conditional-logic.engine');
const { storePrivateApplicationDocument, signDocumentAccessToken } = require('./document-vault.service');
const { getRenewalPolicy } = require('../tenants/billing.service');
const { hashPassword, validatePasswordStrength } = require('../security/password.service');
const { getSocketServer } = require('../realtime/socket.server');

const APPLICATION_STATUSES = [
  'DRAFT',
  'IN_PROGRESS',
  'SUBMITTED',
  'UNDER_REVIEW',
  'DOCUMENT_VERIFICATION',
  'CORRECTION_REQUIRED',
  'RESUBMITTED',
  'PENDING_APPROVAL',
  'APPROVED',
  'REJECTED',
  'PAYMENT_PENDING',
  'PAYMENT_VERIFICATION',
  'PAYMENT_CONFIRMED',
  'PROVISIONING',
  'ACTIVE',
  'SUSPENDED',
  'CANCELLED'
];

const VALID_STATUS_TRANSITIONS = {
  DRAFT: ['IN_PROGRESS', 'SUBMITTED', 'CANCELLED'],
  IN_PROGRESS: ['IN_PROGRESS', 'SUBMITTED', 'CANCELLED'],
  SUBMITTED: ['UNDER_REVIEW', 'DOCUMENT_VERIFICATION', 'CORRECTION_REQUIRED', 'PENDING_APPROVAL', 'APPROVED', 'REJECTED', 'CANCELLED'],
  UNDER_REVIEW: ['DOCUMENT_VERIFICATION', 'CORRECTION_REQUIRED', 'PENDING_APPROVAL', 'APPROVED', 'REJECTED'],
  DOCUMENT_VERIFICATION: ['CORRECTION_REQUIRED', 'PENDING_APPROVAL', 'APPROVED', 'REJECTED'],
  CORRECTION_REQUIRED: ['RESUBMITTED', 'CANCELLED'],
  RESUBMITTED: ['UNDER_REVIEW', 'DOCUMENT_VERIFICATION', 'CORRECTION_REQUIRED', 'PENDING_APPROVAL', 'APPROVED', 'REJECTED'],
  PENDING_APPROVAL: ['APPROVED', 'REJECTED', 'CORRECTION_REQUIRED'],
  APPROVED: ['PAYMENT_PENDING', 'PAYMENT_CONFIRMED', 'PROVISIONING', 'ACTIVE', 'SUSPENDED'],
  PAYMENT_PENDING: ['PAYMENT_VERIFICATION', 'PAYMENT_CONFIRMED', 'CANCELLED'],
  PAYMENT_VERIFICATION: ['PAYMENT_CONFIRMED', 'PAYMENT_PENDING', 'REJECTED'],
  PAYMENT_CONFIRMED: ['PROVISIONING', 'ACTIVE'],
  PROVISIONING: ['ACTIVE', 'APPROVED', 'SUSPENDED'],
  ACTIVE: ['SUSPENDED', 'CANCELLED'],
  SUSPENDED: ['ACTIVE', 'CANCELLED'],
  REJECTED: [],
  CANCELLED: []
};

function httpError(statusCode, code, message, details = null) {
  const err = new Error(message);
  err.statusCode = statusCode;
  err.code = code;
  if (details) err.details = details;
  return err;
}

function sha256Hex(val) {
  return crypto.createHash('sha256').update(String(val || ''), 'utf8').digest('hex');
}

function timingSafeHashMatch(rawToken, storedHash) {
  if (!rawToken || !storedHash) return false;
  const computed = sha256Hex(rawToken);
  const a = Buffer.from(computed, 'utf8');
  const b = Buffer.from(String(storedHash), 'utf8');
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

function generateReferenceNumber() {
  const year = new Date().getUTCFullYear();
  const rand = crypto.randomBytes(3).toString('hex').toUpperCase();
  const ts = Date.now().toString().slice(-4);
  return `GBS-ONB-${year}-${ts}${rand}`;
}

function generateProfileUid() {
  const year = new Date().getUTCFullYear();
  const rand = crypto.randomBytes(3).toString('hex').toUpperCase();
  return `PROF-${year}-${rand}`;
}

function resolveRestrictedTier(categoryCode) {
  const code = String(categoryCode || '').toUpperCase();
  if (code === 'POLICE' || code === 'PRISON') return 'SECURITY_RESTRICTED';
  if (code === 'GOVERNMENT_AGENCY') return 'GOVERNMENT_RESTRICTED';
  return 'STANDARD';
}

async function recordOnboardingNotification({ applicationId = null, tenantId = null, channel = 'IN_PORTAL', eventCode, recipient, subject, body }) {
  await query(
    `INSERT INTO public.notification_records
      (application_id, tenant_id, channel, event_code, recipient, subject, body, delivery_status)
     VALUES ($1, $2, $3, $4, $5, $6, $7, 'RECORDED')`,
    [applicationId, tenantId, channel, eventCode, recipient, subject || eventCode, body]
  ).catch(() => {});
}

async function listCategories() {
  const res = await query(
    `SELECT code, display_name, governance_group, description, requires_restricted_data_handling,
            default_ownership_options, sort_order
     FROM public.institution_categories
     WHERE is_active = TRUE
     ORDER BY sort_order ASC, display_name ASC`
  );
  return res.rows;
}

async function listProducts({ categoryCode = null, includeAllStatuses = false } = {}) {
  const params = [];
  let sql = `
    SELECT p.id, p.product_code, p.product_name, p.description, p.product_category,
           p.current_version, p.availability_status, p.supported_institution_types,
           p.required_registration_info, p.required_documents, p.approval_requirements,
           p.provisioning_config, p.subscription_config, p.integration_capabilities,
           p.onboarding_instructions, p.service_base_url, p.is_configuration_complete
    FROM public.gbs_products p
  `;
  const where = [];
  if (!includeAllStatuses) {
    where.push("p.availability_status = 'ACTIVE' AND p.is_configuration_complete = TRUE");
  }
  if (categoryCode) {
    params.push(String(categoryCode).toUpperCase());
    sql += ' JOIN public.product_institution_compatibility pic ON pic.gbs_product_id = p.id ';
    where.push(`pic.category_code = $${params.length}`);
  }
  if (where.length > 0) {
    sql += ` WHERE ${where.join(' AND ')}`;
  }
  sql += ' ORDER BY p.product_name ASC';
  const res = await query(sql, params);
  return res.rows;
}

async function loadTemplateVersionBundle(templateVersionId) {
  const vRes = await query(
    `SELECT v.*, t.template_code, t.template_name, t.category_code, t.country_code,
            p.id AS gbs_product_id, p.product_code, p.product_name, p.description AS product_description,
            p.onboarding_instructions, p.subscription_config, p.provisioning_config, p.approval_requirements
     FROM public.onboarding_template_versions v
     JOIN public.onboarding_templates t ON t.id = v.template_id
     JOIN public.gbs_products p ON p.id = t.gbs_product_id
     WHERE v.id = $1`,
    [templateVersionId]
  );
  if (vRes.rows.length === 0) {
    throw httpError(404, 'TEMPLATE_VERSION_NOT_FOUND', 'Onboarding form template version not found.');
  }
  const version = vRes.rows[0];

  const [secRes, fldRes, ruleRes] = await Promise.all([
    query(
      `SELECT id, section_key, title, description, step_order, is_repeatable, repeat_label
       FROM public.onboarding_sections
       WHERE template_version_id = $1
       ORDER BY step_order ASC, created_at ASC`,
      [templateVersionId]
    ),
    query(
      `SELECT f.id, f.section_id, s.section_key, f.field_key, f.label, f.field_type,
              f.placeholder, f.help_text, f.is_required, f.field_order, f.options,
              f.validation_rules, f.sub_fields
       FROM public.onboarding_fields f
       JOIN public.onboarding_sections s ON s.id = f.section_id
       WHERE f.template_version_id = $1
       ORDER BY s.step_order ASC, f.field_order ASC`,
      [templateVersionId]
    ),
    query(
      `SELECT id, rule_name, source_field_key, operator, expected_value, action_type, target_key
       FROM public.onboarding_conditional_rules
       WHERE template_version_id = $1
       ORDER BY created_at ASC`,
      [templateVersionId]
    )
  ]);

  return {
    templateVersionId: version.id,
    templateId: version.template_id,
    templateCode: version.template_code,
    templateName: version.template_name,
    versionNumber: version.version_number,
    versionStatus: version.status,
    categoryCode: version.category_code,
    countryCode: version.country_code,
    submissionInstructions: version.submission_instructions || version.onboarding_instructions || '',
    requiredDocuments: Array.isArray(version.required_documents) ? version.required_documents : [],
    product: {
      id: version.gbs_product_id,
      productCode: version.product_code,
      productName: version.product_name,
      description: version.product_description,
      subscriptionConfig: version.subscription_config,
      provisioningConfig: version.provisioning_config,
      approvalRequirements: version.approval_requirements
    },
    sections: secRes.rows,
    fields: fldRes.rows,
    conditionalRules: ruleRes.rows
  };
}

/**
 * Resolves the exact dynamic onboarding form for (productCode, categoryCode, countryCode).
 * Precedence:
 *  1) Country + Category + Product published template
 *  2) Category + Product published template
 *  3) Product-default published template
 */
async function resolveDynamicForm({ productCode, categoryCode = null, countryCode = null }) {
  const prodRes = await query(
    `SELECT * FROM public.gbs_products
     WHERE UPPER(product_code) = UPPER($1) AND availability_status = 'ACTIVE' AND is_configuration_complete = TRUE`,
    [productCode]
  );
  if (prodRes.rows.length === 0) {
    throw httpError(404, 'GBS_PRODUCT_UNAVAILABLE', `GBS product '${productCode}' is not active or has not completed configuration.`);
  }
  const product = prodRes.rows[0];

  const normalizedCat = categoryCode ? String(categoryCode).toUpperCase() : null;
  const normalizedCountry = countryCode ? String(countryCode).toUpperCase() : null;

  let category = null;
  if (normalizedCat) {
    const catRes = await query('SELECT * FROM public.institution_categories WHERE code = $1 AND is_active = TRUE', [normalizedCat]);
    if (catRes.rows.length === 0) {
      throw httpError(400, 'INVALID_INSTITUTION_CATEGORY', `Institution category '${categoryCode}' is not recognized.`);
    }
    category = catRes.rows[0];

    const compatRes = await query(
      'SELECT id FROM public.product_institution_compatibility WHERE gbs_product_id = $1 AND category_code = $2',
      [product.id, normalizedCat]
    );
    if (compatRes.rows.length === 0) {
      throw httpError(
        422,
        'INCOMPATIBLE_PRODUCT_INSTITUTION',
        `${product.product_name} is not configured for institution category '${category.display_name}'.`
      );
    }
  }

  const tplRes = await query(
    `SELECT t.id, t.active_version_id,
            CASE
              WHEN t.country_code = $3 AND t.category_code = $2 THEN 1
              WHEN t.country_code IS NULL AND t.category_code = $2 THEN 2
              WHEN t.country_code = $3 AND t.category_code IS NULL THEN 3
              WHEN t.country_code IS NULL AND t.category_code IS NULL THEN 4
              ELSE 5
            END AS match_rank
     FROM public.onboarding_templates t
     JOIN public.onboarding_template_versions v ON v.id = t.active_version_id
     WHERE t.gbs_product_id = $1
       AND t.is_active = TRUE
       AND v.status = 'PUBLISHED'
     ORDER BY match_rank ASC, t.created_at ASC
     LIMIT 1`,
    [product.id, normalizedCat, normalizedCountry]
  );

  if (tplRes.rows.length === 0 || !tplRes.rows[0].active_version_id) {
    throw httpError(404, 'ONBOARDING_TEMPLATE_NOT_PUBLISHED', `No published onboarding template found for ${product.product_name}.`);
  }

  const bundle = await loadTemplateVersionBundle(tplRes.rows[0].active_version_id);
  return {
    ...bundle,
    institutionCategory: category,
    restrictedDataNotice: category?.requires_restricted_data_handling
      ? 'Restricted institutional onboarding: Submit approved organizational and administrative contact details only. Do NOT upload classified operational records.'
      : null,
    renewalPolicy: getRenewalPolicy()
  };
}

async function previewDynamicFormEvaluation({ productCode, categoryCode = null, countryCode = null, responses = {}, uploadedDocCategories = [] }) {
  const form = await resolveDynamicForm({ productCode, categoryCode, countryCode });
  const evaluation = evaluateConditionalForm({
    sections: form.sections,
    fields: form.fields,
    conditionalRules: form.conditionalRules,
    requiredDocuments: form.requiredDocuments,
    responses,
    uploadedDocCategories
  });
  return { form, evaluation };
}

async function startApplication(payload) {
  if (payload.status && !['DRAFT', 'IN_PROGRESS'].includes(String(payload.status).toUpperCase())) {
    throw httpError(403, 'SELF_APPROVAL_PROHIBITED', 'Applicants cannot set administrative or approval statuses directly.');
  }

  const form = await resolveDynamicForm({
    productCode: payload.productCode,
    categoryCode: payload.categoryCode,
    countryCode: payload.countryCode || 'GH'
  });

  const officialEmail = String(payload.officialEmail || '').trim().toLowerCase();
  const duplicateRes = await query(
    `SELECT a.reference_number, a.status
     FROM public.onboarding_applications a
     JOIN public.institution_profiles ip ON ip.id = a.institution_profile_id
     WHERE LOWER(ip.official_email) = LOWER($1)
       AND a.gbs_product_id = $2
       AND a.status NOT IN ('REJECTED', 'CANCELLED')
     LIMIT 1`,
    [officialEmail, form.product.id]
  );
  if (duplicateRes.rows.length > 0) {
    throw httpError(
      409,
      'DUPLICATE_APPLICATION_EXISTS',
      `An active onboarding application (${duplicateRes.rows[0].reference_number}, status: ${duplicateRes.rows[0].status}) already exists for this organization and GBS product. Please resume your existing application instead.`
    );
  }

  let pendingAdminHash = null;
  if (payload.adminPassword) {
    const strength = validatePasswordStrength(payload.adminPassword);
    if (!strength.valid) {
      throw httpError(400, 'WEAK_PASSWORD', 'Administrator password does not meet security standards.', strength.issues);
    }
    pendingAdminHash = await hashPassword(payload.adminPassword);
  }

  const referenceNumber = generateReferenceNumber();
  const resumeToken = `GBS-RES-${crypto.randomBytes(18).toString('hex')}`;
  const resumeTokenHash = sha256Hex(resumeToken);
  const initialResponses = payload.responses && typeof payload.responses === 'object' ? payload.responses : {};
  const evaluation = evaluateConditionalForm({
    sections: form.sections,
    fields: form.fields,
    conditionalRules: form.conditionalRules,
    requiredDocuments: form.requiredDocuments,
    responses: initialResponses,
    uploadedDocCategories: []
  });

  const initialStatus = Object.keys(initialResponses).length > 0 ? 'IN_PROGRESS' : 'DRAFT';
  const pool = getPool();
  const client = await pool.connect();

  try {
    await client.query('BEGIN');

    const profRes = await client.query(
      `INSERT INTO public.institution_profiles
        (profile_uid, institution_name, category_code, institution_type, ownership_classification,
         authorization_status, country, region_or_state, district_or_area, physical_address,
         official_email, official_phone, website, registration_number, tax_or_license_number,
         authorized_rep_name, authorized_rep_role, authorized_rep_email, authorized_rep_phone,
         restricted_access_tier, record_source)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20,'PUBLIC_REGISTRATION')
       RETURNING *`,
      [
        generateProfileUid(),
        payload.institutionName,
        String(payload.categoryCode).toUpperCase(),
        payload.institutionType || payload.categoryCode,
        payload.ownershipClassification,
        payload.authorizationStatus || 'REGISTERED',
        payload.country,
        payload.regionOrState,
        payload.districtOrArea || null,
        payload.physicalAddress,
        officialEmail,
        payload.officialPhone,
        payload.website || null,
        payload.registrationNumber || null,
        payload.taxOrLicenseNumber || null,
        payload.authorizedRepName,
        payload.authorizedRepRole,
        String(payload.authorizedRepEmail || officialEmail).toLowerCase(),
        payload.authorizedRepPhone || payload.officialPhone,
        resolveRestrictedTier(payload.categoryCode)
      ]
    );
    const profile = profRes.rows[0];

    const draftMeta = {
      pendingAdmin: pendingAdminHash
        ? {
            fullName: payload.administratorName || payload.authorizedRepName,
            email: String(payload.administratorEmail || payload.authorizedRepEmail || officialEmail).toLowerCase(),
            phone: payload.administratorPhone || payload.authorizedRepPhone || payload.officialPhone,
            passwordHash: pendingAdminHash
          }
        : null
    };

    const appRes = await client.query(
      `INSERT INTO public.onboarding_applications
        (reference_number, resume_token_hash, institution_profile_id, gbs_product_id, template_version_id,
         status, is_additional_product_request, applicant_email, applicant_phone, country_code,
         ownership_classification, selected_plan_code, selected_billing_cycle,
         terms_accepted, privacy_accepted, data_protection_consent, completion_percent,
         payment_required, draft_metadata, record_source)
       VALUES ($1,$2,$3,$4,$5,$6,FALSE,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,'PUBLIC_REGISTRATION')
       RETURNING *`,
      [
        referenceNumber,
        resumeTokenHash,
        profile.id,
        form.product.id,
        form.templateVersionId,
        initialStatus,
        officialEmail,
        payload.officialPhone,
        String(payload.countryCode || 'GH').toUpperCase(),
        payload.ownershipClassification,
        payload.selectedPlanCode || 'PRO_ENGINEERING',
        payload.selectedBillingCycle || '4_MONTHS',
        Boolean(payload.termsAccepted),
        Boolean(payload.privacyAccepted),
        Boolean(payload.dataProtectionConsent),
        evaluation.completionPercent,
        Boolean(form.product.provisioningConfig?.requirePaymentBeforeProvisioning),
        JSON.stringify(draftMeta)
      ]
    );
    const application = appRes.rows[0];

    const fieldSectionMap = new Map(form.fields.map((f) => [f.field_key, f.section_key]));
    for (const [fKey, fVal] of Object.entries(initialResponses)) {
      if (!fieldSectionMap.has(fKey)) continue;
      await client.query(
        `INSERT INTO public.application_responses (application_id, section_key, field_key, response_value, is_valid)
         VALUES ($1, $2, $3, $4, TRUE)
         ON CONFLICT (application_id, field_key) DO UPDATE SET response_value = EXCLUDED.response_value, updated_at = NOW()`,
        [application.id, fieldSectionMap.get(fKey), fKey, JSON.stringify(fVal)]
      );
    }

    await client.query(
      `INSERT INTO public.application_status_history
        (application_id, previous_status, new_status, changed_by_actor_type, reason)
       VALUES ($1, NULL, $2, 'APPLICANT', 'Institutional onboarding application created')`,
      [application.id, initialStatus]
    );

    await client.query('COMMIT');

    await recordOnboardingNotification({
      applicationId: application.id,
      channel: 'IN_PORTAL',
      eventCode: 'REGISTRATION_STARTED',
      recipient: officialEmail,
      subject: `Onboarding Draft Created (${referenceNumber})`,
      body: `Your onboarding application for ${form.product.productName} has been started. Save your reference number ${referenceNumber} and resume token to continue later.`
    });

    return {
      applicationId: application.id,
      referenceNumber,
      resumeToken,
      status: application.status,
      institutionProfileId: profile.id,
      profileUid: profile.profile_uid,
      productCode: form.product.productCode,
      productName: form.product.productName,
      templateVersionId: form.templateVersionId,
      completionPercent: evaluation.completionPercent,
      evaluation,
      message: 'Application draft created cleanly. Store your reference number and resume token securely to save and continue later.'
    };
  } catch (err) {
    await client.query('ROLLBACK');
    throw err;
  } finally {
    client.release();
  }
}

/**
 * Finds or creates a verified institution_profiles record for an existing tenant,
 * allowing multi-product expansion WITHOUT re-entering already verified institutional identity.
 */
async function ensureVerifiedProfileForTenant(tenantId, categoryCode = 'AUTOMOTIVE_FLEET') {
  const existing = await query('SELECT * FROM public.institution_profiles WHERE tenant_id = $1 LIMIT 1', [tenantId]);
  if (existing.rows.length > 0) {
    return existing.rows[0];
  }

  const instRes = await query(
    `SELECT t.id AS tenant_id, t.name, t.status, t.approved_by_developer_id, t.approved_at,
            i.institution_name, i.institution_type, i.country, i.region, i.city, i.physical_address,
            i.official_email, i.official_phone, i.website, i.registration_number, i.tax_id_number,
            i.rep_full_name, i.rep_position, i.rep_email, i.rep_phone
     FROM public.tenants t
     JOIN public.institutions i ON i.tenant_id = t.id
     WHERE t.id = $1`,
    [tenantId]
  );
  if (instRes.rows.length === 0) {
    throw httpError(404, 'TENANT_INSTITUTION_NOT_FOUND', 'Verified institution record not found for this tenant.');
  }
  const inst = instRes.rows[0];
  const catCode = String(categoryCode || 'AUTOMOTIVE_FLEET').toUpperCase();
  const catValid = await query('SELECT code FROM public.institution_categories WHERE code = $1', [catCode]);
  const finalCat = catValid.rows.length > 0 ? catCode : 'OTHER';

  const ins = await query(
    `INSERT INTO public.institution_profiles
      (profile_uid, tenant_id, institution_name, category_code, institution_type, ownership_classification,
       authorization_status, country, region_or_state, district_or_area, physical_address,
       official_email, official_phone, website, registration_number, tax_or_license_number,
       authorized_rep_name, authorized_rep_role, authorized_rep_email, authorized_rep_phone,
       is_verified, verified_at, verified_by_developer_id, restricted_access_tier, record_source)
     VALUES ($1,$2,$3,$4,$5,'Private','VERIFIED',$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,TRUE,COALESCE($19, NOW()),$20,$21,'APPLICATION')
     RETURNING *`,
    [
      generateProfileUid(),
      tenantId,
      inst.institution_name || inst.name,
      finalCat,
      inst.institution_type || finalCat,
      inst.country,
      inst.region,
      inst.city,
      inst.physical_address,
      inst.official_email.toLowerCase(),
      inst.official_phone,
      inst.website || null,
      inst.registration_number || null,
      inst.tax_id_number || null,
      inst.rep_full_name,
      inst.rep_position,
      inst.rep_email.toLowerCase(),
      inst.rep_phone,
      inst.approved_at,
      inst.approved_by_developer_id,
      resolveRestrictedTier(finalCat)
    ]
  );
  return ins.rows[0];
}

async function requestAdditionalProductForInstitution(tenantId, user, payload) {
  const profile = await ensureVerifiedProfileForTenant(tenantId, payload.categoryCode || 'COMPANY');

  // Resolve product & check compatibility (override category only if profile category matches or product supports general orgs)
  const prodRes = await query(
    `SELECT * FROM public.gbs_products
     WHERE UPPER(product_code) = UPPER($1) AND availability_status = 'ACTIVE' AND is_configuration_complete = TRUE`,
    [payload.productCode]
  );
  if (prodRes.rows.length === 0) {
    throw httpError(404, 'GBS_PRODUCT_UNAVAILABLE', `GBS product '${payload.productCode}' is not active.`);
  }
  const product = prodRes.rows[0];

  // Check not already connected to this tenant
  const connRes = await query(
    'SELECT id, connection_status FROM public.tenant_product_connections WHERE tenant_id = $1 AND gbs_product_id = $2',
    [tenantId, product.id]
  );
  if (connRes.rows.length > 0 && connRes.rows[0].connection_status === 'ACTIVE') {
    throw httpError(409, 'PRODUCT_ALREADY_CONNECTED', `This institution is already connected to ${product.product_name}.`);
  }

  // Check no duplicate open application
  const openRes = await query(
    `SELECT reference_number, status FROM public.onboarding_applications
     WHERE institution_profile_id = $1 AND gbs_product_id = $2 AND status NOT IN ('REJECTED', 'CANCELLED')`,
    [profile.id, product.id]
  );
  if (openRes.rows.length > 0) {
    throw httpError(
      409,
      'DUPLICATE_PRODUCT_APPLICATION',
      `An open application (${openRes.rows[0].reference_number}) already exists for ${product.product_name}.`
    );
  }

  // Resolve published form template for the additional product (without forcing identity re-entry)
  const form = await resolveDynamicForm({
    productCode: product.product_code,
    categoryCode: payload.categoryCode || null,
    countryCode: payload.countryCode || 'GH'
  });

  const referenceNumber = generateReferenceNumber();
  const resumeToken = `GBS-RES-${crypto.randomBytes(18).toString('hex')}`;
  const resumeTokenHash = sha256Hex(resumeToken);
  const initialResponses = payload.responses && typeof payload.responses === 'object' ? payload.responses : {};
  const evaluation = evaluateConditionalForm({
    sections: form.sections,
    fields: form.fields,
    conditionalRules: form.conditionalRules,
    requiredDocuments: form.requiredDocuments,
    responses: initialResponses,
    uploadedDocCategories: []
  });

  const appRes = await query(
    `INSERT INTO public.onboarding_applications
      (reference_number, resume_token_hash, institution_profile_id, gbs_product_id, template_version_id,
       status, is_additional_product_request, applicant_email, applicant_phone, country_code,
       ownership_classification, selected_plan_code, selected_billing_cycle,
       terms_accepted, privacy_accepted, data_protection_consent, completion_percent,
       payment_required, provisioned_tenant_id, record_source)
     VALUES ($1,$2,$3,$4,$5,'IN_PROGRESS',TRUE,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,'APPLICATION')
     RETURNING *`,
    [
      referenceNumber,
      resumeTokenHash,
      profile.id,
      product.id,
      form.templateVersionId,
      user.email || profile.official_email,
      profile.official_phone,
      String(payload.countryCode || 'GH').toUpperCase(),
      profile.ownership_classification,
      payload.selectedPlanCode || 'PRO_ENGINEERING',
      payload.selectedBillingCycle || '4_MONTHS',
      Boolean(payload.termsAccepted),
      Boolean(payload.privacyAccepted),
      Boolean(payload.dataProtectionConsent),
      evaluation.completionPercent,
      Boolean(product.provisioning_config?.requirePaymentBeforeProvisioning),
      tenantId
    ]
  );
  const application = appRes.rows[0];

  const fieldSectionMap = new Map(form.fields.map((f) => [f.field_key, f.section_key]));
  for (const [fKey, fVal] of Object.entries(initialResponses)) {
    if (!fieldSectionMap.has(fKey)) continue;
    await query(
      `INSERT INTO public.application_responses (application_id, section_key, field_key, response_value, is_valid)
       VALUES ($1, $2, $3, $4, TRUE)
       ON CONFLICT (application_id, field_key) DO UPDATE SET response_value = EXCLUDED.response_value, updated_at = NOW()`,
      [application.id, fieldSectionMap.get(fKey), fKey, JSON.stringify(fVal)]
    );
  }

  await query(
    `INSERT INTO public.application_status_history
      (application_id, previous_status, new_status, changed_by_actor_type, changed_by_actor_id, reason)
     VALUES ($1, NULL, 'IN_PROGRESS', 'APPLICANT', $2, 'Additional GBS product request created reusing verified institutional profile')`,
    [application.id, user.id]
  );

  return {
    applicationId: application.id,
    referenceNumber,
    resumeToken,
    status: application.status,
    isAdditionalProductRequest: true,
    reusedVerifiedProfile: {
      id: profile.id,
      profileUid: profile.profile_uid,
      institutionName: profile.institution_name,
      isVerified: profile.is_verified
    },
    productCode: product.product_code,
    productName: product.product_name,
    form,
    evaluation
  };
}

async function listTenantProductsAndApplications(tenantId) {
  const [profileRes, connRes, appRes] = await Promise.all([
    query('SELECT * FROM public.institution_profiles WHERE tenant_id = $1 LIMIT 1', [tenantId]),
    query(
      `SELECT tpc.*, p.product_code, p.product_name, p.product_category, p.service_base_url
       FROM public.tenant_product_connections tpc
       JOIN public.gbs_products p ON p.id = tpc.gbs_product_id
       WHERE tpc.tenant_id = $1
       ORDER BY tpc.connected_at DESC`,
      [tenantId]
    ),
    query(
      `SELECT a.id, a.reference_number, a.status, a.is_additional_product_request, a.completion_percent,
              a.selected_plan_code, a.selected_billing_cycle, a.correction_notes, a.rejection_reason,
              a.submitted_at, a.approved_at, a.activated_at, a.created_at,
              p.product_code, p.product_name
       FROM public.onboarding_applications a
       JOIN public.gbs_products p ON p.id = a.gbs_product_id
       LEFT JOIN public.institution_profiles ip ON ip.id = a.institution_profile_id
       WHERE a.provisioned_tenant_id = $1 OR ip.tenant_id = $1
       ORDER BY a.created_at DESC`,
      [tenantId]
    )
  ]);

  return {
    institutionProfile: profileRes.rows[0] || null,
    productConnections: connRes.rows,
    applications: appRes.rows
  };
}

async function authorizeApplicantAccess(referenceNumber, resumeToken) {
  const appRes = await query(
    `SELECT a.*, ip.institution_name, ip.category_code, ip.institution_type, ip.ownership_classification AS profile_ownership,
            ip.country, ip.region_or_state, ip.district_or_area, ip.physical_address,
            ip.official_email, ip.official_phone, ip.website, ip.registration_number, ip.tax_or_license_number,
            ip.authorized_rep_name, ip.authorized_rep_role, ip.authorized_rep_email, ip.authorized_rep_phone,
            ip.is_verified AS profile_verified, ip.restricted_access_tier,
            p.product_code, p.product_name
     FROM public.onboarding_applications a
     JOIN public.institution_profiles ip ON ip.id = a.institution_profile_id
     JOIN public.gbs_products p ON p.id = a.gbs_product_id
     WHERE UPPER(a.reference_number) = UPPER($1)`,
    [referenceNumber]
  );

  if (appRes.rows.length === 0) {
    throw httpError(404, 'APPLICATION_NOT_FOUND', 'Onboarding application reference number was not found.');
  }

  const appRow = appRes.rows[0];
  if (!timingSafeHashMatch(resumeToken, appRow.resume_token_hash)) {
    throw httpError(403, 'INVALID_RESUME_TOKEN', 'Invalid resume token. Unauthorized access to institutional applications is prohibited.');
  }

  return appRow;
}

async function getApplicationDetailForApplicant({ referenceNumber, resumeToken }) {
  const appRow = await authorizeApplicantAccess(referenceNumber, resumeToken);
  const [form, respRes, docRes, histRes] = await Promise.all([
    loadTemplateVersionBundle(appRow.template_version_id),
    query('SELECT section_key, field_key, response_value, is_valid, updated_at FROM public.application_responses WHERE application_id = $1', [appRow.id]),
    query(
      `SELECT id, document_category, document_name, original_filename, mime_type, file_size_bytes,
              sha256_checksum, malware_scan_status, expiry_date, verification_status, review_notes,
              version_number, uploaded_at
       FROM public.application_documents
       WHERE application_id = $1
       ORDER BY uploaded_at DESC`,
      [appRow.id]
    ),
    query(
      `SELECT previous_status, new_status, changed_by_actor_type, reason, created_at
       FROM public.application_status_history
       WHERE application_id = $1
       ORDER BY created_at DESC`,
      [appRow.id]
    )
  ]);

  const responses = {};
  for (const r of respRes.rows) {
    responses[r.field_key] = r.response_value;
  }

  const evaluation = evaluateConditionalForm({
    sections: form.sections,
    fields: form.fields,
    conditionalRules: form.conditionalRules,
    requiredDocuments: form.requiredDocuments,
    responses,
    uploadedDocCategories: docRes.rows.filter((d) => d.verification_status !== 'REJECTED').map((d) => d.document_category)
  });

  return {
    application: {
      id: appRow.id,
      referenceNumber: appRow.reference_number,
      status: appRow.status,
      isAdditionalProductRequest: Boolean(appRow.is_additional_product_request),
      productCode: appRow.product_code,
      productName: appRow.product_name,
      selectedPlanCode: appRow.selected_plan_code,
      selectedBillingCycle: appRow.selected_billing_cycle,
      termsAccepted: Boolean(appRow.terms_accepted),
      privacyAccepted: Boolean(appRow.privacy_accepted),
      dataProtectionConsent: Boolean(appRow.data_protection_consent),
      completionPercent: evaluation.completionPercent,
      correctionNotes: appRow.correction_notes,
      rejectionReason: appRow.rejection_reason,
      paymentRequired: Boolean(appRow.payment_required),
      paymentVerified: Boolean(appRow.payment_verified),
      provisionedTenantId: appRow.provisioned_tenant_id,
      submittedAt: appRow.submitted_at,
      approvedAt: appRow.approved_at,
      activatedAt: appRow.activated_at,
      createdAt: appRow.created_at,
      updatedAt: appRow.updated_at
    },
    institutionProfile: {
      id: appRow.institution_profile_id,
      institutionName: appRow.institution_name,
      categoryCode: appRow.category_code,
      institutionType: appRow.institution_type,
      ownershipClassification: appRow.profile_ownership,
      country: appRow.country,
      regionOrState: appRow.region_or_state,
      districtOrArea: appRow.district_or_area,
      physicalAddress: appRow.physical_address,
      officialEmail: appRow.official_email,
      officialPhone: appRow.official_phone,
      website: appRow.website,
      registrationNumber: appRow.registration_number,
      taxOrLicenseNumber: appRow.tax_or_license_number,
      authorizedRepName: appRow.authorized_rep_name,
      authorizedRepRole: appRow.authorized_rep_role,
      authorizedRepEmail: appRow.authorized_rep_email,
      authorizedRepPhone: appRow.authorized_rep_phone,
      isVerified: Boolean(appRow.profile_verified),
      restrictedAccessTier: appRow.restricted_access_tier
    },
    form,
    responses,
    documents: docRes.rows,
    statusHistory: histRes.rows,
    evaluation
  };
}

async function saveApplicationDraft({ referenceNumber, resumeToken, payload }) {
  if (payload.status && !['DRAFT', 'IN_PROGRESS'].includes(String(payload.status).toUpperCase())) {
    throw httpError(403, 'SELF_APPROVAL_PROHIBITED', 'Applicants cannot alter workflow status to approved or active states.');
  }

  const appRow = await authorizeApplicantAccess(referenceNumber, resumeToken);
  if (!['DRAFT', 'IN_PROGRESS', 'CORRECTION_REQUIRED'].includes(appRow.status)) {
    throw httpError(409, 'APPLICATION_LOCKED_FOR_EDITING', `Application in status '${appRow.status}' cannot be edited by the applicant.`);
  }

  const form = await loadTemplateVersionBundle(appRow.template_version_id);
  const fieldSectionMap = new Map(form.fields.map((f) => [f.field_key, f.section_key]));

  if (payload.responses && typeof payload.responses === 'object') {
    for (const [fKey, fVal] of Object.entries(payload.responses)) {
      if (!fieldSectionMap.has(fKey)) continue;
      await query(
        `INSERT INTO public.application_responses (application_id, section_key, field_key, response_value, is_valid, updated_at)
         VALUES ($1, $2, $3, $4, TRUE, NOW())
         ON CONFLICT (application_id, field_key) DO UPDATE SET response_value = EXCLUDED.response_value, updated_at = NOW()`,
        [appRow.id, fieldSectionMap.get(fKey), fKey, JSON.stringify(fVal)]
      );
    }
  }

  // Merge all saved responses & documents to compute fresh completionPercent
  const [allRespRes, allDocRes] = await Promise.all([
    query('SELECT field_key, response_value FROM public.application_responses WHERE application_id = $1', [appRow.id]),
    query("SELECT document_category FROM public.application_documents WHERE application_id = $1 AND verification_status <> 'REJECTED'", [appRow.id])
  ]);
  const responseMap = {};
  for (const r of allRespRes.rows) responseMap[r.field_key] = r.response_value;

  const evaluation = evaluateConditionalForm({
    sections: form.sections,
    fields: form.fields,
    conditionalRules: form.conditionalRules,
    requiredDocuments: form.requiredDocuments,
    responses: responseMap,
    uploadedDocCategories: allDocRes.rows.map((d) => d.document_category)
  });

  const nextStatus = appRow.status === 'DRAFT' ? 'IN_PROGRESS' : appRow.status;

  await query(
    `UPDATE public.onboarding_applications
     SET status = $2,
         selected_plan_code = COALESCE($3, selected_plan_code),
         selected_billing_cycle = COALESCE($4, selected_billing_cycle),
         terms_accepted = COALESCE($5, terms_accepted),
         privacy_accepted = COALESCE($6, privacy_accepted),
         data_protection_consent = COALESCE($7, data_protection_consent),
         completion_percent = $8,
         updated_at = NOW()
     WHERE id = $1`,
    [
      appRow.id,
      nextStatus,
      payload.selectedPlanCode || null,
      payload.selectedBillingCycle || null,
      typeof payload.termsAccepted === 'boolean' ? payload.termsAccepted : null,
      typeof payload.privacyAccepted === 'boolean' ? payload.privacyAccepted : null,
      typeof payload.dataProtectionConsent === 'boolean' ? payload.dataProtectionConsent : null,
      evaluation.completionPercent
    ]
  );

  await recordOnboardingNotification({
    applicationId: appRow.id,
    channel: 'IN_PORTAL',
    eventCode: 'APPLICATION_SAVED',
    recipient: appRow.applicant_email,
    subject: `Application Draft Saved (${appRow.reference_number})`,
    body: `Progress saved (${evaluation.completionPercent}% complete). Resume anytime using reference ${appRow.reference_number}.`
  });

  return {
    referenceNumber: appRow.reference_number,
    status: nextStatus,
    completionPercent: evaluation.completionPercent,
    responses: responseMap,
    evaluation
  };
}

async function uploadApplicationDocument({ referenceNumber, resumeToken, documentPayload }) {
  const appRow = await authorizeApplicantAccess(referenceNumber, resumeToken);
  if (!['DRAFT', 'IN_PROGRESS', 'CORRECTION_REQUIRED'].includes(appRow.status)) {
    throw httpError(409, 'APPLICATION_LOCKED_FOR_UPLOADS', `Cannot upload documents while application is in status '${appRow.status}'.`);
  }

  const doc = await storePrivateApplicationDocument({
    applicationId: appRow.id,
    documentCategory: documentPayload.documentCategory,
    documentName: documentPayload.documentName,
    originalFilename: documentPayload.originalFilename,
    mimeType: documentPayload.mimeType,
    contentBase64: documentPayload.contentBase64,
    expiryDate: documentPayload.expiryDate || null
  });

  return {
    referenceNumber: appRow.reference_number,
    document: doc
  };
}

async function issueApplicantSignedDocumentUrl({ referenceNumber, resumeToken, documentId }) {
  const appRow = await authorizeApplicantAccess(referenceNumber, resumeToken);
  const docRes = await query('SELECT id FROM public.application_documents WHERE id = $1 AND application_id = $2', [documentId, appRow.id]);
  if (docRes.rows.length === 0) {
    throw httpError(404, 'DOCUMENT_NOT_FOUND', 'Document does not belong to this application.');
  }
  const signed = signDocumentAccessToken({ documentId, applicationId: appRow.id, scope: 'APPLICANT', ttlSeconds: 600 });
  return {
    documentId,
    downloadPath: `/api/v1/onboarding/documents/download/${documentId}?token=${encodeURIComponent(signed.token)}`,
    expiresAt: signed.expiresAt
  };
}

async function submitApplication({ referenceNumber, resumeToken, payload = {} }) {
  const appRow = await authorizeApplicantAccess(referenceNumber, resumeToken);
  if (!['DRAFT', 'IN_PROGRESS', 'CORRECTION_REQUIRED'].includes(appRow.status)) {
    throw httpError(409, 'INVALID_SUBMISSION_STATE', `Application in status '${appRow.status}' cannot be submitted.`);
  }

  const termsAccepted = typeof payload.termsAccepted === 'boolean' ? payload.termsAccepted : Boolean(appRow.terms_accepted);
  const privacyAccepted = typeof payload.privacyAccepted === 'boolean' ? payload.privacyAccepted : Boolean(appRow.privacy_accepted);
  const dataProtectionConsent =
    typeof payload.dataProtectionConsent === 'boolean' ? payload.dataProtectionConsent : Boolean(appRow.data_protection_consent);

  if (!termsAccepted || !privacyAccepted || !dataProtectionConsent) {
    throw httpError(422, 'CONSENT_REQUIRED', 'You must accept Terms & Conditions, Privacy Policy, and Data Protection Consent before submitting.');
  }

  const form = await loadTemplateVersionBundle(appRow.template_version_id);
  const [respRes, docRes] = await Promise.all([
    query('SELECT field_key, response_value FROM public.application_responses WHERE application_id = $1', [appRow.id]),
    query("SELECT document_category FROM public.application_documents WHERE application_id = $1 AND verification_status <> 'REJECTED'", [appRow.id])
  ]);
  const responseMap = {};
  for (const r of respRes.rows) responseMap[r.field_key] = r.response_value;

  const evaluation = evaluateConditionalForm({
    sections: form.sections,
    fields: form.fields,
    conditionalRules: form.conditionalRules,
    requiredDocuments: form.requiredDocuments,
    responses: responseMap,
    uploadedDocCategories: docRes.rows.map((d) => d.document_category)
  });

  if (!evaluation.validForSubmission) {
    throw httpError(422, 'INCOMPLETE_APPLICATION', 'Application cannot be submitted until all required fields and supporting documents are complete.', {
      fieldErrors: evaluation.fieldErrors,
      missingDocuments: evaluation.missingDocuments
    });
  }

  let draftMeta = appRow.draft_metadata || {};
  if (payload.adminPassword) {
    const strength = validatePasswordStrength(payload.adminPassword);
    if (!strength.valid) {
      throw httpError(400, 'WEAK_PASSWORD', 'Administrator password does not meet security standards.', strength.issues);
    }
    const passwordHash = await hashPassword(payload.adminPassword);
    draftMeta = {
      ...draftMeta,
      pendingAdmin: {
        fullName: payload.administratorName || draftMeta.pendingAdmin?.fullName || appRow.authorized_rep_name,
        email: String(payload.administratorEmail || draftMeta.pendingAdmin?.email || appRow.authorized_rep_email || appRow.official_email).toLowerCase(),
        phone: payload.administratorPhone || draftMeta.pendingAdmin?.phone || appRow.authorized_rep_phone || appRow.official_phone,
        passwordHash
      }
    };
  }

  const isResubmission = appRow.status === 'CORRECTION_REQUIRED';
  const nextStatus = isResubmission ? 'RESUBMITTED' : 'SUBMITTED';

  await query(
    `UPDATE public.onboarding_applications
     SET status = $2,
         terms_accepted = TRUE,
         privacy_accepted = TRUE,
         data_protection_consent = TRUE,
         completion_percent = 100,
         submitted_at = COALESCE(submitted_at, NOW()),
         correction_notes = $3,
         draft_metadata = $4,
         updated_at = NOW()
     WHERE id = $1`,
    [appRow.id, nextStatus, isResubmission ? null : appRow.correction_notes, JSON.stringify(draftMeta)]
  );

  await query(
    `INSERT INTO public.application_status_history
      (application_id, previous_status, new_status, changed_by_actor_type, reason)
     VALUES ($1, $2, $3, 'APPLICANT', $4)`,
    [
      appRow.id,
      appRow.status,
      nextStatus,
      isResubmission
        ? 'Applicant addressed Developer correction requests and resubmitted application'
        : 'Applicant completed all required fields/documents and submitted application for Developer review'
    ]
  );

  await recordOnboardingNotification({
    applicationId: appRow.id,
    channel: 'IN_PORTAL',
    eventCode: isResubmission ? 'APPLICATION_RESUBMITTED' : 'APPLICATION_SUBMITTED',
    recipient: appRow.applicant_email,
    subject: `Application ${nextStatus} (${appRow.reference_number})`,
    body: `Your onboarding application ${appRow.reference_number} for ${appRow.product_name} is now ${nextStatus} and queued for GBS Developer verification.`
  });

  const io = getSocketServer();
  if (io) {
    io.of('/developer').emit('developer:onboarding-submitted', {
      applicationId: appRow.id,
      referenceNumber: appRow.reference_number,
      institutionName: appRow.institution_name,
      productCode: appRow.product_code,
      status: nextStatus,
      submittedAt: new Date().toISOString()
    });
  }

  return {
    applicationId: appRow.id,
    referenceNumber: appRow.reference_number,
    status: nextStatus,
    completionPercent: 100,
    submittedAt: new Date().toISOString(),
    message: isResubmission
      ? `Corrections submitted! Application ${appRow.reference_number} is back in GBS Developer review.`
      : `Application ${appRow.reference_number} submitted cleanly! Track progress anytime using your reference number and resume token.`
  };
}

async function cancelApplicationByApplicant({ referenceNumber, resumeToken, reason = 'Cancelled by applicant' }) {
  const appRow = await authorizeApplicantAccess(referenceNumber, resumeToken);
  if (!['DRAFT', 'IN_PROGRESS', 'CORRECTION_REQUIRED'].includes(appRow.status)) {
    throw httpError(409, 'CANNOT_CANCEL_IN_CURRENT_STATUS', `Application in status '${appRow.status}' cannot be cancelled directly by applicant.`);
  }

  await query("UPDATE public.onboarding_applications SET status = 'CANCELLED', updated_at = NOW() WHERE id = $1", [appRow.id]);
  await query(
    `INSERT INTO public.application_status_history
      (application_id, previous_status, new_status, changed_by_actor_type, reason)
     VALUES ($1, $2, 'CANCELLED', 'APPLICANT', $3)`,
    [appRow.id, appRow.status, reason]
  );

  return {
    referenceNumber: appRow.reference_number,
    status: 'CANCELLED'
  };
}

module.exports = {
  APPLICATION_STATUSES,
  VALID_STATUS_TRANSITIONS,
  listCategories,
  listProducts,
  loadTemplateVersionBundle,
  resolveDynamicForm,
  previewDynamicFormEvaluation,
  startApplication,
  requestAdditionalProductForInstitution,
  listTenantProductsAndApplications,
  getApplicationDetailForApplicant,
  saveApplicationDraft,
  uploadApplicationDocument,
  issueApplicantSignedDocumentUrl,
  submitApplication,
  cancelApplicationByApplicant,
  recordOnboardingNotification
};
