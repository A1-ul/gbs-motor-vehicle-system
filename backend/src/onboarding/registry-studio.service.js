'use strict';

const { getPool, query } = require('../config/database');
const { loadTemplateVersionBundle } = require('./onboarding.service');
const { SUPPORTED_FIELD_TYPES } = require('./conditional-logic.engine');

function httpError(statusCode, code, message, details = null) {
  const err = new Error(message);
  err.statusCode = statusCode;
  err.code = code;
  if (details) err.details = details;
  return err;
}

// -----------------------------------------------------------------------------
// GBS Product Registry Management (Add Future Products Without Code Changes)
// -----------------------------------------------------------------------------
async function listAllProductsForDeveloper() {
  const res = await query(`
    SELECT p.*,
           COALESCE(
             (SELECT json_agg(pic.category_code ORDER BY pic.is_primary DESC, pic.category_code ASC)
              FROM public.product_institution_compatibility pic WHERE pic.gbs_product_id = p.id),
             '[]'::json
           ) AS compatible_categories,
           (SELECT COUNT(*)::int FROM public.onboarding_templates t
            JOIN public.onboarding_template_versions v ON v.id = t.active_version_id
            WHERE t.gbs_product_id = p.id AND t.is_active = TRUE AND v.status = 'PUBLISHED') AS published_template_count,
           (SELECT COUNT(*)::int FROM public.onboarding_applications a WHERE a.gbs_product_id = p.id) AS total_applications,
           (SELECT COUNT(*)::int FROM public.tenant_product_connections tpc WHERE tpc.gbs_product_id = p.id AND tpc.connection_status = 'ACTIVE') AS active_connections
    FROM public.gbs_products p
    ORDER BY p.created_at DESC, p.product_name ASC
  `);
  return res.rows;
}

async function createGbsProduct(payload, developer) {
  const productCode = String(payload.productCode || '').trim().toUpperCase().replace(/[^A-Z0-9_]/g, '_');
  if (productCode.length < 3) {
    throw httpError(400, 'INVALID_PRODUCT_CODE', 'productCode must be at least 3 alphanumeric/underscore characters.');
  }

  const supportedCategories = Array.isArray(payload.supportedInstitutionTypes) && payload.supportedInstitutionTypes.length > 0
    ? payload.supportedInstitutionTypes.map((c) => String(c).toUpperCase())
    : ['COMPANY'];

  const pool = getPool();
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const ins = await client.query(
      `INSERT INTO public.gbs_products
        (product_code, product_name, description, product_category, current_version, availability_status,
         supported_institution_types, required_registration_info, required_documents, validation_rules,
         approval_requirements, provisioning_config, subscription_config, integration_capabilities,
         onboarding_instructions, service_base_url, is_configuration_complete)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17)
       RETURNING *`,
      [
        productCode,
        payload.productName,
        payload.description,
        payload.productCategory || 'ENTERPRISE',
        payload.currentVersion || '1.0.0',
        // New products start INACTIVE/UPCOMING until Developer completes template & explicitly activates (Section 2)
        payload.availabilityStatus && ['INACTIVE', 'UPCOMING'].includes(String(payload.availabilityStatus).toUpperCase())
          ? String(payload.availabilityStatus).toUpperCase()
          : 'INACTIVE',
        JSON.stringify(supportedCategories),
        JSON.stringify(payload.requiredRegistrationInfo || []),
        JSON.stringify(payload.requiredDocuments || []),
        JSON.stringify(payload.validationRules || {}),
        JSON.stringify(payload.approvalRequirements || { developerApprovalRequired: true, documentVerificationRequired: true }),
        JSON.stringify(payload.provisioningConfig || { defaultTrialDays: 90, autoProvisionDepartments: true, requirePaymentBeforeProvisioning: false }),
        JSON.stringify(payload.subscriptionConfig || { initialUsageMonths: 3, renewalPlans: ['4_MONTHS', '8_MONTHS', '12_MONTHS', 'LIFETIME'], baseMonthlyPriceUsd: 149 }),
        JSON.stringify(payload.integrationCapabilities || { ssoReady: true, apiWebhookReady: true, tenantIsolated: true }),
        payload.onboardingInstructions || '',
        payload.serviceBaseUrl || null,
        Boolean(payload.isConfigurationComplete)
      ]
    );
    const product = ins.rows[0];

    await client.query(
      `INSERT INTO public.product_versions (gbs_product_id, version_tag, release_notes, is_current)
       VALUES ($1, $2, 'Initial registration in GBS Product Registry', TRUE)
       ON CONFLICT (gbs_product_id, version_tag) DO NOTHING`,
      [product.id, product.current_version]
    );

    for (let i = 0; i < supportedCategories.length; i += 1) {
      const catCode = supportedCategories[i];
      const catExists = await client.query('SELECT code FROM public.institution_categories WHERE code = $1', [catCode]);
      if (catExists.rows.length > 0) {
        await client.query(
          `INSERT INTO public.product_institution_compatibility (gbs_product_id, category_code, is_primary)
           VALUES ($1, $2, $3)
           ON CONFLICT (gbs_product_id, category_code) DO NOTHING`,
          [product.id, catCode, i === 0]
        );
      }
    }

    await client.query(
      `INSERT INTO public.developer_audit_logs (developer_id, log_channel, action, severity, metadata)
       VALUES ($1, 'AUDIT', 'GBS_PRODUCT_REGISTERED', 'INFO', $2)`,
      [developer.id, JSON.stringify({ productId: product.id, productCode: product.product_code, productName: product.product_name })]
    );

    await client.query('COMMIT');
    return product;
  } catch (err) {
    await client.query('ROLLBACK');
    if (err.code === '23505') {
      throw httpError(409, 'PRODUCT_CODE_EXISTS', `GBS product code '${productCode}' already exists.`);
    }
    throw err;
  } finally {
    client.release();
  }
}

