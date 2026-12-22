'use strict';

const { query } = require('../config/database');
const { loadTemplateVersionBundle, recordOnboardingNotification } = require('./onboarding.service');
const { evaluateConditionalForm } = require('./conditional-logic.engine');
const { signDocumentAccessToken } = require('./document-vault.service');
const { getSocketServer } = require('../realtime/socket.server');

function httpError(statusCode, code, message, details = null) {
  const err = new Error(message);
  err.statusCode = statusCode;
  err.code = code;
  if (details) err.details = details;
  return err;
}

async function getOnboardingOverviewAndList({ status = null, productCode = null, categoryCode = null, search = null } = {}) {
  const [kpiRes, byProductRes, byCategoryRes, outstandingRes] = await Promise.all([
    query(`
      SELECT
        COUNT(*)::int AS total_applications,
        COUNT(*) FILTER (WHERE status IN ('SUBMITTED', 'RESUBMITTED'))::int AS new_applications,
        COUNT(*) FILTER (WHERE status IN ('UNDER_REVIEW', 'DOCUMENT_VERIFICATION', 'PENDING_APPROVAL'))::int AS under_review,
        COUNT(*) FILTER (WHERE status = 'CORRECTION_REQUIRED')::int AS correction_required,
        COUNT(*) FILTER (WHERE status = 'APPROVED')::int AS approved,
        COUNT(*) FILTER (WHERE status = 'REJECTED')::int AS rejected,
        COUNT(*) FILTER (WHERE status IN ('PAYMENT_PENDING', 'PAYMENT_VERIFICATION'))::int AS pending_payments,
        COUNT(*) FILTER (WHERE status = 'PAYMENT_CONFIRMED')::int AS confirmed_payments,
        COUNT(*) FILTER (WHERE status = 'PROVISIONING')::int AS provisioning,
        COUNT(*) FILTER (WHERE status = 'ACTIVE')::int AS active_tenants,
        COUNT(*) FILTER (WHERE status IN ('DRAFT', 'IN_PROGRESS'))::int AS drafts
      FROM public.onboarding_applications
    `),
    query(`
      SELECT p.product_code, p.product_name,
             COUNT(a.id)::int AS total_applications,
             COUNT(a.id) FILTER (WHERE a.status = 'ACTIVE')::int AS active_count,
             COUNT(a.id) FILTER (WHERE a.status IN ('SUBMITTED', 'RESUBMITTED', 'UNDER_REVIEW', 'DOCUMENT_VERIFICATION', 'PENDING_APPROVAL'))::int AS pending_review_count
      FROM public.gbs_products p
      LEFT JOIN public.onboarding_applications a ON a.gbs_product_id = p.id
      GROUP BY p.id, p.product_code, p.product_name
      ORDER BY total_applications DESC, p.product_name ASC
    `),
    query(`
      SELECT c.code AS category_code, c.display_name,
             COUNT(a.id)::int AS total_applications,
             COUNT(a.id) FILTER (WHERE a.status = 'ACTIVE')::int AS active_count
      FROM public.institution_categories c
      LEFT JOIN public.institution_profiles ip ON ip.category_code = c.code
      LEFT JOIN public.onboarding_applications a ON a.institution_profile_id = ip.id
      GROUP BY c.code, c.display_name
      ORDER BY total_applications DESC, c.display_name ASC
    `),
    query(`
      SELECT a.id, a.reference_number, a.status, ip.institution_name, p.product_code, a.submitted_at, a.updated_at
      FROM public.onboarding_applications a
      JOIN public.institution_profiles ip ON ip.id = a.institution_profile_id
      JOIN public.gbs_products p ON p.id = a.gbs_product_id
      WHERE a.status IN ('SUBMITTED', 'RESUBMITTED', 'UNDER_REVIEW', 'DOCUMENT_VERIFICATION', 'PAYMENT_VERIFICATION', 'PROVISIONING')
      ORDER BY COALESCE(a.submitted_at, a.updated_at) ASC
      LIMIT 25
    `)
  ]);

  const params = [];
  const where = [];
  if (status && status !== 'ALL') {
    params.push(String(status).toUpperCase());
    where.push(`a.status = $${params.length}`);
  }
  if (productCode && productCode !== 'ALL') {
    params.push(String(productCode).toUpperCase());
    where.push(`UPPER(p.product_code) = $${params.length}`);
  }
  if (categoryCode && categoryCode !== 'ALL') {
    params.push(String(categoryCode).toUpperCase());
    where.push(`UPPER(ip.category_code) = $${params.length}`);
  }
  if (search && String(search).trim()) {
    params.push(`%${String(search).trim().toLowerCase()}%`);
    where.push(`(LOWER(a.reference_number) LIKE $${params.length} OR LOWER(ip.institution_name) LIKE $${params.length} OR LOWER(a.applicant_email) LIKE $${params.length})`);
  }

  const listSql = `
    SELECT a.id, a.reference_number, a.status, a.is_additional_product_request, a.completion_percent,
           a.applicant_email, a.applicant_phone, a.selected_plan_code, a.selected_billing_cycle,
           a.payment_required, a.payment_verified, a.provisioned_tenant_id,
           a.submitted_at, a.approved_at, a.activated_at, a.created_at, a.updated_at,
           ip.institution_name, ip.category_code, ip.country, ip.ownership_classification, ip.is_verified AS profile_verified,
           p.product_code, p.product_name,
           (SELECT COUNT(*)::int FROM public.application_documents d WHERE d.application_id = a.id) AS document_count
    FROM public.onboarding_applications a
    JOIN public.institution_profiles ip ON ip.id = a.institution_profile_id
    JOIN public.gbs_products p ON p.id = a.gbs_product_id
    ${where.length > 0 ? `WHERE ${where.join(' AND ')}` : ''}
    ORDER BY a.updated_at DESC
    LIMIT 100
  `;
  const listRes = await query(listSql, params);

  return {
    kpis: kpiRes.rows[0],
    groupedByProduct: byProductRes.rows,
    groupedByCategory: byCategoryRes.rows,
    outstandingTasks: outstandingRes.rows,
    applications: listRes.rows
  };
}

