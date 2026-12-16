'use strict';

const { getPool, query } = require('../config/database');
const { UPLOAD_POLICY } = require('../../../storage/uploads/upload-policy');
const { recordAuditLog } = require('../audit/audit.service');
const { getQueueHealthSummary } = require('../queues/queue.manager');
const {
  dispatchMigrationJobToQueue,
  executeMigrationJobWorker
} = require('../queues/migration.worker');
const {
  parseMigrationSource,
  saveMigrationSourceFile,
  loadStoredMigrationRows,
  applyFieldMapping
} = require('./migration.parser');

function httpError(statusCode, code, message, details = null) {
  const err = new Error(message);
  err.statusCode = statusCode;
  err.code = code;
  if (details) err.details = details;
  return err;
}

/**
 * Stages 1 & 2: Parse Excel/CSV/JSON/SQL/API source & persist immutable job + file snapshot.
 */
async function createMigrationJob(tenantId, actor, { sourceFormat, targetEntity, templateId = null, originalFilename, fileBuffer = null, textContent = null, directRows = null }) {
  const parsedRows = parseMigrationSource({ sourceFormat, fileBuffer, textContent, directRows });
  if (!Array.isArray(parsedRows) || parsedRows.length === 0) {
    throw httpError(422, 'EMPTY_MIGRATION_SOURCE', 'Uploaded migration source contains zero data rows.');
  }

  let templateMapping = {};
  if (templateId) {
    const tRes = await query('SELECT * FROM migration_templates WHERE id = $1 AND tenant_id = $2', [templateId, tenantId]);
    if (tRes.rows.length === 0) throw httpError(404, 'TEMPLATE_NOT_FOUND', 'Migration template not found.');
    templateMapping = tRes.rows[0].field_mapping || {};
  }

  const jobIns = await query(
    `INSERT INTO migration_jobs
      (tenant_id, initiated_by_user_id, template_id, source_format, target_entity,
       original_filename, stored_file_path, stage, field_mapping, total_rows)
     VALUES ($1,$2,$3,$4,$5,$6,'PENDING','VALIDATED',$7,$8)
     RETURNING *`,
    [
      tenantId,
      actor.id,
      templateId,
      sourceFormat,
      targetEntity,
      originalFilename || `migration.${sourceFormat.toLowerCase()}`,
      JSON.stringify(templateMapping),
      parsedRows.length
    ]
  );

  const job = jobIns.rows[0];
  const storedPath = saveMigrationSourceFile({
    uploadRootDir: UPLOAD_POLICY.directory,
    tenantId,
    jobId: job.id,
    originalFilename: job.original_filename,
    fileBuffer,
    textContent,
    directRows: parsedRows
  });

  const upd = await query(
    `UPDATE migration_jobs SET stored_file_path = $2, updated_at = NOW() WHERE id = $1 RETURNING *`,
    [job.id, storedPath]
  );

  const detectedColumns = Object.keys(parsedRows[0] || {});

  await recordAuditLog({
    tenantId,
    actorType: 'USER',
    actorId: actor.id,
    actorRole: actor.roleCode,
    action: 'MIGRATION_JOB_CREATED',
    entityType: 'migration_jobs',
    entityId: job.id,
    afterState: { sourceFormat, targetEntity, totalRows: parsedRows.length, detectedColumns }
  });

  return {
    job: upd.rows[0],
    detectedColumns,
    sampleRows: parsedRows.slice(0, 5)
  };
}

/**
 * Stages 3 & 4: Schema mapping & reusable mapping template persistence.
 */
