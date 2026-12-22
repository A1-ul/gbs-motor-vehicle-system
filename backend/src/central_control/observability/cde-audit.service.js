'use strict';

const crypto = require('crypto');
const { getPool, query } = require('../../config/database');
const { sha256Hex } = require('../../security/crypto.service');
const registryService = require('../registry/cde-registry.service');

const GENESIS_HASH = '0'.repeat(64);
const AUDIT_CHAIN_LOCK_KEY = 884216;

function stableStringify(val) {
  if (val === null || typeof val !== 'object') return JSON.stringify(val);
  if (Array.isArray(val)) return `[${val.map(stableStringify).join(',')}]`;
  const keys = Object.keys(val).sort();
  return `{${keys.map((k) => `${JSON.stringify(k)}:${stableStringify(val[k])}`).join(',')}}`;
}

function generateAuditUid() {
  const d = new Date();
  const stamp = `${d.getUTCFullYear()}${String(d.getUTCMonth() + 1).padStart(2, '0')}${String(d.getUTCDate()).padStart(2, '0')}`;
  return `AUD-${stamp}-${crypto.randomBytes(4).toString('hex').toUpperCase()}`;
}

function computeAuditEntryHash({
  auditUid,
  actorType,
  actorIdentityRef,
  registeredSystemId,
  globalTenantId,
  operation,
  previousState,
  newState,
  commandUid,
  approvalReference,
  result,
  securityContext,
  prevHash
}) {
  const canonical = stableStringify({
    auditUid,
    actorType,
    actorIdentityRef,
    registeredSystemId: registeredSystemId || null,
    globalTenantId: globalTenantId || null,
    operation,
    previousState: previousState || {},
    newState: newState || {},
    commandUid: commandUid || null,
    approvalReference: approvalReference || null,
    result: result || 'SUCCESS',
    securityContext: securityContext || {},
    prevHash
  });
  return sha256Hex(canonical);
}

/**
 * Appends a tamper-evident, SHA-256 hash-chained record into the append-only audit ledger.
 * Uses a PostgreSQL transaction-scoped advisory lock to guarantee strictly linear hash chaining
 * even under high concurrency. Database trigger blocks any UPDATE or DELETE on historical rows.
 */
async function appendImmutableAuditEntry({
  actorType = 'DEVELOPER',
  actorIdentityRef,
  systemId = null,
  tenantId = null,
  operation,
  previousState = {},
  newState = {},
  commandUid = null,
  approvalReference = null,
  result = 'SUCCESS',
  securityContext = {}
}) {
  const sys = systemId ? await registryService.findSystemByCodeOrId(systemId) : null;
  const auditUid = generateAuditUid();
  const pool = getPool();
  const client = await pool.connect();

  try {
    await client.query('BEGIN');
    await client.query('SELECT pg_advisory_xact_lock($1)', [AUDIT_CHAIN_LOCK_KEY]);

    const lastRes = await client.query(
      'SELECT entry_hash FROM cde_immutable_audit_ledger ORDER BY seq_no DESC LIMIT 1'
    );
    const prevHash = lastRes.rows[0]?.entry_hash || GENESIS_HASH;

    const entryHash = computeAuditEntryHash({
      auditUid,
      actorType: String(actorType).toUpperCase(),
      actorIdentityRef: String(actorIdentityRef || 'system'),
      registeredSystemId: sys?.id || null,
      globalTenantId: tenantId || null,
      operation: String(operation).toUpperCase(),
      previousState,
      newState,
      commandUid,
      approvalReference,
      result: String(result || 'SUCCESS').toUpperCase(),
      securityContext,
      prevHash
    });

    const ins = await client.query(
      `INSERT INTO cde_immutable_audit_ledger
        (audit_uid, actor_type, actor_identity_ref, registered_system_id, global_tenant_id,
         operation, previous_state, new_state, command_uid, approval_reference, result,
         security_context, prev_hash, entry_hash)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14)
       RETURNING *`,
      [
        auditUid,
        String(actorType).toUpperCase(),
        String(actorIdentityRef || 'system'),
        sys?.id || null,
        tenantId || null,
        String(operation).toUpperCase(),
        JSON.stringify(previousState || {}),
        JSON.stringify(newState || {}),
        commandUid || null,
        approvalReference || null,
        String(result || 'SUCCESS').toUpperCase(),
        JSON.stringify(securityContext || {}),
        prevHash,
        entryHash
      ]
    );

    await client.query('COMMIT');
    return { entry: ins.rows[0] };
  } catch (err) {
    await client.query('ROLLBACK');
    throw err;
  } finally {
    client.release();
  }
}

