'use strict';

const crypto = require('crypto');
const { query } = require('../../config/database');
const devRepo = require('../../developer/developer.repository');
const registryService = require('../registry/cde-registry.service');

function httpError(statusCode, code, message, details = null) {
  const err = new Error(message);
  err.statusCode = statusCode;
  err.code = code;
  if (details) err.details = details;
  return err;
}

function roundMoney(n) {
  return Number((Math.round((Number(n) + Number.EPSILON) * 100) / 100).toFixed(2));
}

function generateUid(prefix) {
  const d = new Date();
  const stamp = `${d.getUTCFullYear()}${String(d.getUTCMonth() + 1).padStart(2, '0')}${String(d.getUTCDate()).padStart(2, '0')}`;
  return `${prefix}-${stamp}-${crypto.randomBytes(3).toString('hex').toUpperCase()}`;
}

function computeQuoteNumbers({ unitPrice, baseFee = 0, quantity = 1, discountPercent = 0, taxRatePercent = 0 }) {
  const qty = Math.max(1, Number(quantity || 1));
  const subtotal = roundMoney(Number(baseFee || 0) + Number(unitPrice || 0) * qty);
  const discPct = Math.min(100, Math.max(0, Number(discountPercent || 0)));
  const discountAmount = roundMoney(subtotal * (discPct / 100));
  const taxableBase = roundMoney(Math.max(0, subtotal - discountAmount));
  const taxPct = Math.min(100, Math.max(0, Number(taxRatePercent || 0)));
  const taxAmount = roundMoney(taxableBase * (taxPct / 100));
  const totalAmount = roundMoney(taxableBase + taxAmount);

  return {
    quantity: qty,
    unitPrice: roundMoney(unitPrice),
    baseFee: roundMoney(baseFee),
    subtotal,
    discountPercent: discPct,
    discountAmount,
    taxRatePercent: taxPct,
    taxAmount,
    totalAmount
  };
}

async function listPricingPlans({ systemId = null, status = null, tier = null, includeHistory = false } = {}) {
  const conds = [];
  const params = [];
  if (systemId) {
    params.push(String(systemId).trim().toLowerCase());
    conds.push(`s.system_id = $${params.length}`);
  }
  if (status) {
    params.push(String(status).trim().toUpperCase());
    conds.push(`p.status = $${params.length}`);
  } else if (!includeHistory) {
    conds.push("p.status IN ('APPROVED', 'PENDING_APPROVAL', 'DRAFT')");
  }
  if (tier) {
    params.push(String(tier).trim().toUpperCase());
    conds.push(`UPPER(p.institution_tier) = $${params.length}`);
  }
  const where = conds.length > 0 ? `WHERE ${conds.join(' AND ')}` : '';

  const res = await query(
    `SELECT p.*, s.system_id, s.system_name, s.product_category
     FROM cde_pricing_plans p
     JOIN cde_registered_systems s ON s.id = p.registered_system_id
     ${where}
     ORDER BY s.system_id ASC, p.plan_code ASC, p.version_number DESC`,
    params
  );
  return res.rows;
}

async function createPricingPlanVersion(actor, payload, { ipAddress = null } = {}) {
  const sys = await registryService.findSystemByCodeOrId(payload.systemId);
  if (!sys) {
    throw httpError(404, 'REGISTERED_SYSTEM_NOT_FOUND', `GBS system ${payload.systemId} not found.`);
  }

  const planCode = String(payload.planCode).trim().toUpperCase();
  const maxRes = await query(
    'SELECT COALESCE(MAX(version_number), 0)::int AS max_ver FROM cde_pricing_plans WHERE plan_code = $1',
    [planCode]
  );
  const nextVersion = (maxRes.rows[0]?.max_ver || 0) + 1;
  const initialStatus = payload.submitForApproval === false ? 'DRAFT' : 'PENDING_APPROVAL';

  const ins = await query(
    `INSERT INTO cde_pricing_plans
      (plan_code, version_number, registered_system_id, plan_name, institution_tier, pricing_model,
       currency, unit_price, base_fee, billing_cycle, tax_rate_percent, discount_rules_json,
       grace_period_days, effective_from, effective_to, status, created_by, notes)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18)
     RETURNING *`,
    [
      planCode,
      nextVersion,
      sys.id,
      payload.planName.trim(),
      String(payload.institutionTier || 'STANDARD').toUpperCase(),
      String(payload.pricingModel).toUpperCase(),
      String(payload.currency || 'GHS').toUpperCase(),
      roundMoney(payload.unitPrice ?? 0),
      roundMoney(payload.baseFee ?? 0),
      String(payload.billingCycle || 'MONTHLY').toUpperCase(),
      Number(payload.taxRatePercent ?? 0),
      JSON.stringify(payload.discountRules || []),
      Number(payload.gracePeriodDays ?? 14),
      payload.effectiveFrom ? new Date(payload.effectiveFrom) : new Date(),
      payload.effectiveTo ? new Date(payload.effectiveTo) : null,
      initialStatus,
      actor.id,
      payload.notes || null
    ]
  );

  await devRepo.recordDeveloperLog({
    channel: 'AUDIT',
    action: 'CDE_PRICING_VERSION_CREATED',
    ipAddress,
    severity: 'INFO',
    metadata: {
      actorId: actor.id,
      planId: ins.rows[0].id,
      planCode,
      versionNumber: nextVersion,
      unitPrice: ins.rows[0].unit_price,
      baseFee: ins.rows[0].base_fee,
      currency: ins.rows[0].currency
    }
  });

  return { plan: ins.rows[0] };
}

