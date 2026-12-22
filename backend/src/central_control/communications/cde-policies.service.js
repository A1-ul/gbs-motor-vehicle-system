'use strict';

const crypto = require('crypto');
const { getPool, query } = require('../../config/database');
const devRepo = require('../../developer/developer.repository');
const { getSocketServer } = require('../../realtime/socket.server');

function httpError(statusCode, code, message, details = null) {
  const err = new Error(message);
  err.statusCode = statusCode;
  err.code = code;
  if (details) err.details = details;
  return err;
}

function generateUid(prefix) {
  const d = new Date();
  const stamp = `${d.getUTCFullYear()}${String(d.getUTCMonth() + 1).padStart(2, '0')}${String(d.getUTCDate()).padStart(2, '0')}`;
  return `${prefix}-${stamp}-${crypto.randomBytes(3).toString('hex').toUpperCase()}`;
}

async function resolveTargetTenants({ targetScope, targetSystemIds = [], targetTenantIds = [] }) {
  const scope = String(targetScope || '').toUpperCase();

  if (scope === 'ONE_TENANT' || scope === 'SELECTED_TENANTS') {
    const ids = Array.isArray(targetTenantIds) ? targetTenantIds.filter(Boolean) : [];
    if (ids.length === 0) {
      throw httpError(400, 'TARGET_TENANTS_REQUIRED', `targetTenantIds is required for scope ${scope}.`);
    }
    const res = await query('SELECT id, registered_system_id, tenant_code, organization_name, admin_email FROM cde_global_tenants WHERE id = ANY($1::uuid[])', [ids]);
    return res.rows;
  }

  if (scope === 'ONE_SYSTEM' || scope === 'MULTIPLE_SYSTEMS') {
    const sysCodes = (Array.isArray(targetSystemIds) ? targetSystemIds : []).map((s) => String(s).trim().toLowerCase()).filter(Boolean);
    if (sysCodes.length === 0) {
      throw httpError(400, 'TARGET_SYSTEMS_REQUIRED', `targetSystemIds is required for scope ${scope}.`);
    }
    const res = await query(
      `SELECT t.id, t.registered_system_id, t.tenant_code, t.organization_name, t.admin_email
       FROM cde_global_tenants t
       JOIN cde_registered_systems s ON s.id = t.registered_system_id
       WHERE s.system_id = ANY($1::text[])
         AND t.onboarding_status NOT IN ('REJECTED', 'DELETED')`,
      [sysCodes]
    );
    return res.rows;
  }

  if (scope === 'ALL_AUTHORIZED_TENANTS') {
    const res = await query(
      `SELECT id, registered_system_id, tenant_code, organization_name, admin_email
       FROM cde_global_tenants
       WHERE onboarding_status IN ('APPROVED_AWAITING_PAYMENT', 'ACTIVE', 'LOCKED', 'SUSPENDED', 'EXPIRED')`
    );
    return res.rows;
  }

  throw httpError(400, 'INVALID_TARGET_SCOPE', `Unsupported policy targetScope: ${scope}`);
}