async function configureJobMapping(tenantId, actor, jobId, { fieldMapping, saveTemplateName = null }) {
  const jRes = await query('SELECT * FROM migration_jobs WHERE id = $1 AND tenant_id = $2', [jobId, tenantId]);
  if (jRes.rows.length === 0) throw httpError(404, 'MIGRATION_JOB_NOT_FOUND', 'Migration job not found.');
  const job = jRes.rows[0];
  if (['IMPORTING', 'COMPLETED_VERIFIED', 'ROLLED_BACK'].includes(job.stage)) {
    throw httpError(422, 'JOB_LOCKED', `Cannot remap a migration job already in ${job.stage} stage.`);
  }

  let templateId = job.template_id;
  if (saveTemplateName) {
    const tRes = await query(
      `INSERT INTO migration_templates (tenant_id, template_name, source_format, target_entity, field_mapping, created_by_user_id)
       VALUES ($1,$2,$3,$4,$5,$6)
       ON CONFLICT (tenant_id, template_name) DO UPDATE SET
         field_mapping = EXCLUDED.field_mapping
       RETURNING id`,
      [tenantId, saveTemplateName, job.source_format, job.target_entity, JSON.stringify(fieldMapping), actor.id]
    );
    templateId = tRes.rows[0].id;
  }

  const upd = await query(
    `UPDATE migration_jobs
     SET field_mapping = $2, template_id = $3, stage = 'MAPPED', updated_at = NOW()
     WHERE id = $1
     RETURNING *`,
    [jobId, JSON.stringify(fieldMapping), templateId]
  );

  return upd.rows[0];
}

/**
 * Stages 5, 6 & 7: Dry-run schema validation, duplicate detection & preview report (writes ZERO target rows).
 */
async function generateMigrationPreview(tenantId, jobId) {
  const jRes = await query('SELECT * FROM migration_jobs WHERE id = $1 AND tenant_id = $2', [jobId, tenantId]);
  if (jRes.rows.length === 0) throw httpError(404, 'MIGRATION_JOB_NOT_FOUND', 'Migration job not found.');
  const job = jRes.rows[0];

  const rawRows = loadStoredMigrationRows(job.stored_file_path, job.source_format);
  await query('DELETE FROM migration_row_logs WHERE job_id = $1', [jobId]);

  let existingKeys = new Set();
  if (job.target_entity === 'MACHINES') {
    const ex = await query('SELECT vin_or_serial FROM registered_machines WHERE tenant_id = $1', [tenantId]);
    existingKeys = new Set(ex.rows.map((r) => r.vin_or_serial.toLowerCase()));
  } else if (job.target_entity === 'USERS') {
    const ex = await query('SELECT LOWER(email) AS email FROM users WHERE tenant_id = $1', [tenantId]);
    existingKeys = new Set(ex.rows.map((r) => r.email));
  } else if (job.target_entity === 'SPARE_PARTS') {
    const ex = await query('SELECT LOWER(part_number) AS pn FROM spare_parts_catalog');
    existingKeys = new Set(ex.rows.map((r) => r.pn));
  }

  const seenInBatch = new Set();
  let validCount = 0;
  let duplicateCount = 0;
  let invalidCount = 0;
  const warnings = [];
  const rowLogs = [];

  for (let i = 0; i < rawRows.length; i += 1) {
    const rowNumber = i + 1;
    const mapped = applyFieldMapping(rawRows[i], job.field_mapping);
    let status = 'VALID';
    let issue = null;

    if (job.target_entity === 'MACHINES') {
      const vin = String(mapped.vinOrSerial || mapped.vin_or_serial || '').trim();
      const year = Number.parseInt(mapped.productionYear || mapped.production_year, 10);
      const genCode = String(mapped.generationCode || mapped.generation_code || '').trim();
      if (!vin || Number.isNaN(year) || !genCode) {
        status = 'INVALID';
        issue = 'Missing required vinOrSerial, productionYear, or generationCode.';
      } else if (existingKeys.has(vin.toLowerCase()) || seenInBatch.has(vin.toLowerCase())) {
        status = 'DUPLICATE';
        issue = `Duplicate VIN/Serial: ${vin}`;
      } else {
        const gRes = await query('SELECT year_start, year_end FROM machine_generations WHERE generation_code = $1', [genCode]);
        if (gRes.rows.length === 0) {
          status = 'INVALID';
          issue = `Unknown machine generation_code: ${genCode}`;
        } else {
          const endY = gRes.rows[0].year_end || 2100;
          if (year < gRes.rows[0].year_start || year > endY) {
            status = 'INVALID';
            issue = `Production year ${year} falls outside ${genCode} (${gRes.rows[0].year_start}-${endY}).`;
          } else {
            seenInBatch.add(vin.toLowerCase());
          }
        }
      }
    } else if (job.target_entity === 'USERS') {
      const email = String(mapped.email || '').trim().toLowerCase();
      const fullName = String(mapped.fullName || mapped.full_name || '').trim();
      const roleCode = String(mapped.roleCode || mapped.role_code || '').trim().toUpperCase();
      if (!email || !email.includes('@') || !fullName || !roleCode) {
        status = 'INVALID';
        issue = 'Missing valid email, fullName, or roleCode.';
      } else if (roleCode === 'DEVELOPER') {
        status = 'INVALID';
        issue = 'DEVELOPER accounts cannot be migrated into tenant users.';
      } else if (existingKeys.has(email) || seenInBatch.has(email)) {
        status = 'DUPLICATE';
        issue = `Duplicate user email: ${email}`;
      } else {
        seenInBatch.add(email);
      }
    } else if (job.target_entity === 'SPARE_PARTS') {
      const pn = String(mapped.partNumber || mapped.part_number || '').trim();
      const name = String(mapped.partName || mapped.part_name || '').trim();
      if (!pn || !name) {
        status = 'INVALID';
        issue = 'Missing partNumber or partName.';
      } else if (existingKeys.has(pn.toLowerCase()) || seenInBatch.has(pn.toLowerCase())) {
        status = 'DUPLICATE';
        issue = `Duplicate partNumber: ${pn}`;
      } else {
        seenInBatch.add(pn.toLowerCase());
      }
    } else if (job.target_entity === 'SERVICE_HISTORY') {
      const vin = String(mapped.vinOrSerial || mapped.vin_or_serial || '').trim();
      const summary = String(mapped.serviceSummary || mapped.service_summary || '').trim();
      if (!vin || !summary) {
        status = 'INVALID';
        issue = 'Missing vinOrSerial or serviceSummary.';
      }
    }

    if (status === 'VALID') validCount += 1;
    if (status === 'DUPLICATE') {
      duplicateCount += 1;
      warnings.push({ rowNumber, issue });
    }
    if (status === 'INVALID') {
      invalidCount += 1;
      warnings.push({ rowNumber, issue });
    }

    const logIns = await query(
      `INSERT INTO migration_row_logs (job_id, row_number, status, issue_message, raw_data)
       VALUES ($1,$2,$3,$4,$5)
       RETURNING *`,
      [jobId, rowNumber, status, issue, JSON.stringify(rawRows[i])]
    );
    rowLogs.push(logIns.rows[0]);
  }

  const upd = await query(
    `UPDATE migration_jobs
     SET stage = 'PREVIEW_READY',
         total_rows = $2,
         valid_rows = $3,
         duplicate_rows = $4,
         invalid_rows = $5,
         warnings = $6,
         updated_at = NOW()
     WHERE id = $1
     RETURNING *`,
    [jobId, rawRows.length, validCount, duplicateCount, invalidCount, JSON.stringify(warnings)]
  );

  return {
    job: upd.rows[0],
    previewSummary: {
      totalRows: rawRows.length,
      validRows: validCount,
      duplicateRows: duplicateCount,
      invalidRows: invalidCount
    },
    rowLogs
  };
}