async function getApplicationDetailForDeveloper(applicationId) {
  const appRes = await query(
    `SELECT a.*, ip.profile_uid, ip.institution_name, ip.category_code, ip.institution_type,
            ip.ownership_classification AS profile_ownership, ip.authorization_status,
            ip.country, ip.region_or_state, ip.district_or_area, ip.physical_address,
            ip.official_email, ip.official_phone, ip.website, ip.registration_number, ip.tax_or_license_number,
            ip.authorized_rep_name, ip.authorized_rep_role, ip.authorized_rep_email, ip.authorized_rep_phone,
            ip.is_verified AS profile_verified, ip.restricted_access_tier, ip.tenant_id AS existing_tenant_id,
            p.product_code, p.product_name, p.product_category, p.provisioning_config, p.subscription_config,
            t.tenant_code AS provisioned_tenant_code, t.tenant_uid AS provisioned_tenant_uid, t.status AS provisioned_tenant_status
     FROM public.onboarding_applications a
     JOIN public.institution_profiles ip ON ip.id = a.institution_profile_id
     JOIN public.gbs_products p ON p.id = a.gbs_product_id
     LEFT JOIN public.tenants t ON t.id = COALESCE(a.provisioned_tenant_id, ip.tenant_id)
     WHERE a.id = $1`,
    [applicationId]
  );

  if (appRes.rows.length === 0) {
    throw httpError(404, 'APPLICATION_NOT_FOUND', 'Onboarding application not found.');
  }
  const appRow = appRes.rows[0];

  const [form, respRes, docRes, revRes, histRes, verifRes, payRes, jobRes, connRes] = await Promise.all([
    loadTemplateVersionBundle(appRow.template_version_id),
    query('SELECT section_key, field_key, response_value, is_valid, updated_at FROM public.application_responses WHERE application_id = $1', [applicationId]),
    query(
      `SELECT id, document_category, document_name, original_filename, mime_type, file_size_bytes,
              sha256_checksum, malware_scan_status, expiry_date, verification_status,
              reviewing_officer_id, review_notes, version_number, uploaded_at, updated_at
       FROM public.application_documents
       WHERE application_id = $1
       ORDER BY uploaded_at DESC`,
      [applicationId]
    ),
    query('SELECT * FROM public.application_reviews WHERE application_id = $1 ORDER BY created_at DESC', [applicationId]),
    query('SELECT * FROM public.application_status_history WHERE application_id = $1 ORDER BY created_at DESC', [applicationId]),
    query('SELECT * FROM public.verification_records WHERE application_id = $1 ORDER BY created_at DESC', [applicationId]),
    query('SELECT * FROM public.payment_records WHERE application_id = $1 ORDER BY created_at DESC', [applicationId]),
    query('SELECT * FROM public.provisioning_jobs WHERE application_id = $1 ORDER BY created_at DESC', [applicationId]),
    query(
      `SELECT tpc.*, p.product_code, p.product_name
       FROM public.tenant_product_connections tpc
       JOIN public.gbs_products p ON p.id = tpc.gbs_product_id
       WHERE tpc.application_id = $1 OR tpc.institution_profile_id = $2
       ORDER BY tpc.connected_at DESC`,
      [applicationId, appRow.institution_profile_id]
    )
  ]);

  const responses = {};
  for (const r of respRes.rows) responses[r.field_key] = r.response_value;

  const evaluation = evaluateConditionalForm({
    sections: form.sections,
    fields: form.fields,
    conditionalRules: form.conditionalRules,
    requiredDocuments: form.requiredDocuments,
    responses,
    uploadedDocCategories: docRes.rows.filter((d) => d.verification_status !== 'REJECTED').map((d) => d.document_category)
  });

  // Never expose passwordHash in draft_metadata to UI
  const safeApplication = { ...appRow };
  if (safeApplication.draft_metadata && safeApplication.draft_metadata.pendingAdmin) {
    safeApplication.draft_metadata = {
      ...safeApplication.draft_metadata,
      pendingAdmin: {
        fullName: safeApplication.draft_metadata.pendingAdmin.fullName,
        email: safeApplication.draft_metadata.pendingAdmin.email,
        phone: safeApplication.draft_metadata.pendingAdmin.phone,
        hasPasswordConfigured: Boolean(safeApplication.draft_metadata.pendingAdmin.passwordHash)
      }
    };
  }
  delete safeApplication.resume_token_hash;

  return {
    application: safeApplication,
    form,
    responses,
    evaluation,
    documents: docRes.rows,
    reviews: revRes.rows,
    statusHistory: histRes.rows,
    verificationRecords: verifRes.rows,
    paymentRecords: payRes.rows,
    provisioningJobs: jobRes.rows,
    productConnections: connRes.rows
  };
}