async function verifyAuditChainIntegrity() {
  const res = await query('SELECT * FROM cde_immutable_audit_ledger ORDER BY seq_no ASC');
  let expectedPrev = GENESIS_HASH;
  let verifiedCount = 0;

  for (const row of res.rows) {
    if (row.prev_hash !== expectedPrev) {
      return {
        intact: false,
        totalEntries: res.rows.length,
        verifiedCount,
        brokenAtSeq: Number(row.seq_no),
        brokenAuditUid: row.audit_uid,
        reason: 'PREV_HASH_CHAIN_DISCONTINUITY'
      };
    }

    const recomputed = computeAuditEntryHash({
      auditUid: row.audit_uid,
      actorType: row.actor_type,
      actorIdentityRef: row.actor_identity_ref,
      registeredSystemId: row.registered_system_id,
      globalTenantId: row.global_tenant_id,
      operation: row.operation,
      previousState: row.previous_state,
      newState: row.new_state,
      commandUid: row.command_uid,
      approvalReference: row.approval_reference,
      result: row.result,
      securityContext: row.security_context,
      prevHash: row.prev_hash
    });

    if (recomputed !== row.entry_hash) {
      return {
        intact: false,
        totalEntries: res.rows.length,
        verifiedCount,
        brokenAtSeq: Number(row.seq_no),
        brokenAuditUid: row.audit_uid,
        reason: 'ENTRY_HASH_TAMPER_DETECTED'
      };
    }

    expectedPrev = row.entry_hash;
    verifiedCount += 1;
  }

  return {
    intact: true,
    totalEntries: res.rows.length,
    verifiedCount,
    headHash: res.rows.length > 0 ? res.rows[res.rows.length - 1].entry_hash : GENESIS_HASH,
    genesisHash: GENESIS_HASH,
    verifiedAt: new Date().toISOString()
  };
}

async function listAuditEntries({ systemId = null, tenantId = null, operation = null, result = null, limit = 100 } = {}) {
  const conds = [];
  const params = [];
  if (systemId) {
    params.push(String(systemId).toLowerCase());
    conds.push(`s.system_id = $${params.length}`);
  }
  if (tenantId) {
    params.push(tenantId);
    conds.push(`a.global_tenant_id = $${params.length}`);
  }
  if (operation) {
    params.push(String(operation).toUpperCase());
    conds.push(`a.operation = $${params.length}`);
  }
  if (result) {
    params.push(String(result).toUpperCase());
    conds.push(`a.result = $${params.length}`);
  }
  const where = conds.length > 0 ? `WHERE ${conds.join(' AND ')}` : '';
  params.push(Math.min(500, Math.max(1, Number(limit || 100))));

  const res = await query(
    `SELECT a.*, s.system_id, s.system_name, t.tenant_code, t.organization_name
     FROM cde_immutable_audit_ledger a
     LEFT JOIN cde_registered_systems s ON s.id = a.registered_system_id
     LEFT JOIN cde_global_tenants t ON t.id = a.global_tenant_id
     ${where}
     ORDER BY a.seq_no DESC
     LIMIT $${params.length}`,
    params
  );
  return res.rows;
}

async function exportAuthorizedAuditReport(actor, { systemId = null, tenantId = null, countryRegulation = 'GHANA_DATA_PROTECTION_ACT_843' } = {}, { ipAddress = null } = {}) {
  const [integrity, entries] = await Promise.all([
    verifyAuditChainIntegrity(),
    listAuditEntries({ systemId, tenantId, limit: 500 })
  ]);

  const exportPayload = {
    exportedAt: new Date().toISOString(),
    exportedBy: { id: actor.id, email: actor.email, roleCode: actor.roleCode },
    regulatoryFramework: countryRegulation,
    chainIntegrity: integrity,
    recordCount: entries.length,
    entries
  };
  const exportSha256 = sha256Hex(stableStringify(exportPayload));

  // Record the export itself into the immutable ledger
  await appendImmutableAuditEntry({
    actorType: 'DEVELOPER',
    actorIdentityRef: actor.email,
    systemId,
    tenantId,
    operation: 'AUTHORIZED_AUDIT_EXPORT',
    newState: { recordCount: entries.length, exportSha256, regulatoryFramework: countryRegulation },
    result: 'SUCCESS',
    securityContext: { ipAddress, roleCode: actor.roleCode }
  });

  return {
    exportSha256,
    ...exportPayload
  };
}

module.exports = {
  GENESIS_HASH,
  appendImmutableAuditEntry,
  verifyAuditChainIntegrity,
  listAuditEntries,
  exportAuthorizedAuditReport
};
