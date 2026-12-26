'use strict';

const crypto = require('crypto');
const { Queue } = require('bullmq');
const { getPool, query } = require('../config/database');
const { config } = require('../config/env');
const { verifyRedisConnection } = require('../config/redis');
const { hashPassword } = require('../security/password.service');
const { enqueueJob, claimNextJob, completeJob, failJob } = require('../queues/queue.manager');
const { recordAuditLog } = require('../audit/audit.service');
const { createNotification } = require('../notifications/notification.service');
const { getSocketServer } = require('../realtime/socket.server');
const {
  ALLOWED_MIGRATION_ROLES,
  loadStoredMigrationRows,
  applyFieldMapping
} = require('../migration/migration.parser');

const MIGRATION_QUEUE_NAME = 'enterprise-data-migration';
let bullQueue = null;

async function dispatchMigrationJobToQueue(jobId, tenantId) {
  const redisStatus = await verifyRedisConnection();

  if (redisStatus.bullmqReady && config.redis.url) {
    try {
      if (!bullQueue) {
        bullQueue = new Queue(MIGRATION_QUEUE_NAME, {
          connection: { url: config.redis.url }
        });
      }
      const bJob = await bullQueue.add('IMPORT_MIGRATION_BATCH', { jobId, tenantId }, { jobId: `mig-${jobId}-${Date.now()}` });
      return { queueEngine: 'BULLMQ_REDIS', externalJobId: bJob.id };
    } catch (_) {
      // Fall through cleanly to PostgreSQL durable job queue
    }
  }

  const durable = await enqueueJob(MIGRATION_QUEUE_NAME, 'IMPORT_MIGRATION_BATCH', { jobId, tenantId });
  return {
    queueEngine: redisStatus.queueBackend || 'POSTGRESQL_DURABLE_QUEUE_FALLBACK',
    externalJobId: durable.id,
    bullmqRedisReady: Boolean(redisStatus.bullmqReady)
  };
}

function emitProgress(tenantId, payload) {
  const io = getSocketServer();
  if (io) {
    io.of('/telemetry').to(`tenant:${tenantId}`).emit('migration:progress', payload);
    try {
      io.of('/developer').emit('developer:migration-updated', { tenantId, ...payload });
    } catch (_) {}
  }
}

function deriveLegacySourceId(targetEntity, mapped, rowNum) {
  const explicit = String(mapped.legacySourceId || mapped.legacy_source_id || '').trim();
  if (explicit) return explicit;
  if (targetEntity === 'MACHINES') {
    const vin = String(mapped.vinOrSerial || mapped.vin_or_serial || '').trim();
    return vin ? `VIN:${vin}` : `ROW:${rowNum}`;
  }
  if (targetEntity === 'USERS') {
    const email = String(mapped.email || '').trim().toLowerCase();
    return email ? `EMAIL:${email}` : `ROW:${rowNum}`;
  }
  if (targetEntity === 'SPARE_PARTS') {
    const pn = String(mapped.partNumber || mapped.part_number || '').trim();
    return pn ? `PART:${pn}` : `ROW:${rowNum}`;
  }
  if (targetEntity === 'SERVICE_HISTORY') {
    const vin = String(mapped.vinOrSerial || mapped.vin_or_serial || '').trim();
    const dt = String(mapped.serviceDate || mapped.service_date || '').trim();
    return `SVC:${vin}:${dt || rowNum}:${rowNum}`;
  }
  return `ROW:${rowNum}`;
}