async function issueDeveloperSignedDocumentUrl(applicationId, documentId, developerId) {
  const docRes = await query(
    'SELECT id FROM public.application_documents WHERE id = $1 AND application_id = $2',
    [documentId, applicationId]
  );
  if (docRes.rows.length === 0) {
    throw httpError(404, 'DOCUMENT_NOT_FOUND', 'Document not found for this application.');
  }
  const signed = signDocumentAccessToken({ documentId, applicationId, scope: `DEVELOPER:${developerId}`, ttlSeconds: 600 });
  return {
    documentId,
    downloadPath: `/api/v1/onboarding/documents/download/${documentId}?token=${encodeURIComponent(signed.token)}`,
    expiresAt: signed.expiresAt
  };
}

async function verifyApplicationDocument({ applicationId, documentId, developer, verificationStatus, reviewNotes = '' }) {
  const allowed = ['VERIFIED', 'REJECTED', 'CORRECTION_REQUIRED'];
  const nextVerif = String(verificationStatus || '').toUpperCase();
  if (!allowed.includes(nextVerif)) {
    throw httpError(400, 'INVALID_VERIFICATION_STATUS', `Document verificationStatus must be one of ${allowed.join(', ')}.`);
  }

  const docRes = await query(
    `UPDATE public.application_documents
     SET verification_status = $3,
         reviewing_officer_id = $4,
         review_notes = $5,
         updated_at = NOW()
     WHERE id = $1 AND application_id = $2
     RETURNING id, application_id, document_category, document_name, verification_status, review_notes, updated_at`,
    [documentId, applicationId, nextVerif, developer.id, reviewNotes]
  );
  if (docRes.rows.length === 0) {
    throw httpError(404, 'DOCUMENT_NOT_FOUND', 'Document not found for this application.');
  }

  const appRes = await query('SELECT institution_profile_id, reference_number, applicant_email, status FROM public.onboarding_applications WHERE id = $1', [applicationId]);
  const appRow = appRes.rows[0];

  await query(
    `INSERT INTO public.verification_records
      (application_id, institution_profile_id, verification_type, status, verified_by, evidence_summary, verified_at)
     VALUES ($1, $2, 'DOCUMENT', $3, $4, $5, NOW())`,
    [
      applicationId,
      appRow?.institution_profile_id || null,
      nextVerif === 'VERIFIED' ? 'VERIFIED' : 'REJECTED',
      developer.id,
      `Document ${docRes.rows[0].document_name} (${docRes.rows[0].document_category}) marked ${nextVerif}${reviewNotes ? `: ${reviewNotes}` : ''}`
    ]
  );

  await query(
    `INSERT INTO public.developer_audit_logs (developer_id, log_channel, action, severity, metadata)
     VALUES ($1, 'AUDIT', 'ONBOARDING_DOCUMENT_VERIFIED', 'INFO', $2)`,
    [developer.id, JSON.stringify({ applicationId, documentId, verificationStatus: nextVerif })]
  );

  if (appRow) {
    await recordOnboardingNotification({
      applicationId,
      channel: 'IN_PORTAL',
      eventCode: nextVerif === 'VERIFIED' ? 'DOCUMENTS_VERIFIED' : 'DOCUMENT_REVIEW_UPDATE',
      recipient: appRow.applicant_email,
      subject: `Document ${nextVerif} (${appRow.reference_number})`,
      body: `Document "${docRes.rows[0].document_name}" was marked ${nextVerif}.${reviewNotes ? ` Notes: ${reviewNotes}` : ''}`
    });
  }

  return { document: docRes.rows[0] };
}