/**
 * Approves a versioned pricing plan.
 * Supersedes previous catalog versions for NEW agreements only;
 * NEVER silently mutates existing tenant contractual agreements (`cde_tenant_pricing_agreements`).
 */
async function approvePricingPlanVersion(actor, planId, { effectiveFrom = null } = {}, { ipAddress = null } = {}) {
  const existing = await query('SELECT * FROM cde_pricing_plans WHERE id = $1 LIMIT 1', [planId]);
  if (existing.rows.length === 0) {
    throw httpError(404, 'PRICING_PLAN_NOT_FOUND', 'Pricing plan version not found.');
  }
  const target = existing.rows[0];
  if (target.status === 'APPROVED') {
    return { plan: target, alreadyApproved: true };
  }

  // Mark prior approved version of the same plan_code as SUPERSEDED (historical record preserved)
  await query(
    `UPDATE cde_pricing_plans
     SET status = 'SUPERSEDED', effective_to = COALESCE(effective_to, NOW()), updated_at = NOW()
     WHERE plan_code = $1 AND status = 'APPROVED' AND id <> $2`,
    [target.plan_code, target.id]
  );

  const upd = await query(
    `UPDATE cde_pricing_plans
     SET status = 'APPROVED',
         effective_from = COALESCE($2, effective_from),
         approved_by = $3,
         approved_at = NOW(),
         updated_at = NOW()
     WHERE id = $1
     RETURNING *`,
    [target.id, effectiveFrom ? new Date(effectiveFrom) : null, actor.id]
  );

  await devRepo.recordDeveloperLog({
    channel: 'AUDIT',
    action: 'CDE_PRICING_VERSION_APPROVED',
    ipAddress,
    severity: 'HIGH',
    metadata: {
      actorId: actor.id,
      planId: target.id,
      planCode: target.plan_code,
      versionNumber: target.version_number,
      existingAgreementsUntouched: true
    }
  });

  return { plan: upd.rows[0], existingAgreementsUntouched: true };
}

async function calculatePricingQuote({ planIdOrCode, quantity = 1, discountPercent = 0 }) {
  const val = String(planIdOrCode || '').trim();
  const isUuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(val);
  const res = await query(
    isUuid
      ? 'SELECT p.*, s.system_id, s.system_name FROM cde_pricing_plans p JOIN cde_registered_systems s ON s.id = p.registered_system_id WHERE p.id = $1 LIMIT 1'
      : "SELECT p.*, s.system_id, s.system_name FROM cde_pricing_plans p JOIN cde_registered_systems s ON s.id = p.registered_system_id WHERE UPPER(p.plan_code) = UPPER($1) AND p.status = 'APPROVED' ORDER BY p.version_number DESC LIMIT 1",
    [val]
  );
  if (res.rows.length === 0) {
    throw httpError(404, 'PRICING_PLAN_NOT_FOUND', `Approved pricing plan (${planIdOrCode}) not found.`);
  }
  const plan = res.rows[0];
  const breakdown = computeQuoteNumbers({
    unitPrice: plan.unit_price,
    baseFee: plan.base_fee,
    quantity,
    discountPercent,
    taxRatePercent: plan.tax_rate_percent
  });

  return {
    plan: {
      id: plan.id,
      planCode: plan.plan_code,
      versionNumber: plan.version_number,
      planName: plan.plan_name,
      systemId: plan.system_id,
      institutionTier: plan.institution_tier,
      pricingModel: plan.pricing_model,
      billingCycle: plan.billing_cycle,
      currency: plan.currency,
      gracePeriodDays: plan.grace_period_days
    },
    quote: {
      ...breakdown,
      currency: plan.currency
    }
  };
}