async function updateGbsProduct(productId, payload, developer) {
  const existing = await query('SELECT * FROM public.gbs_products WHERE id = $1', [productId]);
  if (existing.rows.length === 0) {
    throw httpError(404, 'GBS_PRODUCT_NOT_FOUND', 'GBS product not found.');
  }

  const upd = await query(
    `UPDATE public.gbs_products
     SET product_name = COALESCE($2, product_name),
         description = COALESCE($3, description),
         product_category = COALESCE($4, product_category),
         current_version = COALESCE($5, current_version),
         required_documents = COALESCE($6, required_documents),
         provisioning_config = COALESCE($7, provisioning_config),
         subscription_config = COALESCE($8, subscription_config),
         onboarding_instructions = COALESCE($9, onboarding_instructions),
         service_base_url = COALESCE($10, service_base_url),
         is_configuration_complete = COALESCE($11, is_configuration_complete),
         updated_at = NOW()
     WHERE id = $1
     RETURNING *`,
    [
      productId,
      payload.productName || null,
      payload.description || null,
      payload.productCategory || null,
      payload.currentVersion || null,
      payload.requiredDocuments ? JSON.stringify(payload.requiredDocuments) : null,
      payload.provisioningConfig ? JSON.stringify(payload.provisioningConfig) : null,
      payload.subscriptionConfig ? JSON.stringify(payload.subscriptionConfig) : null,
      payload.onboardingInstructions !== undefined ? payload.onboardingInstructions : null,
      payload.serviceBaseUrl !== undefined ? payload.serviceBaseUrl : null,
      typeof payload.isConfigurationComplete === 'boolean' ? payload.isConfigurationComplete : null
    ]
  );

  if (Array.isArray(payload.supportedInstitutionTypes) && payload.supportedInstitutionTypes.length > 0) {
    await query('DELETE FROM public.product_institution_compatibility WHERE gbs_product_id = $1', [productId]);
    for (let i = 0; i < payload.supportedInstitutionTypes.length; i += 1) {
      const catCode = String(payload.supportedInstitutionTypes[i]).toUpperCase();
      await query(
        `INSERT INTO public.product_institution_compatibility (gbs_product_id, category_code, is_primary)
         SELECT $1, code, $3 FROM public.institution_categories WHERE code = $2
         ON CONFLICT (gbs_product_id, category_code) DO NOTHING`,
        [productId, catCode, i === 0]
      );
    }
    await query('UPDATE public.gbs_products SET supported_institution_types = $2 WHERE id = $1', [
      productId,
      JSON.stringify(payload.supportedInstitutionTypes.map((c) => String(c).toUpperCase()))
    ]);
  }

  await query(
    `INSERT INTO public.developer_audit_logs (developer_id, log_channel, action, severity, metadata)
     VALUES ($1, 'AUDIT', 'GBS_PRODUCT_UPDATED', 'INFO', $2)`,
    [developer.id, JSON.stringify({ productId })]
  );

  return upd.rows[0];
}