async function importSingleRow(client, job, actorUserId, mapped, rowNum) {
  const legacySourceId = deriveLegacySourceId(job.target_entity, mapped, rowNum);
  const recordCategory = job.record_category || 'ACTIVE';

  // Idempotency guard: if this tenant+entity+legacySourceId already migrated in crosswalk, skip cleanly!
  const cwExisting = await client.query(
    `SELECT gbs_record_id FROM migration_id_crosswalk
     WHERE tenant_id = $1 AND target_entity = $2 AND legacy_source_id = $3`,
    [job.tenant_id, job.target_entity, legacySourceId]
  );
  if (cwExisting.rows.length > 0) {
    return {
      generatedId: cwExisting.rows[0].gbs_record_id,
      legacySourceId,
      alreadyMigrated: true
    };
  }

  let generatedId = null;

  if (job.target_entity === 'MACHINES') {
    const vin = String(mapped.vinOrSerial || mapped.vin_or_serial || '').trim();
    const year = Number.parseInt(mapped.productionYear || mapped.production_year, 10);
    const genCode = String(mapped.generationCode || mapped.generation_code || '').trim();
    const genIdInput = mapped.generationId || mapped.generation_id || null;

    const genRes = genIdInput
      ? await client.query('SELECT * FROM machine_generations WHERE id = $1', [genIdInput])
      : await client.query('SELECT * FROM machine_generations WHERE generation_code = $1', [genCode]);

    if (genRes.rows.length === 0) {
      throw new Error(`Unknown generation: ${genCode || genIdInput}`);
    }
    const gen = genRes.rows[0];
    const endYear = gen.year_end || 2100;
    if (Number.isNaN(year) || year < gen.year_start || year > endYear) {
      throw new Error(`Year ${year} outside generation ${gen.generation_code} (${gen.year_start}-${gen.year_end || 'Present'})`);
    }

    const exists = await client.query('SELECT id FROM registered_machines WHERE tenant_id = $1 AND vin_or_serial = $2', [job.tenant_id, vin]);
    if (exists.rows.length > 0) {
      throw new Error(`Duplicate VIN/Serial ${vin}`);
    }

    const mIns = await client.query(
      `INSERT INTO registered_machines
        (tenant_id, model_id, generation_id, vin_or_serial, registration_plate, production_year,
         operating_hours, odometer_km, diagnostic_status, record_source, metadata)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,'NOT_SCANNED','DATA_MIGRATION',$9)
       RETURNING id`,
      [
        job.tenant_id,
        gen.model_id,
        gen.id,
        vin,
        mapped.registrationPlate || mapped.registration_plate || null,
        year,
        Number(mapped.operatingHours || mapped.operating_hours || 0),
        Number(mapped.odometerKm || mapped.odometer_km || 0),
        JSON.stringify({
          migratedFromJobId: job.id,
          migrationRefCode: job.migration_ref_code || null,
          recordCategory,
          legacySourceId
        })
      ]
    );
    const machineId = mIns.rows[0].id;

    // Auto-provision version-controlled Digital Machine Twin
    await client.query(
      `INSERT INTO digital_twins (tenant_id, machine_id, generation_id, component_states, active_fault_component_ids)
       VALUES ($1,$2,$3,'{}'::jsonb,'[]'::jsonb)
       ON CONFLICT (machine_id) DO NOTHING`,
      [job.tenant_id, machineId, gen.id]
    );
    generatedId = machineId;
  } else if (job.target_entity === 'USERS') {
    const email = String(mapped.email || '').trim().toLowerCase();
    const roleCode = String(mapped.roleCode || mapped.role_code || '').trim().toUpperCase();
    if (!email || !roleCode || roleCode === 'DEVELOPER' || !ALLOWED_MIGRATION_ROLES.includes(roleCode)) {
      throw new Error(`Invalid user email or prohibited/unsupported role (${roleCode || 'MISSING'})`);
    }
    // Always generate a secure hashed bootstrap password — plaintext legacy passwords are never stored.
    const secureBootstrapSecret = `${crypto.randomBytes(12).toString('hex')}!A1a`;
    const passwordHash = await hashPassword(secureBootstrapSecret);

    const uIns = await client.query(
      `INSERT INTO users
        (tenant_id, role_code, full_name, email, phone, password_hash, certification_ref,
         email_verified, approval_status, account_status, approved_by, approved_at, record_source)
       VALUES ($1,$2,$3,$4,$5,$6,$7,TRUE,'APPROVED','ACTIVE',$8,NOW(),'DATA_MIGRATION')
       RETURNING id`,
      [
        job.tenant_id,
        roleCode,
        String(mapped.fullName || mapped.full_name || '').trim(),
        email,
        mapped.phone || null,
        passwordHash,
        mapped.certificationRef || mapped.certification_ref || null,
        actorUserId || null
      ]
    );
    generatedId = uIns.rows[0].id;
  } else if (job.target_entity === 'SPARE_PARTS') {
    const spIns = await client.query(
      `INSERT INTO spare_parts_catalog
        (part_number, part_name, manufacturer_name, classification, estimated_unit_cost_usd, pricing_verified)
       VALUES ($1,$2,$3,$4,$5,$6)
       RETURNING id`,
      [
        String(mapped.partNumber || mapped.part_number || '').trim(),
        String(mapped.partName || mapped.part_name || '').trim(),
        String(mapped.manufacturerName || mapped.manufacturer_name || 'OEM').trim(),
        String(mapped.classification || 'APPROVED_REPLACEMENT').trim().toUpperCase(),
        mapped.estimatedUnitCostUsd !== undefined && mapped.estimatedUnitCostUsd !== '' && mapped.estimatedUnitCostUsd !== null
          ? Number(mapped.estimatedUnitCostUsd)
          : null,
        Boolean(mapped.pricingVerified)
      ]
    );
    generatedId = spIns.rows[0].id;
  } else if (job.target_entity === 'SERVICE_HISTORY') {
    const vin = String(mapped.vinOrSerial || mapped.vin_or_serial || '').trim();
    const mRes = await client.query('SELECT id FROM registered_machines WHERE tenant_id = $1 AND vin_or_serial = $2', [job.tenant_id, vin]);
    if (mRes.rows.length === 0) {
      throw new Error(`Orphan reference: Machine VIN/Serial ${vin} not found in tenant`);
    }
    const summaryPrefix = recordCategory === 'HISTORICAL' ? '[HISTORICAL] ' : '';
    const serviceDateSuffix = mapped.serviceDate ? ` (Historical Date: ${mapped.serviceDate})` : '';
    const summaryText = `${summaryPrefix}${String(mapped.serviceSummary || mapped.service_summary || 'Migrated service entry')}${serviceDateSuffix}`;

    const shIns = await client.query(
      `INSERT INTO service_history (tenant_id, machine_id, technician_user_id, service_summary, total_cost_usd, verified_resolved, record_source)
       VALUES ($1,$2,$3,$4,$5,$6,'DATA_MIGRATION')
       RETURNING id`,
      [
        job.tenant_id,
        mRes.rows[0].id,
        actorUserId || null,
        summaryText,
        mapped.totalCostUsd !== undefined && mapped.totalCostUsd !== '' && mapped.totalCostUsd !== null
          ? Number(mapped.totalCostUsd)
          : null,
        Boolean(mapped.verifiedResolved)
      ]
    );
    generatedId = shIns.rows[0].id;
  } else {
    throw new Error(`Unsupported target entity: ${job.target_entity}`);
  }

  // Record source-to-GBS ID crosswalk for traceability & safe idempotent retries
  await client.query(
    `INSERT INTO migration_id_crosswalk
      (tenant_id, project_id, job_id, target_entity, legacy_source_id, gbs_record_id, record_category, row_number)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8)
     ON CONFLICT (tenant_id, target_entity, legacy_source_id) DO NOTHING`,
    [
      job.tenant_id,
      job.project_id || null,
      job.id,
      job.target_entity,
      legacySourceId,
      String(generatedId),
      recordCategory,
      rowNum
    ]
  );

  return { generatedId, legacySourceId, alreadyMigrated: false };
}

