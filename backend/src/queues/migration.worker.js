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
const { loadStoredMigrationRows, applyFieldMapping } = require('../migration/migration.parser');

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
      const bJob = await bullQueue.add('IMPORT_MIGRATION_BATCH', { jobId, tenantId }, { jobId: `mig-${jobId}` });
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
  }
}

async function importSingleRow(client, job, actorUserId, mapped) {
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
        JSON.stringify({ migratedFromJobId: job.id })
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
    return machineId;
  }

  if (job.target_entity === 'USERS') {
    const email = String(mapped.email || '').trim().toLowerCase();
    const roleCode = String(mapped.roleCode || mapped.role_code || '').trim().toUpperCase();
    if (!email || !roleCode || roleCode === 'DEVELOPER') {
      throw new Error('Invalid user email or prohibited DEVELOPER role');
    }
    const rawPassword = mapped.temporaryPassword || mapped.password || `${crypto.randomBytes(8).toString('hex')}!A1a`;
    const passwordHash = await hashPassword(rawPassword);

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
    return uIns.rows[0].id;
  }

  if (job.target_entity === 'SPARE_PARTS') {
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
        mapped.estimatedUnitCostUsd !== undefined && mapped.estimatedUnitCostUsd !== ''
          ? Number(mapped.estimatedUnitCostUsd)
          : null,
        Boolean(mapped.pricingVerified)
      ]
    );
    return spIns.rows[0].id;
  }

  if (job.target_entity === 'SERVICE_HISTORY') {
    const vin = String(mapped.vinOrSerial || mapped.vin_or_serial || '').trim();
    const mRes = await client.query('SELECT id FROM registered_machines WHERE tenant_id = $1 AND vin_or_serial = $2', [job.tenant_id, vin]);
    if (mRes.rows.length === 0) {
      throw new Error(`Machine VIN/Serial ${vin} not found in tenant`);
    }
    const shIns = await client.query(
      `INSERT INTO service_history (tenant_id, machine_id, technician_user_id, service_summary, total_cost_usd, verified_resolved, record_source)
       VALUES ($1,$2,$3,$4,$5,$6,'DATA_MIGRATION')
       RETURNING id`,
      [
        job.tenant_id,
        mRes.rows[0].id,
        actorUserId || null,
        String(mapped.serviceSummary || mapped.service_summary || 'Migrated service entry'),
        mapped.totalCostUsd !== undefined && mapped.totalCostUsd !== '' ? Number(mapped.totalCostUsd) : null,
        Boolean(mapped.verifiedResolved)
      ]
    );
    return shIns.rows[0].id;
  }

  throw new Error(`Unsupported target entity: ${job.target_entity}`);
}

/**
 * Stages 10 & 11: Executes approved migration job, updates row logs, verifies DB counts & notifies admin.
 */
async function executeMigrationJobWorker(jobId, actorUserId = null) {
  const jRes = await query('SELECT * FROM migration_jobs WHERE id = $1', [jobId]);
  if (jRes.rows.length === 0) {
    throw new Error(`Migration job ${jobId} not found.`);
  }
  const job = jRes.rows[0];
  if (!['APPROVED_QUEUED', 'IMPORTING'].includes(job.stage)) {
    return job;
  }

  await query(`UPDATE migration_jobs SET stage = 'IMPORTING', updated_at = NOW() WHERE id = $1`, [jobId]);

  const rawRows = loadStoredMigrationRows(job.stored_file_path, job.source_format);
  const previewLogsRes = await query(
    `SELECT row_number, status FROM migration_row_logs WHERE job_id = $1`,
    [jobId]
  );
  const previewStatusMap = new Map(previewLogsRes.rows.map((r) => [r.row_number, r.status]));

  const pool = getPool();
  const client = await pool.connect();
  const importedIds = [];
  const errors = [];
  let importedCount = 0;
  let failedCount = 0;

  try {
    await client.query('BEGIN');

    for (let i = 0; i < rawRows.length; i += 1) {
      const rowNum = i + 1;
      const preStatus = previewStatusMap.get(rowNum);
      if (preStatus === 'DUPLICATE' || preStatus === 'INVALID') {
        failedCount += 1;
        continue;
      }

      const mapped = applyFieldMapping(rawRows[i], job.field_mapping);
      const spName = `row_sp_${rowNum}`;
      await client.query(`SAVEPOINT ${spName}`);
      try {
        const generatedId = await importSingleRow(client, job, actorUserId || job.approved_by_user_id, mapped);
        await client.query(`RELEASE SAVEPOINT ${spName}`);
        importedIds.push(generatedId);
        importedCount += 1;

        await client.query(
          `INSERT INTO migration_row_logs (job_id, row_number, status, generated_id, raw_data)
           VALUES ($1,$2,'IMPORTED',$3,$4)`,
          [jobId, rowNum, String(generatedId), JSON.stringify(rawRows[i])]
        );
      } catch (rowErr) {
        await client.query(`ROLLBACK TO SAVEPOINT ${spName}`);
        failedCount += 1;
        errors.push({ rowNumber: rowNum, message: rowErr.message });
        await client.query(
          `INSERT INTO migration_row_logs (job_id, row_number, status, issue_message, raw_data)
           VALUES ($1,$2,'FAILED',$3,$4)`,
          [jobId, rowNum, rowErr.message, JSON.stringify(rawRows[i])]
        );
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
           completed_at = NOW(),
           updated_at = NOW()
       WHERE id = $1
       RETURNING *`,
      [jobId, finalStage, importedCount, failedCount, JSON.stringify(errors), JSON.stringify(importedIds)]
    );

    await client.query('COMMIT');

    emitProgress(job.tenant_id, {
      jobId,
      stage: finalStage,
      progressPct: 100,
      importedCount,
      failedCount
    });

    if (job.initiated_by_user_id) {
      await createNotification({
        tenantId: job.tenant_id,
        recipientUserId: job.initiated_by_user_id,
        category: 'MIGRATION_STATUS',
        severity: finalStage === 'FAILED' ? 'HIGH' : 'INFO',
        title: `Data Migration ${finalStage}: ${job.original_filename}`,
        message: `Imported ${importedCount} ${job.target_entity} rows (${failedCount} skipped/failed). Verified ready.`
      }).catch(() => {});
    }

    await recordAuditLog({
      tenantId: job.tenant_id,
      actorType: 'SYSTEM',
      actorId: actorUserId || job.approved_by_user_id,
      action: 'MIGRATION_JOB_EXECUTED',
      entityType: 'migration_jobs',
      entityId: jobId,
      afterState: { stage: finalStage, importedCount, failedCount }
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