async function createTenantAgreement(
  actor,
  { tenantId, planId, contractedQuantity = 1, agreedDiscountPercent = 0, renewalDays = 30 },
  { ipAddress = null } = {}
) {
  const tRes = await query('SELECT * FROM cde_global_tenants WHERE id = $1 LIMIT 1', [tenantId]);
  if (tRes.rows.length === 0) {
    throw httpError(404, 'GLOBAL_TENANT_NOT_FOUND', 'Global tenant not found.');
  }
  const tenant = tRes.rows[0];

  const pRes = await query('SELECT * FROM cde_pricing_plans WHERE id = $1 LIMIT 1', [planId]);
  if (pRes.rows.length === 0) {
    throw httpError(404, 'PRICING_PLAN_NOT_FOUND', 'Pricing plan not found.');
  }
  const plan = pRes.rows[0];
  if (plan.status !== 'APPROVED') {
    throw httpError(409, 'PRICING_PLAN_NOT_APPROVED', `Cannot bind tenant to pricing plan in status ${plan.status}. Approve plan first.`);
  }
  if (plan.registered_system_id !== tenant.registered_system_id) {
    throw httpError(409, 'PRICING_PLAN_SYSTEM_MISMATCH', 'Selected pricing plan belongs to a different GBS system than the target tenant.');
  }

  const agreementUid = generateUid('AGR');
  const days = Math.min(3650, Math.max(1, Number(renewalDays || (plan.billing_cycle === 'ANNUAL' ? 365 : 30))));
  const renewalDate = new Date(Date.now() + days * 24 * 60 * 60 * 1000);

  const ins = await query(
    `INSERT INTO cde_tenant_pricing_agreements
      (agreement_uid, global_tenant_id, registered_system_id, pricing_plan_id,
       plan_code_snapshot, plan_version_snapshot, pricing_model_snapshot, currency_snapshot,
       unit_price_snapshot, base_fee_snapshot, billing_cycle_snapshot, tax_rate_percent_snapshot,
       agreed_discount_percent, grace_period_days_snapshot, contracted_quantity,
       status, renewal_date, accepted_by_tenant_at, approved_by)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,'ACTIVE',$16,NOW(),$17)
     RETURNING *`,
    [
      agreementUid,
      tenant.id,
      tenant.registered_system_id,
      plan.id,
      plan.plan_code,
      plan.version_number,
      plan.pricing_model,
      plan.currency,
      plan.unit_price,
      plan.base_fee,
      plan.billing_cycle,
      plan.tax_rate_percent,
      Number(agreedDiscountPercent || 0),
      plan.grace_period_days,
      Math.max(1, Number(contractedQuantity || 1)),
      renewalDate,
      actor.id
    ]
  );

  await devRepo.recordDeveloperLog({
    channel: 'AUDIT',
    action: 'CDE_TENANT_PRICING_AGREEMENT_CREATED',
    ipAddress,
    severity: 'INFO',
    metadata: {
      actorId: actor.id,
      agreementUid,
      tenantCode: tenant.tenant_code,
      planCode: plan.plan_code,
      planVersion: plan.version_number,
      unitPriceSnapshot: plan.unit_price,
      currency: plan.currency
    }
  });

  return { agreement: ins.rows[0] };
}

async function listTenantAgreements({ tenantId = null, systemId = null } = {}) {
  const conds = [];
  const params = [];
  if (tenantId) {
    params.push(tenantId);
    conds.push(`a.global_tenant_id = $${params.length}`);
  }
  if (systemId) {
    params.push(String(systemId).toLowerCase());
    conds.push(`s.system_id = $${params.length}`);
  }
  const where = conds.length > 0 ? `WHERE ${conds.join(' AND ')}` : '';
  const res = await query(
    `SELECT a.*, t.tenant_code, t.organization_name, s.system_id, s.system_name
     FROM cde_tenant_pricing_agreements a
     JOIN cde_global_tenants t ON t.id = a.global_tenant_id
     JOIN cde_registered_systems s ON s.id = a.registered_system_id
     ${where}
     ORDER BY a.created_at DESC
     LIMIT 200`,
    params
  );
  return res.rows;
}