/**
 * Stages 8, 9, 10 & 11: Human Approval -> Queue Dispatch -> Worker Execution -> Verified Result.
 */
async function approveAndExecuteMigrationJob(tenantId, actor, jobId, { executeImmediately = true } = {}) {
  const jRes = await query('SELECT * FROM migration_jobs WHERE id = $1 AND tenant_id = $2', [jobId, tenantId]);
  if (jRes.rows.length === 0) throw httpError(404, 'MIGRATION_JOB_NOT_FOUND', 'Migration job not found.');
  const job = jRes.rows[0];
  if (job.stage !== 'PREVIEW_READY') {
    throw httpError(422, 'PREVIEW_REQUIRED', 'Migration job must complete dry-run preview (PREVIEW_READY) before approval.');
  }

  await query(
    `UPDATE migration_jobs
     SET stage = 'APPROVED_QUEUED', approved_by_user_id = $2, approved_at = NOW(), updated_at = NOW()
     WHERE id = $1`,
    [jobId, actor.id]
  );

  const queueDispatch = await dispatchMigrationJobToQueue(jobId, tenantId);

  let finalJob = (await query('SELECT * FROM migration_jobs WHERE id = $1', [jobId])).rows[0];
  if (executeImmediately) {
    finalJob = await executeMigrationJobWorker(jobId, actor.id);
  }

  return {
    job: finalJob,
    queueDispatch
  };
}

/**
 * Stage 12: Exact Transactional Rollback of imported records by job ID.
 */