async function setProductAvailability(productId, availabilityStatus, developer) {
  const nextStatus = String(availabilityStatus || 'ACTIVE').toUpperCase();
  if (!['ACTIVE', 'INACTIVE', 'UPCOMING', 'RETIRED'].includes(nextStatus)) {
    throw httpError(400, 'INVALID_AVAILABILITY_STATUS', 'Availability status must be ACTIVE, INACTIVE, UPCOMING, or RETIRED.');
  }

  const prodRes = await query('SELECT * FROM public.gbs_products WHERE id = $1', [productId]);
  if (prodRes.rows.length === 0) {
    throw httpError(404, 'GBS_PRODUCT_NOT_FOUND', 'GBS product not found.');
  }

  // Section 2 & 17 guard: a product becomes ACTIVE for institutional registration ONLY after a published template exists!
  if (nextStatus === 'ACTIVE') {
    const tplRes = await query(
      `SELECT t.id FROM public.onboarding_templates t
       JOIN public.onboarding_template_versions v ON v.id = t.active_version_id
       WHERE t.gbs_product_id = $1 AND t.is_active = TRUE AND v.status = 'PUBLISHED'
       LIMIT 1`,
      [productId]
    );
    if (tplRes.rows.length === 0) {
      throw httpError(
        422,
        'PUBLISHED_TEMPLATE_REQUIRED',
        'Cannot activate a GBS product for institutional registration until at least one onboarding form template version is published.'
      );
    }
  }

  const isActivating = nextStatus === 'ACTIVE';
  const upd = await query(
    `UPDATE public.gbs_products
     SET availability_status = $2,
         is_configuration_complete = CASE WHEN $3 THEN TRUE ELSE is_configuration_complete END,
         activated_by_developer_id = CASE WHEN $3 THEN $4 ELSE activated_by_developer_id END,
         activated_at = CASE WHEN $3 THEN NOW() ELSE activated_at END,
         updated_at = NOW()
     WHERE id = $1
     RETURNING *`,
    [productId, nextStatus, isActivating, developer.id]
  );

  await query(
    `INSERT INTO public.developer_audit_logs (developer_id, log_channel, action, severity, metadata)
     VALUES ($1, 'AUDIT', 'GBS_PRODUCT_AVAILABILITY_CHANGED', 'INFO', $2)`,
    [developer.id, JSON.stringify({ productId, availabilityStatus: nextStatus })]
  );

  return upd.rows[0];
}

// -----------------------------------------------------------------------------
// Versioned Form Template Studio (Create, Edit via New Version, Duplicate, Publish, Rollback)
// -----------------------------------------------------------------------------
async function listTemplatesForDeveloper() {
  const res = await query(`
    SELECT t.*, p.product_code, p.product_name,
           av.version_number AS active_version_number, av.status AS active_version_status, av.published_at,
           COALESCE(
             (SELECT json_agg(json_build_object(
               'id', v.id,
               'versionNumber', v.version_number,
               'status', v.status,
               'publishedAt', v.published_at,
               'createdAt', v.created_at,
               'fieldCount', (SELECT COUNT(*)::int FROM public.onboarding_fields f WHERE f.template_version_id = v.id)
             ) ORDER BY v.version_number DESC)
             FROM public.onboarding_template_versions v WHERE v.template_id = t.id),
             '[]'::json
           ) AS versions
    FROM public.onboarding_templates t
    JOIN public.gbs_products p ON p.id = t.gbs_product_id
    LEFT JOIN public.onboarding_template_versions av ON av.id = t.active_version_id
    ORDER BY t.updated_at DESC, t.template_name ASC
  `);
  return res.rows;
}