async function reviewApplicationAction({ applicationId, developer, action, internalNotes = '', applicantFeedback = '', reason = '' }) {
  const act = String(action || '').toUpperCase();
  const appRes = await query(
    `SELECT a.*, p.product_name, p.provisioning_config
     FROM public.onboarding_applications a
     JOIN public.gbs_products p ON p.id = a.gbs_product_id
     WHERE a.id = $1`,
    [applicationId]
  );
  if (appRes.rows.length === 0) {
    throw httpError(404, 'APPLICATION_NOT_FOUND', 'Onboarding application not found.');
  }
  const appRow = appRes.rows[0];
  let nextStatus = appRow.status;
  let eventCode = 'APPLICATION_REVIEWED';
  let statusReason = reason || applicantFeedback || internalNotes || `Developer action: ${act}`;

  if (act === 'ADD_NOTE') {
    await query(
      `INSERT INTO public.application_reviews (application_id, reviewer_developer_id, action, internal_notes, applicant_feedback)
       VALUES ($1, $2, 'ADD_NOTE', $3, $4)`,
      [applicationId, developer.id, internalNotes || reason, applicantFeedback || null]
    );
    return { applicationId, referenceNumber: appRow.reference_number, status: appRow.status, noteRecorded: true };
  }

  if (act === 'START_REVIEW') {
    if (!['SUBMITTED', 'RESUBMITTED', 'UNDER_REVIEW'].includes(appRow.status)) {
      throw httpError(409, 'INVALID_STATUS_TRANSITION', `Cannot start review from status '${appRow.status}'.`);
    }
    nextStatus = 'UNDER_REVIEW';
    eventCode = 'APPLICATION_UNDER_REVIEW';
  } else if (act === 'START_DOCUMENT_VERIFICATION') {
    if (!['SUBMITTED', 'RESUBMITTED', 'UNDER_REVIEW'].includes(appRow.status)) {
      throw httpError(409, 'INVALID_STATUS_TRANSITION', `Cannot move to document verification from status '${appRow.status}'.`);
    }
    nextStatus = 'DOCUMENT_VERIFICATION';
    eventCode = 'DOCUMENT_VERIFICATION_STARTED';
  } else if (act === 'REQUEST_CORRECTIONS') {
    if (!['SUBMITTED', 'RESUBMITTED', 'UNDER_REVIEW', 'DOCUMENT_VERIFICATION', 'PENDING_APPROVAL'].includes(appRow.status)) {
      throw httpError(409, 'INVALID_STATUS_TRANSITION', `Cannot request corrections from status '${appRow.status}'.`);
    }
    const feedback = applicantFeedback || reason;
    if (!feedback || String(feedback).trim().length < 4) {
      throw httpError(400, 'CORRECTION_FEEDBACK_REQUIRED', 'Please provide clear correction instructions for the applicant.');
    }
    nextStatus = 'CORRECTION_REQUIRED';
    eventCode = 'CORRECTION_REQUESTED';
    statusReason = feedback;
    await query(
      `UPDATE public.onboarding_applications
       SET status = 'CORRECTION_REQUIRED', correction_notes = $2, updated_at = NOW()
       WHERE id = $1`,
      [applicationId, feedback]
    );
  } else if (act === 'APPROVE') {
    if (!['SUBMITTED', 'RESUBMITTED', 'UNDER_REVIEW', 'DOCUMENT_VERIFICATION', 'PENDING_APPROVAL'].includes(appRow.status)) {
      throw httpError(409, 'INVALID_STATUS_TRANSITION', `Cannot approve application from status '${appRow.status}'.`);
    }
    const paymentReq = Boolean(appRow.payment_required || appRow.provisioning_config?.requirePaymentBeforeProvisioning);
    nextStatus = paymentReq && !appRow.payment_verified ? 'PAYMENT_PENDING' : 'APPROVED';
    eventCode = nextStatus === 'PAYMENT_PENDING' ? 'PAYMENT_PENDING' : 'APPLICATION_APPROVED';
    await query(
      `UPDATE public.onboarding_applications
       SET status = $2, approved_by_developer_id = $3, approved_at = NOW(), updated_at = NOW()
       WHERE id = $1`,
      [applicationId, nextStatus, developer.id]
    );
    await query(
      `UPDATE public.institution_profiles
       SET is_verified = TRUE, verified_at = COALESCE(verified_at, NOW()), verified_by_developer_id = $2, updated_at = NOW()
       WHERE id = $1`,
      [appRow.institution_profile_id, developer.id]
    );
    await query(
      `INSERT INTO public.verification_records
        (application_id, institution_profile_id, verification_type, status, verified_by, evidence_summary, verified_at)
       VALUES ($1, $2, 'IDENTITY', 'VERIFIED', $3, $4, NOW())`,
      [applicationId, appRow.institution_profile_id, developer.id, `Developer approved institutional profile & onboarding application (${appRow.reference_number})`]
    );
  } else if (act === 'REJECT') {
    const rejReason = reason || applicantFeedback;
    if (!rejReason || String(rejReason).trim().length < 4) {
      throw httpError(400, 'REJECTION_REASON_REQUIRED', 'A recorded reason is required when rejecting an application.');
    }
    if (['ACTIVE', 'REJECTED', 'CANCELLED'].includes(appRow.status)) {
      throw httpError(409, 'INVALID_STATUS_TRANSITION', `Cannot reject application in status '${appRow.status}'.`);
    }
    nextStatus = 'REJECTED';
    eventCode = 'APPLICATION_REJECTED';
    statusReason = rejReason;
    await query(
      `UPDATE public.onboarding_applications
       SET status = 'REJECTED', rejection_reason = $2, updated_at = NOW()
       WHERE id = $1`,
      [applicationId, rejReason]
    );
  } else {
    throw httpError(400, 'UNSUPPORTED_REVIEW_ACTION', `Unsupported review action '${action}'.`);
  }

  if (['UNDER_REVIEW', 'DOCUMENT_VERIFICATION'].includes(nextStatus)) {
    await query('UPDATE public.onboarding_applications SET status = $2, updated_at = NOW() WHERE id = $1', [applicationId, nextStatus]);
  }

  await query(
    `INSERT INTO public.application_reviews (application_id, reviewer_developer_id, action, internal_notes, applicant_feedback, metadata)
     VALUES ($1, $2, $3, $4, $5, $6)`,
    [applicationId, developer.id, act, internalNotes || null, applicantFeedback || reason || null, JSON.stringify({ previousStatus: appRow.status, newStatus: nextStatus })]
  );

  await query(
    `INSERT INTO public.application_status_history
      (application_id, previous_status, new_status, changed_by_actor_type, changed_by_actor_id, reason)
     VALUES ($1, $2, $3, 'DEVELOPER', $4, $5)`,
    [applicationId, appRow.status, nextStatus, developer.id, statusReason]
  );

  await query(
    `INSERT INTO public.developer_audit_logs (developer_id, log_channel, action, severity, metadata)
     VALUES ($1, 'AUDIT', $2, 'INFO', $3)`,
    [developer.id, `ONBOARDING_${act}`, JSON.stringify({ applicationId, referenceNumber: appRow.reference_number, previousStatus: appRow.status, newStatus: nextStatus })]
  );

  await recordOnboardingNotification({
    applicationId,
    channel: 'IN_PORTAL',
    eventCode,
    recipient: appRow.applicant_email,
    subject: `Application ${nextStatus} (${appRow.reference_number})`,
    body: `${appRow.product_name} onboarding (${appRow.reference_number}) status changed from ${appRow.status} to ${nextStatus}. ${statusReason}`
  });

  const io = getSocketServer();
  if (io) {
    io.of('/developer').emit('developer:onboarding-updated', {
      applicationId,
      referenceNumber: appRow.reference_number,
      status: nextStatus
    });
  }

  return {
    applicationId,
    referenceNumber: appRow.reference_number,
    previousStatus: appRow.status,
    status: nextStatus,
    reason: statusReason
  };
}