async function generateInvoiceForAgreement(actor, { agreementId, quantityOverride = null, dueDays = 14 }, { ipAddress = null } = {}) {
  const aRes = await query('SELECT * FROM cde_tenant_pricing_agreements WHERE id = $1 LIMIT 1', [agreementId]);
  if (aRes.rows.length === 0) {
    throw httpError(404, 'TENANT_AGREEMENT_NOT_FOUND', 'Tenant pricing agreement not found.');
  }
  const agr = aRes.rows[0];
  const qty = Math.max(1, Number(quantityOverride || agr.contracted_quantity || 1));

  // Strictly bill using the tenant's IMMUTABLE contractual snapshot (NEVER later catalog changes!)
  const calc = computeQuoteNumbers({
    unitPrice: agr.unit_price_snapshot,
    baseFee: agr.base_fee_snapshot,
    quantity: qty,
    discountPercent: agr.agreed_discount_percent,
    taxRatePercent: agr.tax_rate_percent_snapshot
  });

  const dueDate = new Date(Date.now() + Math.max(1, Number(dueDays || 14)) * 24 * 60 * 60 * 1000);
  const graceUntil = new Date(dueDate.getTime() + Number(agr.grace_period_days_snapshot || 14) * 24 * 60 * 60 * 1000);
  const invoiceNumber = generateUid('INV');

  const ins = await query(
    `INSERT INTO cde_global_invoices
      (invoice_number, agreement_id, global_tenant_id, registered_system_id, billing_cycle,
       quantity, unit_price, base_fee, subtotal, discount_amount, tax_amount,
       total_amount, amount_paid, outstanding_balance, currency, due_date, grace_until, status)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,0,$12,$13,$14,$15,'ISSUED')
     RETURNING *`,
    [
      invoiceNumber,
      agr.id,
      agr.global_tenant_id,
      agr.registered_system_id,
      agr.billing_cycle_snapshot,
      calc.quantity,
      calc.unitPrice,
      calc.baseFee,
      calc.subtotal,
      calc.discountAmount,
      calc.taxAmount,
      calc.totalAmount,
      agr.currency_snapshot,
      dueDate,
      graceUntil
    ]
  );

  await devRepo.recordDeveloperLog({
    channel: 'AUDIT',
    action: 'CDE_GLOBAL_INVOICE_ISSUED',
    ipAddress,
    severity: 'INFO',
    metadata: {
      actorId: actor.id,
      invoiceNumber,
      agreementUid: agr.agreement_uid,
      totalAmount: calc.totalAmount,
      currency: agr.currency_snapshot
    }
  });

  return { invoice: ins.rows[0], breakdown: calc };
}

async function listInvoices({ tenantId = null, systemId = null, status = null } = {}) {
  const conds = [];
  const params = [];
  if (tenantId) {
    params.push(tenantId);
    conds.push(`i.global_tenant_id = $${params.length}`);
  }
  if (systemId) {
    params.push(String(systemId).toLowerCase());
    conds.push(`s.system_id = $${params.length}`);
  }
  if (status) {
    params.push(String(status).toUpperCase());
    conds.push(`i.status = $${params.length}`);
  }
  const where = conds.length > 0 ? `WHERE ${conds.join(' AND ')}` : '';
  const res = await query(
    `SELECT i.*, t.tenant_code, t.organization_name, s.system_id, s.system_name
     FROM cde_global_invoices i
     JOIN cde_global_tenants t ON t.id = i.global_tenant_id
     JOIN cde_registered_systems s ON s.id = i.registered_system_id
     ${where}
     ORDER BY i.created_at DESC
     LIMIT 200`,
    params
  );
  return res.rows;
}

async function evaluateOverdueAndGracePeriods() {
  const graceUpd = await query(
    `UPDATE cde_global_invoices
     SET status = 'GRACE_PERIOD', updated_at = NOW()
     WHERE status IN ('ISSUED', 'PARTIALLY_PAID')
       AND due_date < NOW()
       AND grace_until >= NOW()
     RETURNING id, invoice_number, global_tenant_id`
  );

  const overdueUpd = await query(
    `UPDATE cde_global_invoices
     SET status = 'OVERDUE', updated_at = NOW()
     WHERE status IN ('ISSUED', 'PARTIALLY_PAID', 'GRACE_PERIOD')
       AND grace_until < NOW()
     RETURNING id, invoice_number, global_tenant_id`
  );

  return {
    enteredGracePeriod: graceUpd.rows,
    becameOverdue: overdueUpd.rows
  };
}

module.exports = {
  roundMoney,
  computeQuoteNumbers,
  listPricingPlans,
  createPricingPlanVersion,
  approvePricingPlanVersion,
  calculatePricingQuote,
  createTenantAgreement,
  listTenantAgreements,
  generateInvoiceForAgreement,
  listInvoices,
  evaluateOverdueAndGracePeriods
};