async function publishCompanyPolicy(actor, payload, { ipAddress = null } = {}) {
  const targets = await resolveTargetTenants({
    targetScope: payload.targetScope,
    targetSystemIds: payload.targetSystemIds,
    targetTenantIds: payload.targetTenantIds
  });

  const policyUid = generateUid('POL');
  const pool = getPool();
  const client = await pool.connect();

  try {
    await client.query('BEGIN');

    const polIns = await client.query(
      `INSERT INTO cde_company_policies
        (policy_uid, version_number, category, title, body_text, issuing_developer_id,
         target_scope, target_system_ids, target_tenant_ids, requires_acknowledgement,
         effective_date, review_date, status, published_at)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,'PUBLISHED',NOW())
       RETURNING *`,
      [
        policyUid,
        Number(payload.versionNumber || 1),
        String(payload.category).toUpperCase(),
        payload.title.trim(),
        payload.bodyText.trim(),
        actor.id,
        String(payload.targetScope).toUpperCase(),
        JSON.stringify(payload.targetSystemIds || []),
        JSON.stringify(payload.targetTenantIds || []),
        payload.requiresAcknowledgement !== false,
        payload.effectiveDate ? new Date(payload.effectiveDate) : new Date(),
        payload.reviewDate ? new Date(payload.reviewDate) : null
      ]
    );
    const policy = polIns.rows[0];

    const deliveries = [];
    for (const t of targets) {
      const delIns = await client.query(
        `INSERT INTO cde_policy_deliveries (policy_id, global_tenant_id, registered_system_id, delivery_status)
         VALUES ($1,$2,$3,'DELIVERED')
         ON CONFLICT (policy_id, global_tenant_id) DO NOTHING
         RETURNING *`,
        [policy.id, t.id, t.registered_system_id]
      );
      if (delIns.rows[0]) {
        deliveries.push({ ...delIns.rows[0], tenantCode: t.tenant_code, organizationName: t.organization_name });
      }

      // Record in central communication history ledger
      await client.query(
        `INSERT INTO cde_central_notifications
          (notification_uid, category, severity, registered_system_id, global_tenant_id,
           recipient_email, subject, message_body, delivery_channel, delivery_status, sent_by, metadata_json)
         VALUES ($1,'DEVELOPER_COMMUNICATION','INFO',$2,$3,$4,$5,$6,'IN_APP_PORTAL','DELIVERED_IN_APP',$7,$8)`,
        [
          generateUid('NTF'),
          t.registered_system_id,
          t.id,
          t.admin_email,
          `[${policy.category}] ${policy.title}`,
          policy.body_text,
          actor.id,
          JSON.stringify({ policyUid, versionNumber: policy.version_number, requiresAcknowledgement: policy.requires_acknowledgement })
        ]
      );
    }

    await client.query('COMMIT');

    await devRepo.recordDeveloperLog({
      channel: 'AUDIT',
      action: 'CDE_COMPANY_POLICY_PUBLISHED',
      ipAddress,
      severity: 'INFO',
      metadata: {
        actorId: actor.id,
        policyUid,
        category: policy.category,
        targetScope: policy.target_scope,
        deliveredCount: deliveries.length
      }
    });

    const io = getSocketServer();
    if (io) {
      io.of('/developer').emit('developer:policy-published', {
        policyUid,
        category: policy.category,
        title: policy.title,
        deliveredCount: deliveries.length
      });
    }

    return { policy, deliveredCount: deliveries.length, deliveries };
  } catch (err) {
    await client.query('ROLLBACK');
    throw err;
  } finally {
    client.release();
  }
}

async function listPolicies({ category = null, status = null, targetScope = null } = {}) {
  const conds = [];
  const params = [];
  if (category) {
    params.push(String(category).toUpperCase());
    conds.push(`p.category = $${params.length}`);
  }
  if (status) {
    params.push(String(status).toUpperCase());
    conds.push(`p.status = $${params.length}`);
  }
  if (targetScope) {
    params.push(String(targetScope).toUpperCase());
    conds.push(`p.target_scope = $${params.length}`);
  }
  const where = conds.length > 0 ? `WHERE ${conds.join(' AND ')}` : '';
  const res = await query(
    `SELECT p.*,
            d.email AS issuing_developer_email,
            (SELECT COUNT(*)::int FROM cde_policy_deliveries pd WHERE pd.policy_id = p.id) AS total_deliveries,
            (SELECT COUNT(*)::int FROM cde_policy_deliveries pd WHERE pd.policy_id = p.id AND pd.delivery_status = 'ACKNOWLEDGED') AS acknowledged_count
     FROM cde_company_policies p
     JOIN cde_developer_identities d ON d.id = p.issuing_developer_id
     ${where}
     ORDER BY p.published_at DESC NULLS LAST, p.created_at DESC
     LIMIT 100`,
    params
  );
  return res.rows;
}