/**
 * Executes approved (or retried) migration job with per-row savepoints, idempotent crosswalk tracking,
 * project status updates, and live progress telemetry.
 */
async function executeMigrationJobWorker(jobId, actorUserId = null, options = {}) {
  const jRes = await query('SELECT * FROM migration_jobs WHERE id = $1', [jobId]);
  if (jRes.rows.length === 0) {
    throw new Error(`Migration job ${jobId} not found.`);
  }
  const job = jRes.rows[0];
  if (!['APPROVED_QUEUED', 'IMPORTING'].includes(job.stage)) {
    return job;
  }

  await query(`UPDATE migration_jobs SET stage = 'IMPORTING', updated_at = NOW() WHERE id = $1`, [jobId]);
  if (job.project_id) {
    await query(
      `UPDATE migration_projects SET project_status = 'MIGRATION_IN_PROGRESS', updated_at = NOW() WHERE id = $1`,
      [job.project_id]
    ).catch(() => {});
  }

  const rawRows = loadStoredMigrationRows(job.stored_file_path, job.source_format);
  const previewLogsRes = await query(
    `SELECT row_number, status FROM migration_row_logs WHERE job_id = $1`,
    [jobId]
  );
  // Keep latest status per row so retries evaluate properly
  const previewStatusMap = new Map();
  for (const r of previewLogsRes.rows) {
    if (!previewStatusMap.has(r.row_number) || ['IMPORTED', 'DUPLICATE', 'INVALID'].includes(r.status)) {
      previewStatusMap.set(r.row_number, r.status);
    }
  }

  const existingImportedIds = Array.isArray(job.imported_record_ids) ? [...job.imported_record_ids] : [];
  const existingSet = new Set(existingImportedIds.map(String));

  const pool = getPool();
  const client = await pool.connect();
  const importedIds = [...existingImportedIds];
  const errors = [];
  let importedCount = Number(options.isRetry ? job.imported_count || 0 : 0);
  let failedCount = 0;
  let skippedIdempotentCount = 0;
  let lastCheckpointRow = Number(job.last_checkpoint_row || 0);

  try {
    await client.query('BEGIN');

    for (let i = 0; i < rawRows.length; i += 1) {
      const rowNum = i + 1;
      const preStatus = previewStatusMap.get(rowNum);
      if (preStatus === 'IMPORTED' && options.isRetry) {
        skippedIdempotentCount += 1;
        lastCheckpointRow = rowNum;
        continue;
      }
      if (!options.isRetry && (preStatus === 'DUPLICATE' || preStatus === 'INVALID')) {
        failedCount += 1;
        lastCheckpointRow = rowNum;
        continue;
      }

      const mapped = applyFieldMapping(rawRows[i], job.field_mapping, job.role_mapping);
      const spName = `row_sp_${rowNum}`;
      await client.query(`SAVEPOINT ${spName}`);
      try {
        const result = await importSingleRow(client, job, actorUserId || job.approved_by_user_id, mapped, rowNum);
        await client.query(`RELEASE SAVEPOINT ${spName}`);

        if (result.alreadyMigrated) {
          skippedIdempotentCount += 1;
        } else {
          if (!existingSet.has(String(result.generatedId))) {
            importedIds.push(result.generatedId);
            existingSet.add(String(result.generatedId));
          }
          importedCount += 1;
          await client.query(
            `INSERT INTO migration_row_logs (job_id, row_number, status, generated_id, raw_data)
             VALUES ($1,$2,'IMPORTED',$3,$4)`,
            [jobId, rowNum, String(result.generatedId), JSON.stringify(rawRows[i])]
          );
        }
        lastCheckpointRow = rowNum;
      } catch (rowErr) {
        await client.query(`ROLLBACK TO SAVEPOINT ${spName}`);
        failedCount += 1;
        errors.push({ rowNumber: rowNum, message: rowErr.message });
        await client.query(
          `INSERT INTO migration_row_logs (job_id, row_number, status, issue_message, raw_data)
           VALUES ($1,$2,'FAILED',$3,$4)`,
          [jobId, rowNum, rowErr.message, JSON.stringify(rawRows[i])]
        );
        lastCheckpointRow = rowNum;
      }
    }

    const finalStage = importedCount === 0 && failedCount > 0 ? 'FAILED' : 'COMPLETED_VERIFIED';
    const updRes = await client.query(
      `UPDATE migration_jobs
       SET stage = $2,
           imported_count = $3,
           failed_count = $4,
           progress_pct = 100,
           errors = $5,
           imported_record_ids = $6,
           last_checkpoint_row = $7,
           completed_at = NOW(),
           updated_at = NOW()
       WHERE id = $1
       RETURNING *`,
      [
        jobId,
        finalStage,
        importedCount,
        failedCount,
        JSON.stringify(errors),
        JSON.stringify(importedIds),
        lastCheckpointRow
      ]
    );

    if (job.project_id) {
      const nextProjStatus = finalStage === 'FAILED' ? 'VALIDATION_FAILED' : 'RECONCILIATION_IN_PROGRESS';
      await client.query(
        `UPDATE migration_projects SET project_status = $2, updated_at = NOW() WHERE id = $1`,
        [job.project_id, nextProjStatus]
      );
    }

    await client.query('COMMIT');

    emitProgress(job.tenant_id, {
      jobId,
      migrationRefCode: job.migration_ref_code,
      projectId: job.project_id,
      stage: finalStage,
      progressPct: 100,
      importedCount,
      failedCount,
      skippedIdempotentCount
    });

    if (job.initiated_by_user_id) {
      await createNotification({
        tenantId: job.tenant_id,
        recipientUserId: job.initiated_by_user_id,
        category: 'MIGRATION_STATUS',
        severity: finalStage === 'FAILED' ? 'HIGH' : 'INFO',
        title: `Data Migration ${finalStage}: ${job.original_filename}`,
        message: `Imported ${importedCount} ${job.target_entity} rows (${failedCount} skipped/failed). Ready for post-migration reconciliation.`
      }).catch(() => {});
    }

    await recordAuditLog({
      tenantId: job.tenant_id,
      actorType: 'SYSTEM',
      actorId: actorUserId || job.approved_by_user_id,
      action: options.isRetry ? 'MIGRATION_JOB_RETRIED_EXECUTED' : 'MIGRATION_JOB_EXECUTED',
      entityType: 'migration_jobs',
      entityId: jobId,
      afterState: { stage: finalStage, importedCount, failedCount, skippedIdempotentCount }
    });

    return updRes.rows[0];
  } catch (err) {
    await client.query('ROLLBACK');
    await query(
      `UPDATE migration_jobs SET stage = 'FAILED', errors = $2, updated_at = NOW() WHERE id = $1`,
      [jobId, JSON.stringify([{ message: err.message }])]
    );
    throw err;
  } finally {
    client.release();
  }
}

async function processNextDurableMigrationJob() {
  const claimed = await claimNextJob(MIGRATION_QUEUE_NAME);
  if (!claimed) return null;
  try {
    const result = await executeMigrationJobWorker(claimed.payload.jobId);
    await completeJob(claimed.id);
    return result;
  } catch (err) {
    await failJob(claimed.id, err.message);
    throw err;
  }
}

async function closeMigrationQueue() {
  if (bullQueue) {
    await bullQueue.close().catch(() => {});
    bullQueue = null;
  }
}

module.exports = {
  MIGRATION_QUEUE_NAME,
  dispatchMigrationJobToQueue,
  executeMigrationJobWorker,
  processNextDurableMigrationJob,
  closeMigrationQueue
};