async function rollbackMigrationJob(tenantId, actor, jobId) {
  const jRes = await query('SELECT * FROM migration_jobs WHERE id = $1 AND tenant_id = $2', [jobId, tenantId]);
  if (jRes.rows.length === 0) throw httpError(404, 'MIGRATION_JOB_NOT_FOUND', 'Migration job not found.');
  const job = jRes.rows[0];

  if (!['COMPLETED_VERIFIED', 'FAILED'].includes(job.stage)) {
    throw httpError(422, 'CANNOT_ROLLBACK_STAGE', `Migration job in stage ${job.stage} cannot be rolled back.`);
  }

  const importedIds = Array.isArray(job.imported_record_ids) ? job.imported_record_ids : [];
  const pool = getPool();
  const client = await pool.connect();

  try {
    await client.query('BEGIN');

    if (importedIds.length > 0) {
      if (job.target_entity === 'MACHINES') {
        await client.query('DELETE FROM digital_twins WHERE tenant_id = $1 AND machine_id = ANY($2::uuid[])', [tenantId, importedIds]);
        await client.query('DELETE FROM registered_machines WHERE tenant_id = $1 AND id = ANY($2::uuid[])', [tenantId, importedIds]);
      } else if (job.target_entity === 'USERS') {
        await client.query('DELETE FROM users WHERE tenant_id = $1 AND id = ANY($2::uuid[])', [tenantId, importedIds]);
      } else if (job.target_entity === 'SPARE_PARTS') {
        await client.query('DELETE FROM spare_parts_catalog WHERE id = ANY($1::uuid[])', [importedIds]);
      } else if (job.target_entity === 'SERVICE_HISTORY') {
        await client.query('DELETE FROM service_history WHERE tenant_id = $1 AND id = ANY($2::uuid[])', [tenantId, importedIds]);
      }
    }

    await client.query(
      `UPDATE migration_row_logs SET status = 'ROLLED_BACK' WHERE job_id = $1 AND status = 'IMPORTED'`,
      [jobId]
    );

    const upd = await client.query(
      `UPDATE migration_jobs
       SET stage = 'ROLLED_BACK', rolled_back_at = NOW(), updated_at = NOW()
       WHERE id = $1
       RETURNING *`,
      [jobId]
    );

    await client.query('COMMIT');

    await recordAuditLog({
      tenantId,
      actorType: 'USER',
      actorId: actor.id,
      actorRole: actor.roleCode,
      action: 'MIGRATION_JOB_ROLLED_BACK',
      entityType: 'migration_jobs',
      entityId: jobId,
      afterState: { rolledBackCount: importedIds.length, targetEntity: job.target_entity }
    });

    return {
      job: upd.rows[0],
      rolledBackCount: importedIds.length
    };
  } catch (err) {
    await client.query('ROLLBACK');
    throw err;
  } finally {
    client.release();
  }
}

async function listJobs(tenantId) {
  const [jobsRes, templatesRes, queueHealth] = await Promise.all([
    query(
      `SELECT mj.*, u.full_name AS initiated_by_name
       FROM migration_jobs mj
       LEFT JOIN users u ON u.id = mj.initiated_by_user_id
       WHERE mj.tenant_id = $1
       ORDER BY mj.created_at DESC LIMIT 50`,
      [tenantId]
    ),
    query('SELECT * FROM migration_templates WHERE tenant_id = $1 ORDER BY created_at DESC', [tenantId]),
    getQueueHealthSummary()
  ]);

  return {
    jobs: jobsRes.rows,
    templates: templatesRes.rows,
    queueHealth
  };
}

async function getJobDetails(tenantId, jobId) {
  const jRes = await query('SELECT * FROM migration_jobs WHERE id = $1 AND tenant_id = $2', [jobId, tenantId]);
  if (jRes.rows.length === 0) throw httpError(404, 'MIGRATION_JOB_NOT_FOUND', 'Migration job not found.');
  const logsRes = await query('SELECT * FROM migration_row_logs WHERE job_id = $1 ORDER BY row_number ASC LIMIT 200', [jobId]);
  return {
    job: jRes.rows[0],
    rowLogs: logsRes.rows
  };
}

module.exports = {
  createMigrationJob,
  configureJobMapping,
  generateMigrationPreview,
  approveAndExecuteMigrationJob,
  rollbackMigrationJob,
  listJobs,
  getJobDetails
};