async function insertVersionStructure(client, { templateId, versionNumber, submissionInstructions, requiredDocuments, sections, conditionalRules, publishNow, developerId }) {
  const vStatus = publishNow ? 'PUBLISHED' : 'DRAFT';
  const vRes = await client.query(
    `INSERT INTO public.onboarding_template_versions
      (template_id, version_number, status, submission_instructions, required_documents, schema_snapshot, published_by_developer_id, published_at)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8)
     RETURNING *`,
    [
      templateId,
      versionNumber,
      vStatus,
      submissionInstructions || '',
      JSON.stringify(requiredDocuments || []),
      JSON.stringify({ sections: sections || [], conditionalRules: conditionalRules || [], requiredDocuments: requiredDocuments || [] }),
      publishNow ? developerId : null,
      publishNow ? new Date().toISOString() : null
    ]
  );
  const version = vRes.rows[0];

  for (let sIdx = 0; sIdx < (sections || []).length; sIdx += 1) {
    const sec = sections[sIdx];
    const sRes = await client.query(
      `INSERT INTO public.onboarding_sections
        (template_version_id, section_key, title, description, step_order, is_repeatable, repeat_label)
       VALUES ($1,$2,$3,$4,$5,$6,$7)
       RETURNING id`,
      [
        version.id,
        sec.sectionKey || sec.section_key || `section_${sIdx + 1}`,
        sec.title,
        sec.description || null,
        Number(sec.stepOrder ?? sec.step_order ?? sIdx + 1),
        Boolean(sec.isRepeatable ?? sec.is_repeatable),
        sec.repeatLabel || sec.repeat_label || null
      ]
    );
    const sectionId = sRes.rows[0].id;

    const fields = Array.isArray(sec.fields) ? sec.fields : [];
    for (let fIdx = 0; fIdx < fields.length; fIdx += 1) {
      const fld = fields[fIdx];
      const fType = String(fld.fieldType || fld.field_type || 'text').toLowerCase();
      if (!SUPPORTED_FIELD_TYPES.includes(fType)) {
        throw httpError(400, 'INVALID_FIELD_TYPE', `Unsupported field type '${fType}'.`);
      }
      await client.query(
        `INSERT INTO public.onboarding_fields
          (section_id, template_version_id, field_key, label, field_type, placeholder, help_text,
           is_required, field_order, options, validation_rules, sub_fields)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12)`,
        [
          sectionId,
          version.id,
          fld.fieldKey || fld.field_key,
          fld.label,
          fType,
          fld.placeholder || null,
          fld.helpText || fld.help_text || null,
          Boolean(fld.isRequired ?? fld.is_required),
          Number(fld.fieldOrder ?? fld.field_order ?? fIdx + 1),
          JSON.stringify(fld.options || []),
          JSON.stringify(fld.validationRules || fld.validation_rules || {}),
          JSON.stringify(fld.subFields || fld.sub_fields || [])
        ]
      );
    }
  }

  for (const rule of conditionalRules || []) {
    await client.query(
      `INSERT INTO public.onboarding_conditional_rules
        (template_version_id, rule_name, source_field_key, operator, expected_value, action_type, target_key)
       VALUES ($1,$2,$3,$4,$5,$6,$7)`,
      [
        version.id,
        rule.ruleName || rule.rule_name || 'Conditional Rule',
        rule.sourceFieldKey || rule.source_field_key,
        String(rule.operator || 'EQUALS').toUpperCase(),
        JSON.stringify(rule.expectedValue !== undefined ? rule.expectedValue : rule.expected_value),
        String(rule.actionType || rule.action_type || 'SHOW_SECTION').toUpperCase(),
        rule.targetKey || rule.target_key
      ]
    );
  }

  if (publishNow) {
    await client.query('UPDATE public.onboarding_templates SET active_version_id = $2, updated_at = NOW() WHERE id = $1', [templateId, version.id]);
  }

  return version;
}