async function getPolicyDetail(policyIdOrUid) {
  const val = String(policyIdOrUid || '').trim();
  const isUuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(val);
  const pRes = await query(
    `SELECT p.*, d.email AS issuing_developer_email
     FROM cde_company_policies p
     JOIN cde_developer_identities d ON d.id = p.issuing_developer_id
     WHERE ${isUuid ? 'p.id = $1' : 'p.policy_uid = $1'}
     LIMIT 1`,
    [val]
  );
  if (pRes.rows.length === 0) throw httpError(404, 'COMPANY_POLICY_NOT_FOUND', 'Policy not found.');
  const policy = pRes.rows[0];

  const delRes = await query(
    `SELECT pd.*, t.tenant_code, t.organization_name, s.system_id
     FROM cde_policy_deliveries pd
     JOIN cde_global_tenants t ON t.id = pd.global_tenant_id
     JOIN cde_registered_systems s ON s.id = pd.registered_system_id
     WHERE pd.policy_id = $1
     ORDER BY pd.delivered_at DESC`,
    [policy.id]
  );

  return { policy, deliveries: delRes.rows };
}

async function acknowledgePolicyDelivery(policyIdOrUid, tenantIdOrCode, { acknowledgedByEmail, note = '' }, { ipAddress = null } = {}) {
  const { policy } = await getPolicyDetail(policyIdOrUid);
  const val = String(tenantIdOrCode || '').trim();
  const isUuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(val);

  const tRes = await query(
    isUuid
      ? 'SELECT id, tenant_code FROM cde_global_tenants WHERE id = $1 LIMIT 1'
      : 'SELECT id, tenant_code FROM cde_global_tenants WHERE UPPER(tenant_code) = UPPER($1) LIMIT 1',
    [val]
  );
  if (tRes.rows.length === 0) throw httpError(404, 'GLOBAL_TENANT_NOT_FOUND', 'Tenant not found.');

  const upd = await query(
    `UPDATE cde_policy_deliveries
     SET delivery_status = 'ACKNOWLEDGED',
         read_at = COALESCE(read_at, NOW()),
         acknowledged_at = NOW(),
         acknowledged_by_email = $3,
         acknowledgement_note = $4
     WHERE policy_id = $1 AND global_tenant_id = $2
     RETURNING *`,
    [policy.id, tRes.rows[0].id, acknowledgedByEmail.trim().toLowerCase(), note || 'Acknowledged by authorized tenant administrator']
  );
  if (upd.rowCount === 0) {
    throw httpError(404, 'POLICY_DELIVERY_NOT_FOUND', 'This policy was not delivered to the specified tenant.');
  }

  await devRepo.recordDeveloperLog({
    channel: 'AUDIT',
    action: 'CDE_COMPANY_POLICY_ACKNOWLEDGED',
    ipAddress,
    severity: 'INFO',
    metadata: { policyUid: policy.policy_uid, tenantCode: tRes.rows[0].tenant_code, acknowledgedByEmail }
  });

  return { delivery: upd.rows[0] };
}

async function listTenantPolicies(tenantCode) {
  const res = await query(
    `SELECT pd.delivery_status, pd.delivered_at, pd.acknowledged_at, pd.acknowledged_by_email,
            p.policy_uid, p.version_number, p.category, p.title, p.body_text,
            p.requires_acknowledgement, p.effective_date, p.review_date
     FROM cde_policy_deliveries pd
     JOIN cde_company_policies p ON p.id = pd.policy_id
     JOIN cde_global_tenants t ON t.id = pd.global_tenant_id
     WHERE UPPER(t.tenant_code) = UPPER($1)
     ORDER BY pd.delivered_at DESC`,
    [String(tenantCode || '').trim()]
  );
  return res.rows;
}

module.exports = {
  publishCompanyPolicy,
  listPolicies,
  getPolicyDetail,
  acknowledgePolicyDelivery,
  listTenantPolicies
};