/**
 * Payment Verification & Reconciliation (Section 10).
 * STRICT RULE: Never confirm payment solely from an unverified screenshot!
 */
async function confirmVerifiedOnboardingPayment({
  applicationId,
  developer,
  provider = 'manual_verified',
  paymentReference,
  amountUsd,
  currency = 'USD',
  billingCycle = '4_MONTHS',
  verificationNotes = '',
  screenshotOnly = false
}) {
  if (screenshotOnly) {
    throw httpError(
      422,
      'UNVERIFIED_SCREENSHOT_REJECTED',
      'Payment cannot be confirmed solely from an uploaded screenshot. Verify via payment gateway response or authorized bank/mobile money reconciliation reference.'
    );
  }
  if (!paymentReference || String(paymentReference).trim().length < 4) {
    throw httpError(400, 'PAYMENT_REFERENCE_REQUIRED', 'A verifiable gateway or bank reconciliation reference is required.');
  }

  const appRes = await query('SELECT * FROM public.onboarding_applications WHERE id = $1', [applicationId]);
  if (appRes.rows.length === 0) {
    throw httpError(404, 'APPLICATION_NOT_FOUND', 'Onboarding application not found.');
  }
  const appRow = appRes.rows[0];
  if (['REJECTED', 'CANCELLED'].includes(appRow.status)) {
    throw httpError(409, 'INVALID_APPLICATION_STATE', `Cannot verify payment for application in status '${appRow.status}'.`);
  }

  const payRes = await query(
    `INSERT INTO public.payment_records
      (application_id, tenant_id, provider, payment_reference, amount_usd, currency, billing_cycle,
       status, verified_by_developer_id, verification_notes, verified_at)
     VALUES ($1, $2, $3, $4, $5, $6, $7, 'VERIFIED', $8, $9, NOW())
     ON CONFLICT (payment_reference) DO UPDATE
       SET status = 'VERIFIED', verified_by_developer_id = EXCLUDED.verified_by_developer_id, verified_at = NOW()
     RETURNING *`,
    [
      applicationId,
      appRow.provisioned_tenant_id || null,
      provider,
      String(paymentReference).trim(),
      Number(amountUsd || 0),
      String(currency || 'USD').toUpperCase(),
      String(billingCycle || appRow.selected_billing_cycle || '4_MONTHS').toUpperCase(),
      developer.id,
      verificationNotes || 'Verified by GBS Developer reconciliation'
    ]
  );

  const nextStatus = appRow.status === 'ACTIVE' ? 'ACTIVE' : 'PAYMENT_CONFIRMED';
  await query(
    `UPDATE public.onboarding_applications
     SET payment_verified = TRUE,
         payment_reference = $2,
         selected_billing_cycle = $3,
         status = $4,
         updated_at = NOW()
     WHERE id = $1`,
    [applicationId, String(paymentReference).trim(), String(billingCycle || appRow.selected_billing_cycle || '4_MONTHS').toUpperCase(), nextStatus]
  );

  await query(
    `INSERT INTO public.verification_records
      (application_id, institution_profile_id, verification_type, status, verified_by, evidence_summary, verified_at)
     VALUES ($1, $2, 'PAYMENT', 'VERIFIED', $3, $4, NOW())`,
    [applicationId, appRow.institution_profile_id, developer.id, `Verified ${provider} payment ${paymentReference} (${amountUsd} ${currency})`]
  );

  await query(
    `INSERT INTO public.application_status_history
      (application_id, previous_status, new_status, changed_by_actor_type, changed_by_actor_id, reason)
     VALUES ($1, $2, $3, 'DEVELOPER', $4, $5)`,
    [applicationId, appRow.status, nextStatus, developer.id, `Payment verified (${provider}: ${paymentReference})`]
  );

  await recordOnboardingNotification({
    applicationId,
    channel: 'IN_PORTAL',
    eventCode: 'PAYMENT_CONFIRMED',
    recipient: appRow.applicant_email,
    subject: `Payment Verified (${appRow.reference_number})`,
    body: `Your payment (${paymentReference}) has been verified. Tenant provisioning is now cleared to proceed.`
  });

  return {
    applicationId,
    referenceNumber: appRow.reference_number,
    status: nextStatus,
    paymentVerified: true,
    paymentRecord: payRes.rows[0]
  };
}

module.exports = {
  getOnboardingOverviewAndList,
  getApplicationDetailForDeveloper,
  issueDeveloperSignedDocumentUrl,
  verifyApplicationDocument,
  reviewApplicationAction,
  confirmVerifiedOnboardingPayment
};