async function createTemplateWithVersion(payload, developer) {
  const prodRes = await query(
    'SELECT id, product_code FROM public.gbs_products WHERE id::text = $1 OR UPPER(product_code) = UPPER($1)',
    [String(payload.gbsProductId || payload.productCode || '')]
  );
  if (prodRes.rows.length === 0) {
    throw httpError(404, 'GBS_PRODUCT_NOT_FOUND', 'Target GBS product was not found.');
  }
  const product = prodRes.rows[0];
  const templateCode = String(payload.templateCode || `TPL_${product.product_code}_${Date.now().toString().slice(-4)}`)
    .trim()
    .toUpperCase()
    .replace(/[^A-Z0-9_]/g, '_');

  const pool = getPool();
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const tIns = await client.query(
      `INSERT INTO public.onboarding_templates
        (template_code, template_name, gbs_product_id, category_code, country_code, description, is_active, created_by_developer_id)
       VALUES ($1,$2,$3,$4,$5,$6,TRUE,$7)
       RETURNING *`,
      [
        templateCode,
        payload.templateName,
        product.id,
        payload.categoryCode ? String(payload.categoryCode).toUpperCase() : null,
        payload.countryCode ? String(payload.countryCode).toUpperCase() : null,
        payload.description || payload.submissionInstructions || '',
        developer.id
      ]
    );
    const template = tIns.rows[0];

    const version = await insertVersionStructure(client, {
      templateId: template.id,
      versionNumber: 1,
      submissionInstructions: payload.submissionInstructions || '',
      requiredDocuments: payload.requiredDocuments || [],
      sections: payload.sections || [],
      conditionalRules: payload.conditionalRules || [],
      publishNow: Boolean(payload.publishNow),
      developerId: developer.id
    });

    await client.query(
      `INSERT INTO public.developer_audit_logs (developer_id, log_channel, action, severity, metadata)
       VALUES ($1, 'AUDIT', 'ONBOARDING_TEMPLATE_CREATED', 'INFO', $2)`,
      [developer.id, JSON.stringify({ templateId: template.id, templateCode, versionId: version.id, published: Boolean(payload.publishNow) })]
    );

    await client.query('COMMIT');
    const bundle = await loadTemplateVersionBundle(version.id);
    return { template, version, bundle };
  } catch (err) {
    await client.query('ROLLBACK');
    if (err.code === '23505') {
      throw httpError(409, 'TEMPLATE_CODE_EXISTS', `Template code '${templateCode}' already exists.`);
    }
    throw err;
  } finally {
    client.release();
  }
}

async function createNewTemplateVersion(templateId, payload, developer) {
  const tplRes = await query('SELECT * FROM public.onboarding_templates WHERE id = $1', [templateId]);
  if (tplRes.rows.length === 0) {
    throw httpError(404, 'TEMPLATE_NOT_FOUND', 'Onboarding template not found.');
  }

  const maxRes = await query('SELECT COALESCE(MAX(version_number), 0)::int AS max_v FROM public.onboarding_template_versions WHERE template_id = $1', [templateId]);
  const nextVersionNum = Number(maxRes.rows[0]?.max_v || 0) + 1;

  const pool = getPool();
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const version = await insertVersionStructure(client, {
      templateId,
      versionNumber: nextVersionNum,
      submissionInstructions: payload.submissionInstructions || '',
      requiredDocuments: payload.requiredDocuments || [],
      sections: payload.sections || [],
      conditionalRules: payload.conditionalRules || [],
      publishNow: Boolean(payload.publishNow),
      developerId: developer.id
    });

    await client.query(
      `INSERT INTO public.developer_audit_logs (developer_id, log_channel, action, severity, metadata)
       VALUES ($1, 'AUDIT', 'ONBOARDING_TEMPLATE_VERSION_CREATED', 'INFO', $2)`,
      [developer.id, JSON.stringify({ templateId, versionNumber: nextVersionNum, versionId: version.id, published: Boolean(payload.publishNow) })]
    );

    await client.query('COMMIT');
    const bundle = await loadTemplateVersionBundle(version.id);
    return { version, bundle };
  } catch (err) {
    await client.query('ROLLBACK');
    throw err;
  } finally {
    client.release();
  }
}

async function publishTemplateVersion(templateId, versionId, developer) {
  const vRes = await query(
    'SELECT * FROM public.onboarding_template_versions WHERE id = $1 AND template_id = $2',
    [versionId, templateId]
  );
  if (vRes.rows.length === 0) {
    throw httpError(404, 'TEMPLATE_VERSION_NOT_FOUND', 'Template version not found.');
  }

  await query(
    `UPDATE public.onboarding_template_versions
     SET status = 'PUBLISHED', published_by_developer_id = $2, published_at = COALESCE(published_at, NOW())
     WHERE id = $1`,
    [versionId, developer.id]
  );
  await query('UPDATE public.onboarding_templates SET active_version_id = $2, is_active = TRUE, updated_at = NOW() WHERE id = $1', [
    templateId,
    versionId
  ]);

  await query(
    `INSERT INTO public.developer_audit_logs (developer_id, log_channel, action, severity, metadata)
     VALUES ($1, 'AUDIT', 'ONBOARDING_TEMPLATE_PUBLISHED', 'INFO', $2)`,
    [developer.id, JSON.stringify({ templateId, versionId, versionNumber: vRes.rows[0].version_number })]
  );

  return loadTemplateVersionBundle(versionId);
}

async function rollbackTemplateVersion(templateId, targetVersionId, developer) {
  const vRes = await query(
    "SELECT * FROM public.onboarding_template_versions WHERE id = $1 AND template_id = $2 AND status = 'PUBLISHED'",
    [targetVersionId, templateId]
  );
  if (vRes.rows.length === 0) {
    throw httpError(404, 'ROLLBACK_VERSION_NOT_FOUND', 'Target rollback version must be a previously published version of this template.');
  }

  await query('UPDATE public.onboarding_templates SET active_version_id = $2, updated_at = NOW() WHERE id = $1', [
    templateId,
    targetVersionId
  ]);

  await query(
    `INSERT INTO public.developer_audit_logs (developer_id, log_channel, action, severity, metadata)
     VALUES ($1, 'AUDIT', 'ONBOARDING_TEMPLATE_ROLLED_BACK', 'INFO', $2)`,
    [developer.id, JSON.stringify({ templateId, rolledBackToVersionId: targetVersionId, versionNumber: vRes.rows[0].version_number })]
  );

  return {
    rolledBack: true,
    activeVersionId: targetVersionId,
    versionNumber: vRes.rows[0].version_number,
    bundle: await loadTemplateVersionBundle(targetVersionId)
  };
}

async function duplicateTemplate(templateId, payload, developer) {
  const tplRes = await query('SELECT * FROM public.onboarding_templates WHERE id = $1', [templateId]);
  if (tplRes.rows.length === 0 || !tplRes.rows[0].active_version_id) {
    throw httpError(404, 'TEMPLATE_NOT_FOUND', 'Source template or active version not found.');
  }
  const src = tplRes.rows[0];
  const srcBundle = await loadTemplateVersionBundle(src.active_version_id);

  // Rebuild structured sections with fields nested
  const sectionsWithFields = srcBundle.sections.map((s) => ({
    sectionKey: s.section_key,
    title: s.title,
    description: s.description,
    stepOrder: s.step_order,
    isRepeatable: s.is_repeatable,
    repeatLabel: s.repeat_label,
    fields: srcBundle.fields
      .filter((f) => f.section_id === s.id)
      .map((f) => ({
        fieldKey: f.field_key,
        label: f.label,
        fieldType: f.field_type,
        placeholder: f.placeholder,
        helpText: f.help_text,
        isRequired: f.is_required,
        fieldOrder: f.field_order,
        options: f.options,
        validationRules: f.validation_rules,
        subFields: f.sub_fields
      }))
  }));

  return createTemplateWithVersion(
    {
      templateCode: payload.templateCode || `${src.template_code}_COPY_${Date.now().toString().slice(-4)}`,
      templateName: payload.templateName || `${src.template_name} (Copy)`,
      gbsProductId: payload.gbsProductId || src.gbs_product_id,
      categoryCode: payload.categoryCode !== undefined ? payload.categoryCode : src.category_code,
      countryCode: payload.countryCode !== undefined ? payload.countryCode : src.country_code,
      submissionInstructions: srcBundle.submissionInstructions,
      requiredDocuments: srcBundle.requiredDocuments,
      sections: sectionsWithFields,
      conditionalRules: srcBundle.conditionalRules,
      publishNow: Boolean(payload.publishNow)
    },
    developer
  );
}

async function previewTemplateVersion(templateId, versionId = null) {
  let targetVersionId = versionId;
  if (!targetVersionId) {
    const tplRes = await query('SELECT active_version_id FROM public.onboarding_templates WHERE id = $1', [templateId]);
    if (tplRes.rows.length === 0 || !tplRes.rows[0].active_version_id) {
      throw httpError(404, 'TEMPLATE_NOT_FOUND', 'Template active version not found.');
    }
    targetVersionId = tplRes.rows[0].active_version_id;
  }
  return loadTemplateVersionBundle(targetVersionId);
}

module.exports = {
  listAllProductsForDeveloper,
  createGbsProduct,
  updateGbsProduct,
  setProductAvailability,
  listTemplatesForDeveloper,
  createTemplateWithVersion,
  createNewTemplateVersion,
  publishTemplateVersion,
  rollbackTemplateVersion,
  duplicateTemplate,
  previewTemplateVersion
};
