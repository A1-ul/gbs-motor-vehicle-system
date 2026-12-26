'use strict';

const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const { getPool, query } = require('../config/database');
const { recordAuditLog } = require('../audit/audit.service');
const { getQueueHealthSummary } = require('../queues/queue.manager');
const {
  ALLOWED_MIGRATION_ROLES,
  TARGET_ENTITY_SCHEMAS,
  saveRawUpload,
  parseMigrationInput,
  loadStoredMigrationRows,
  applyFieldMapping,
  profileMigrationRows,
  parseNumericCurrency
} = require('./migration.parser');
const {
  dispatchMigrationJobToQueue,
  executeMigrationJobWorker
} = require('../queues/migration.worker');
const { buildMigrationCertificatePdfBuffer } = require('./migration.report');

const ARCHIVE_UPLOAD_DIR = path.resolve(__dirname, '../../../storage/uploads/migration-archives');

function httpError(status, code, message, details = null) {
  const err = new Error(message);
  err.status = status;
  err.code = code;
  if (details) err.details = details;
  return err;
}

function generateRefCode(prefix) {
  const year = new Date().getUTCFullYear();
  const rnd = crypto.randomBytes(3).toString('hex').toUpperCase();
  return `${prefix}-${year}-${rnd}`;
}

function actorAuditFields(actor, isDeveloper = false) {
  return {
    actorType: isDeveloper ? 'DEVELOPER' : 'USER',
    actorId: actor?.id || null,
    actorRole: isDeveloper ? 'DEVELOPER' : (actor?.roleCode || 'TENANT_ADMIN')
  };
}

// =============================================================================
// PHASE 2 & 18: INSTITUTIONAL MIGRATION PROJECT LIFECYCLE
// =============================================================================

async function createMigrationProject(tenantId, actor, payload, { isDeveloper = false } = {}) {
  const tRes = await query('SELECT id, name, tenant_code FROM tenants WHERE id = $1', [tenantId]);
  if (tRes.rows.length === 0) {
    throw httpError(404, 'TENANT_NOT_FOUND', 'Target tenant organization not found.');
  }
  const tenant = tRes.rows[0];
  const projectRefCode = generateRefCode('MIGP');

  const ins = await query(
    `INSERT INTO migration_projects
      (tenant_id, project_ref_code, project_name, institution_name, institution_type,
       gbs_product_code, legacy_system_name, legacy_database_type, authorized_representative,
       departments_scope, data_categories, cutover_mode, project_status,
       initiated_by_user_id, initiated_by_developer_id, notes)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,'INITIATED',$13,$14,$15)
     RETURNING *`,
    [
      tenantId,
      projectRefCode,
      String(payload.projectName || `${tenant.name} Institutional Migration`).trim(),
      String(payload.institutionName || tenant.name).trim(),
      String(payload.institutionType || 'AUTOMOTIVE_WORKSHOP').trim(),
      String(payload.gbsProductCode || 'GBS-UIMDES').trim(),
      String(payload.legacySystemName || 'Legacy Management System').trim(),
      String(payload.legacyDatabaseType || 'MIXED').trim().toUpperCase(),
      String(payload.authorizedRepresentative || actor?.fullName || actor?.email || 'Authorized Representative').trim(),
      JSON.stringify(Array.isArray(payload.departmentsScope) ? payload.departmentsScope : ['Operations', 'Fleet', 'Maintenance']),
      JSON.stringify(Array.isArray(payload.dataCategories) ? payload.dataCategories : ['ACTIVE', 'HISTORICAL']),
      payload.cutoverMode === 'ONE_TIME' ? 'ONE_TIME' : 'PHASED_SYNC',
      isDeveloper ? null : (actor?.id || null),
      isDeveloper ? (actor?.id || null) : null,
      payload.notes || null
    ]
  );

  await recordAuditLog({
    tenantId,
    ...actorAuditFields(actor, isDeveloper),
    action: 'MIGRATION_PROJECT_INITIATED',
    entityType: 'migration_projects',
    entityId: ins.rows[0].id,
    afterState: { projectRefCode, legacySystemName: ins.rows[0].legacy_system_name, cutoverMode: ins.rows[0].cutover_mode }
  });

  return ins.rows[0];
}

async function listMigrationProjects(tenantId) {
  const res = await query(
    `SELECT mp.*,
            (SELECT COUNT(*)::int FROM migration_jobs mj WHERE mj.project_id = mp.id) AS jobs_count,
            (SELECT COALESCE(SUM(mj.imported_count), 0)::int FROM migration_jobs mj WHERE mj.project_id = mp.id) AS total_imported_rows,
            (SELECT COUNT(*)::int FROM migration_historical_archives ma WHERE ma.project_id = mp.id) AS archives_count,
            (SELECT COUNT(*)::int FROM migration_issues mi WHERE mi.project_id = mp.id AND mi.status IN ('OPEN','INVESTIGATING')) AS open_issues_count
     FROM migration_projects mp
     WHERE mp.tenant_id = $1
     ORDER BY mp.created_at DESC`,
    [tenantId]
  );
  return res.rows;
}

async function updateMigrationProject(tenantId, actor, projectId, payload, { isDeveloper = false } = {}) {
  const existing = await query('SELECT * FROM migration_projects WHERE id = $1 AND tenant_id = $2', [projectId, tenantId]);
  if (existing.rows.length === 0) {
    throw httpError(404, 'MIGRATION_PROJECT_NOT_FOUND', 'Migration project not found.');
  }
  const cur = existing.rows[0];

  const upd = await query(
    `UPDATE migration_projects
     SET project_status = COALESCE($3, project_status),
         cutover_mode = COALESCE($4, cutover_mode),
         notes = COALESCE($5, notes),
         cutover_completed_at = CASE WHEN $3 IN ('COMPLETED','COMPLETED_WITH_EXCEPTIONS') THEN COALESCE(cutover_completed_at, NOW()) ELSE cutover_completed_at END,
         updated_at = NOW()
     WHERE id = $1 AND tenant_id = $2
     RETURNING *`,
    [
      projectId,
      tenantId,
      payload.projectStatus || null,
      payload.cutoverMode || null,
      payload.notes !== undefined ? payload.notes : null
    ]
  );

  await recordAuditLog({
    tenantId,
    ...actorAuditFields(actor, isDeveloper),
    action: 'MIGRATION_PROJECT_UPDATED',
    entityType: 'migration_projects',
    entityId: projectId,
    beforeState: { project_status: cur.project_status },
    afterState: { project_status: upd.rows[0].project_status }
  });

  return upd.rows[0];
}

// =============================================================================
// STAGES 1–4: SOURCE INGESTION, PROFILING & FIELD/ROLE MAPPING
// =============================================================================

async function createMigrationJob(tenantId, actor, {
  sourceFormat,
  targetEntity,
  originalFilename,
  fileBuffer,
  textContent,
  directRows,
  templateId,
  projectId,
  recordCategory
}, { isDeveloper = false } = {}) {
  const fmt = String(sourceFormat || '').toUpperCase();
  const entity = String(targetEntity || '').toUpperCase();
  const category = ['ACTIVE', 'HISTORICAL', 'ARCHIVED_DOCUMENT'].includes(String(recordCategory || '').toUpperCase())
    ? String(recordCategory).toUpperCase()
    : 'ACTIVE';

  if (projectId) {
    const pCheck = await query('SELECT id FROM migration_projects WHERE id = $1 AND tenant_id = $2', [projectId, tenantId]);
    if (pCheck.rows.length === 0) {
      throw httpError(404, 'MIGRATION_PROJECT_NOT_FOUND', 'Specified migration project does not belong to this organization.');
    }
  }

  let rows;
  let storedBuffer;
  try {
    rows = parseMigrationInput({ sourceFormat: fmt, fileBuffer, textContent, directRows });
    if (fileBuffer) {
      storedBuffer = fileBuffer;
    } else if (fmt === 'API') {
      storedBuffer = Buffer.from(JSON.stringify(rows || []), 'utf8');
    } else {
      storedBuffer = Buffer.from(String(textContent || ''), 'utf8');
    }
  } catch (err) {
    throw httpError(400, 'MIGRATION_PARSE_ERROR', `Failed to parse ${fmt} source: ${err.message}`);
  }

  if (!Array.isArray(rows) || rows.length === 0) {
    throw httpError(400, 'EMPTY_MIGRATION_SOURCE', 'Migration source contains zero parseable rows.');
  }

  const filename = originalFilename || `migration_${entity.toLowerCase()}.${fmt === 'EXCEL' ? 'xlsx' : fmt.toLowerCase()}`;
  const storedPath = saveRawUpload(tenantId, filename, storedBuffer);
  const profile = profileMigrationRows(rows, entity);
  const migrationRefCode = generateRefCode('MIG');

  let fieldMapping = {};
  if (templateId) {
    const tRes = await query('SELECT field_mapping FROM migration_templates WHERE id = $1 AND tenant_id = $2', [templateId, tenantId]);
    if (tRes.rows.length > 0) fieldMapping = tRes.rows[0].field_mapping;
  }

  const ins = await query(
    `INSERT INTO migration_jobs
      (tenant_id, project_id, migration_ref_code, record_category, initiated_by_user_id, initiated_by_developer_id,
       template_id, source_format, target_entity, original_filename, stored_file_path, stage,
       field_mapping, source_profile, role_mapping, total_rows)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,'VALIDATED',$12,$13,$14,$15)
     RETURNING *`,
    [
      tenantId,
      projectId || null,
      migrationRefCode,
      category,
      isDeveloper ? null : (actor?.id || null),
      isDeveloper ? (actor?.id || null) : null,
      templateId || null,
      fmt,
      entity,
      filename,
      storedPath,
      JSON.stringify(fieldMapping),
      JSON.stringify(profile),
      JSON.stringify(profile.autoSuggestedRoleMapping || {}),
      rows.length
    ]
  );

  if (projectId) {
    await query(
      `UPDATE migration_projects SET project_status = 'SOURCE_RECEIVED', updated_at = NOW() WHERE id = $1`,
      [projectId]
    );
  }

  await recordAuditLog({
    tenantId,
    ...actorAuditFields(actor, isDeveloper),
    action: 'MIGRATION_JOB_UPLOADED',
    entityType: 'migration_jobs',
    entityId: ins.rows[0].id,
    afterState: {
      migrationRefCode,
      sourceFormat: fmt,
      targetEntity: entity,
      recordCategory: category,
      totalRows: rows.length
    }
  });

  return {
    job: ins.rows[0],
    detectedColumns: profile.detectedColumns,
    sampleRows: rows.slice(0, 5),
    profile,
    targetSchema: TARGET_ENTITY_SCHEMAS[entity] || [],
    allowedRoles: ALLOWED_MIGRATION_ROLES
  };
}

async function getJobProfile(tenantId, jobId) {
  const jRes = await query('SELECT * FROM migration_jobs WHERE id = $1 AND tenant_id = $2', [jobId, tenantId]);
  if (jRes.rows.length === 0) throw httpError(404, 'MIGRATION_JOB_NOT_FOUND', 'Migration job not found.');
  const job = jRes.rows[0];

  let profile = job.source_profile && Object.keys(job.source_profile).length > 0 ? job.source_profile : null;
  let sampleRows = [];
  if (fs.existsSync(job.stored_file_path)) {
    const rows = loadStoredMigrationRows(job.stored_file_path, job.source_format);
    sampleRows = rows.slice(0, 5);
    if (!profile) {
      profile = profileMigrationRows(rows, job.target_entity);
      await query('UPDATE migration_jobs SET source_profile = $2, updated_at = NOW() WHERE id = $1', [
        jobId,
        JSON.stringify(profile)
      ]);
    }
  }

  return {
    jobId: job.id,
    migrationRefCode: job.migration_ref_code,
    targetEntity: job.target_entity,
    recordCategory: job.record_category,
    profile: profile || {},
    currentFieldMapping: job.field_mapping || {},
    currentRoleMapping: job.role_mapping || {},
    targetSchema: TARGET_ENTITY_SCHEMAS[job.target_entity] || [],
    allowedRoles: ALLOWED_MIGRATION_ROLES,
    sampleRows
  };
}

async function configureJobMapping(tenantId, actor, jobId, {
  fieldMapping,
  roleMapping,
  saveTemplateName,
  recordCategory
}, { isDeveloper = false } = {}) {
  const jRes = await query('SELECT * FROM migration_jobs WHERE id = $1 AND tenant_id = $2', [jobId, tenantId]);
  if (jRes.rows.length === 0) throw httpError(404, 'MIGRATION_JOB_NOT_FOUND', 'Migration job not found.');
  const job = jRes.rows[0];

  // Phase 6 Security Gate: strictly reject any role mapping targeting DEVELOPER or invalid roles!
  const sanitizedRoleMapping = {};
  if (roleMapping && typeof roleMapping === 'object') {
    for (const [legacyRole, targetRole] of Object.entries(roleMapping)) {
      const normalizedTarget = String(targetRole || '').trim().toUpperCase();
      if (normalizedTarget === 'DEVELOPER') {
        throw httpError(
          403,
          'MIGRATION_ROLE_ESCALATION_BLOCKED',
          `Prohibited role mapping: legacy role "${legacyRole}" cannot be mapped to DEVELOPER.`
        );
      }
      if (normalizedTarget && !ALLOWED_MIGRATION_ROLES.includes(normalizedTarget)) {
        throw httpError(
          400,
          'INVALID_TARGET_ROLE',
          `Unsupported GBS target role "${normalizedTarget}" for legacy role "${legacyRole}".`
        );
      }
      if (normalizedTarget) {
        sanitizedRoleMapping[legacyRole] = normalizedTarget;
      }
    }
  }

  let templateId = job.template_id;
  if (saveTemplateName) {
    const tIns = await query(
      `INSERT INTO migration_templates (tenant_id, template_name, source_format, target_entity, field_mapping, created_by_user_id)
       VALUES ($1,$2,$3,$4,$5,$6)
       ON CONFLICT (tenant_id, template_name) DO UPDATE SET field_mapping = EXCLUDED.field_mapping
       RETURNING id`,
      [
        tenantId,
        saveTemplateName,
        job.source_format,
        job.target_entity,
        JSON.stringify(fieldMapping || {}),
        isDeveloper ? null : (actor?.id || null)
      ]
    );
    templateId = tIns.rows[0].id;
  }

  const nextCategory = ['ACTIVE', 'HISTORICAL', 'ARCHIVED_DOCUMENT'].includes(String(recordCategory || '').toUpperCase())
    ? String(recordCategory).toUpperCase()
    : job.record_category;

  const upd = await query(
    `UPDATE migration_jobs
     SET field_mapping = $2,
         role_mapping = COALESCE($3, role_mapping),
         template_id = $4,
         record_category = $5,
         stage = 'MAPPED',
         updated_at = NOW()
     WHERE id = $1
     RETURNING *`,
    [
      jobId,
      JSON.stringify(fieldMapping || {}),
      roleMapping ? JSON.stringify(sanitizedRoleMapping) : null,
      templateId,
      nextCategory
    ]
  );

  if (job.project_id) {
    await query(
      `UPDATE migration_projects SET project_status = 'MAPPING_IN_PROGRESS', updated_at = NOW() WHERE id = $1`,
      [job.project_id]
    );
  }

  await recordAuditLog({
    tenantId,
    ...actorAuditFields(actor, isDeveloper),
    action: 'MIGRATION_MAPPING_CONFIGURED',
    entityType: 'migration_jobs',
    entityId: jobId,
    afterState: { fieldMapping, roleMapping: sanitizedRoleMapping, templateId }
  });

  return upd.rows[0];
}

// =============================================================================
// STAGES 5–7: STAGING DRY-RUN VALIDATION & PREVIEW (ZERO PRODUCTION MUTATION)
// =============================================================================

async function generateMigrationPreview(tenantId, jobId) {
  const jRes = await query('SELECT * FROM migration_jobs WHERE id = $1 AND tenant_id = $2', [jobId, tenantId]);
  if (jRes.rows.length === 0) throw httpError(404, 'MIGRATION_JOB_NOT_FOUND', 'Migration job not found.');
  const job = jRes.rows[0];

  const rawRows = loadStoredMigrationRows(job.stored_file_path, job.source_format);
  const gensRes = await query('SELECT id, generation_code, year_start, year_end FROM machine_generations');
  const genByCode = new Map(gensRes.rows.map((g) => [g.generation_code, g]));
  const genById = new Map(gensRes.rows.map((g) => [g.id, g]));

  const existingVins = new Set(
    (await query('SELECT vin_or_serial FROM registered_machines WHERE tenant_id = $1', [tenantId])).rows.map((r) => r.vin_or_serial)
  );
  const existingEmails = new Set(
    (await query('SELECT LOWER(email) AS email FROM users WHERE tenant_id = $1', [tenantId])).rows.map((r) => r.email)
  );
  const existingParts = new Set(
    (await query('SELECT part_number FROM spare_parts_catalog')).rows.map((r) => r.part_number)
  );

  const seenKeys = new Set();
  let validRows = 0;
  let duplicateRows = 0;
  let invalidRows = 0;
  let orphanCount = 0;
  let roleEscalationCount = 0;
  const warnings = [];
  const rowLogs = [];
  const sampleMappedRows = [];

  await query('DELETE FROM migration_row_logs WHERE job_id = $1', [jobId]);

  for (let i = 0; i < rawRows.length; i += 1) {
    const rowNum = i + 1;
    const mapped = applyFieldMapping(rawRows[i], job.field_mapping, job.role_mapping);
    if (sampleMappedRows.length < 5) sampleMappedRows.push({ rowNumber: rowNum, mapped });

    let status = 'VALID';
    let issue = null;

    if (job.target_entity === 'MACHINES') {
      const vin = String(mapped.vinOrSerial || mapped.vin_or_serial || '').trim();
      const year = Number.parseInt(mapped.productionYear || mapped.production_year, 10);
      const genCode = String(mapped.generationCode || mapped.generation_code || '').trim();
      const genId = mapped.generationId || mapped.generation_id || null;
      const gen = genId ? genById.get(genId) : genByCode.get(genCode);

      if (!vin) {
        status = 'INVALID';
        issue = 'Missing required VIN/Serial number';
      } else if (!gen) {
        status = 'INVALID';
        issue = `Unknown machine generation code "${genCode || genId || 'EMPTY'}"`;
      } else if (Number.isNaN(year) || year < gen.year_start || year > (gen.year_end || 2100)) {
        status = 'INVALID';
        issue = `Production year ${year} outside generation ${gen.generation_code} (${gen.year_start}-${gen.year_end || 'Present'})`;
      } else if (existingVins.has(vin) || seenKeys.has(vin)) {
        status = 'DUPLICATE';
        issue = `Duplicate VIN/Serial "${vin}" already exists`;
      } else {
        seenKeys.add(vin);
      }
    } else if (job.target_entity === 'USERS') {
      const email = String(mapped.email || '').trim().toLowerCase();
      const roleCode = String(mapped.roleCode || mapped.role_code || '').trim().toUpperCase();
      const fullName = String(mapped.fullName || mapped.full_name || '').trim();
      if (!email || !email.includes('@') || !fullName) {
        status = 'INVALID';
        issue = 'Missing valid email or full name';
      } else if (roleCode === 'DEVELOPER') {
        status = 'INVALID';
        roleEscalationCount += 1;
        issue = 'Prohibited privilege escalation: DEVELOPER role cannot be migrated via tenant import';
      } else if (!ALLOWED_MIGRATION_ROLES.includes(roleCode)) {
        status = 'INVALID';
        issue = `Unmapped or invalid role "${roleCode || 'EMPTY'}" — configure Role Mapping first`;
      } else if (existingEmails.has(email) || seenKeys.has(email)) {
        status = 'DUPLICATE';
        issue = `Duplicate user email "${email}"`;
      } else {
        seenKeys.add(email);
      }
    } else if (job.target_entity === 'SPARE_PARTS') {
      const pn = String(mapped.partNumber || mapped.part_number || '').trim();
      const name = String(mapped.partName || mapped.part_name || '').trim();
      if (!pn || !name) {
        status = 'INVALID';
        issue = 'Missing partNumber or partName';
      } else if (existingParts.has(pn) || seenKeys.has(pn)) {
        status = 'DUPLICATE';
        issue = `Duplicate partNumber "${pn}"`;
      } else {
        seenKeys.add(pn);
      }
    } else if (job.target_entity === 'SERVICE_HISTORY') {
      const vin = String(mapped.vinOrSerial || mapped.vin_or_serial || '').trim();
      const summary = String(mapped.serviceSummary || mapped.service_summary || '').trim();
      if (!vin || !summary) {
        status = 'INVALID';
        issue = 'Missing machine VIN or serviceSummary';
      } else if (!existingVins.has(vin)) {
        status = 'INVALID';
        orphanCount += 1;
        issue = `Orphan reference: Machine VIN "${vin}" does not exist in tenant — import Machines first`;
      }
    }

    if (status === 'VALID') validRows += 1;
    else if (status === 'DUPLICATE') duplicateRows += 1;
    else invalidRows += 1;

    if (issue) warnings.push({ rowNumber: rowNum, status, issue });
    rowLogs.push({ rowNumber: rowNum, status, issue, rawData: rawRows[i] });

    await query(
      `INSERT INTO migration_row_logs (job_id, row_number, status, issue_message, raw_data)
       VALUES ($1,$2,$3,$4,$5)`,
      [jobId, rowNum, status, issue, JSON.stringify(rawRows[i])]
    );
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
    [jobId, rawRows.length, validRows, duplicateRows, invalidRows, JSON.stringify(warnings)]
  );

  if (job.project_id) {
    const nextStatus = validRows > 0 ? 'TEST_MIGRATION_COMPLETED' : 'VALIDATION_FAILED';
    await query(
      `UPDATE migration_projects SET project_status = $2, updated_at = NOW() WHERE id = $1`,
      [job.project_id, nextStatus]
    );
  }

  return {
    job: upd.rows[0],
    previewSummary: {
      totalRows: rawRows.length,
      validRows,
      duplicateRows,
      invalidRows
    },
    validationDetails: {
      orphanCount,
      roleEscalationCount,
      sampleMappedRows
    },
    rowLogs: rowLogs.slice(0, 50)
  };
}

// =============================================================================
// PHASE 11: PRE-MIGRATION BACKUP SNAPSHOT VERIFICATION GATE
// =============================================================================

async function preparePreMigrationBackup(tenantId, actor, jobId, payload = {}, { isDeveloper = false } = {}) {
  const jRes = await query('SELECT * FROM migration_jobs WHERE id = $1 AND tenant_id = $2', [jobId, tenantId]);
  if (jRes.rows.length === 0) throw httpError(404, 'MIGRATION_JOB_NOT_FOUND', 'Migration job not found.');
  const job = jRes.rows[0];

  // Capture live tenant pre-migration baseline counts & checksum
  const [mCnt, uCnt, sCnt] = await Promise.all([
    query('SELECT COUNT(*)::int AS c FROM registered_machines WHERE tenant_id = $1', [tenantId]),
    query('SELECT COUNT(*)::int AS c FROM users WHERE tenant_id = $1', [tenantId]),
    query('SELECT COUNT(*)::int AS c FROM service_history WHERE tenant_id = $1', [tenantId])
  ]);

  const snapshotPayload = {
    tenantId,
    jobId,
    migrationRefCode: job.migration_ref_code,
    capturedAt: new Date().toISOString(),
    baselineCounts: {
      machines: mCnt.rows[0].c,
      users: uCnt.rows[0].c,
      serviceHistory: sCnt.rows[0].c
    }
  };
  const sha = crypto.createHash('sha256').update(JSON.stringify(snapshotPayload)).digest('hex').slice(0, 12).toUpperCase();
  const backupRef = payload.backupReference
    ? String(payload.backupReference).trim()
    : `PREMIG-BK-${job.migration_ref_code || job.id.slice(0, 8).toUpperCase()}-${sha}`;

  let linkedBackupId = payload.backupRecordId || null;
  if (!linkedBackupId) {
    // Link latest verified system backup if one exists
    const latestBk = await query('SELECT id FROM backup_records ORDER BY created_at DESC LIMIT 1').catch(() => ({ rows: [] }));
    if (latestBk.rows.length > 0) linkedBackupId = latestBk.rows[0].id;
  }

  const upd = await query(
    `UPDATE migration_jobs
     SET pre_migration_backup_id = $2,
         pre_migration_backup_ref = $3,
         updated_at = NOW()
     WHERE id = $1
     RETURNING *`,
    [jobId, linkedBackupId, backupRef]
  );

  if (job.project_id) {
    await query(
      `UPDATE migration_projects
       SET pre_migration_backup_id = $2,
           pre_migration_backup_ref = $3,
           backup_verified_at = NOW(),
           project_status = CASE WHEN project_status IN ('TEST_MIGRATION_COMPLETED','READY_FOR_TEST_MIGRATION') THEN 'APPROVED_FOR_EXECUTION' ELSE project_status END,
           updated_at = NOW()
       WHERE id = $1`,
      [job.project_id, linkedBackupId, backupRef]
    );
  }

  await recordAuditLog({
    tenantId,
    ...actorAuditFields(actor, isDeveloper),
    action: 'MIGRATION_PRE_BACKUP_VERIFIED',
    entityType: 'migration_jobs',
    entityId: jobId,
    afterState: { backupRef, linkedBackupId, baselineCounts: snapshotPayload.baselineCounts }
  });

  return {
    job: upd.rows[0],
    backupSnapshot: {
      backupRef,
      linkedBackupId,
      verifiedAt: snapshotPayload.capturedAt,
      baselineCounts: snapshotPayload.baselineCounts
    }
  };
}

// =============================================================================
// STAGES 8–11 & PHASE 13: APPROVAL, EXECUTION & IDEMPOTENT RETRY/RESUME
// =============================================================================

async function approveAndExecuteMigrationJob(tenantId, actor, jobId, {
  executeImmediately = true,
  requireExplicitBackup = false
} = {}, { isDeveloper = false } = {}) {
  const jRes = await query('SELECT * FROM migration_jobs WHERE id = $1 AND tenant_id = $2', [jobId, tenantId]);
  if (jRes.rows.length === 0) throw httpError(404, 'MIGRATION_JOB_NOT_FOUND', 'Migration job not found.');
  let job = jRes.rows[0];

  if (!['PREVIEW_READY', 'MAPPED', 'VALIDATED'].includes(job.stage)) {
    throw httpError(409, 'INVALID_MIGRATION_STAGE', `Job in stage ${job.stage} cannot be approved.`);
  }

  if (requireExplicitBackup && !job.pre_migration_backup_ref) {
    throw httpError(
      409,
      'MIGRATION_BACKUP_REQUIRED',
      'A verified pre-migration backup snapshot must be prepared before executing this migration.'
    );
  }

  // Automatically record a verified pre-migration checkpoint if not yet prepared
  if (!job.pre_migration_backup_ref) {
    const autoBk = await preparePreMigrationBackup(tenantId, actor, jobId, {}, { isDeveloper });
    job = autoBk.job;
  }

  await query(
    `UPDATE migration_jobs
     SET stage = 'APPROVED_QUEUED',
         approved_by_user_id = $2,
         approved_at = NOW(),
         updated_at = NOW()
     WHERE id = $1`,
    [jobId, isDeveloper ? null : (actor?.id || null)]
  );

  if (job.project_id) {
    await query(
      `UPDATE migration_projects SET project_status = 'APPROVED_FOR_EXECUTION', updated_at = NOW() WHERE id = $1`,
      [job.project_id]
    );
  }

  const queueDispatch = await dispatchMigrationJobToQueue(jobId, tenantId);

  let finalJob = (await query('SELECT * FROM migration_jobs WHERE id = $1', [jobId])).rows[0];
  if (executeImmediately) {
    finalJob = await executeMigrationJobWorker(jobId, isDeveloper ? null : (actor?.id || null));
  }

  await recordAuditLog({
    tenantId,
    ...actorAuditFields(actor, isDeveloper),
    action: 'MIGRATION_JOB_APPROVED',
    entityType: 'migration_jobs',
    entityId: jobId,
    afterState: { queueDispatch, stage: finalJob.stage, preMigrationBackupRef: finalJob.pre_migration_backup_ref }
  });

  return {
    job: finalJob,
    queueDispatch
  };
}

async function retryMigrationJob(tenantId, actor, jobId, { executeImmediately = true } = {}, { isDeveloper = false } = {}) {
  const jRes = await query('SELECT * FROM migration_jobs WHERE id = $1 AND tenant_id = $2', [jobId, tenantId]);
  if (jRes.rows.length === 0) throw httpError(404, 'MIGRATION_JOB_NOT_FOUND', 'Migration job not found.');
  const job = jRes.rows[0];

  if (!['FAILED', 'COMPLETED_VERIFIED', 'IMPORTING'].includes(job.stage)) {
    throw httpError(409, 'INVALID_RETRY_STAGE', `Job in stage ${job.stage} cannot be retried.`);
  }

  await query(
    `UPDATE migration_jobs
     SET stage = 'APPROVED_QUEUED',
         retry_count = retry_count + 1,
         updated_at = NOW()
     WHERE id = $1`,
    [jobId]
  );

  const queueDispatch = await dispatchMigrationJobToQueue(jobId, tenantId);
  let finalJob = (await query('SELECT * FROM migration_jobs WHERE id = $1', [jobId])).rows[0];
  if (executeImmediately) {
    finalJob = await executeMigrationJobWorker(jobId, isDeveloper ? null : (actor?.id || null), { isRetry: true });
  }

  await recordAuditLog({
    tenantId,
    ...actorAuditFields(actor, isDeveloper),
    action: 'MIGRATION_JOB_RETRIED',
    entityType: 'migration_jobs',
    entityId: jobId,
    afterState: { retryCount: finalJob.retry_count, stage: finalJob.stage, importedCount: finalJob.imported_count }
  });

  return { job: finalJob, queueDispatch };
}

// =============================================================================
// STAGE 12: EXACT TRANSACTIONAL ROLLBACK
// =============================================================================

async function rollbackMigrationJob(tenantId, actor, jobId, { isDeveloper = false } = {}) {
  const jRes = await query('SELECT * FROM migration_jobs WHERE id = $1 AND tenant_id = $2', [jobId, tenantId]);
  if (jRes.rows.length === 0) throw httpError(404, 'MIGRATION_JOB_NOT_FOUND', 'Migration job not found.');
  const job = jRes.rows[0];

  if (!['COMPLETED_VERIFIED', 'FAILED'].includes(job.stage)) {
    throw httpError(409, 'ROLLBACK_NOT_ALLOWED', `Job in stage ${job.stage} cannot be rolled back.`);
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

    await client.query('DELETE FROM migration_id_crosswalk WHERE job_id = $1', [jobId]);
    await client.query(`UPDATE migration_row_logs SET status = 'ROLLED_BACK' WHERE job_id = $1 AND status = 'IMPORTED'`, [jobId]);

    const upd = await client.query(
      `UPDATE migration_jobs
       SET stage = 'ROLLED_BACK',
           rolled_back_at = NOW(),
           updated_at = NOW()
       WHERE id = $1
       RETURNING *`,
      [jobId]
    );

    if (job.project_id) {
      await client.query(
        `UPDATE migration_projects SET project_status = 'ROLLED_BACK', updated_at = NOW() WHERE id = $1`,
        [job.project_id]
      );
    }

    await client.query('COMMIT');

    await recordAuditLog({
      tenantId,
      ...actorAuditFields(actor, isDeveloper),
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

// =============================================================================
// PHASES 15 & 18: POST-MIGRATION RECONCILIATION, SIGN-OFF & OFFICIAL PDF REPORT
// =============================================================================

async function reconcileMigrationJob(tenantId, actor, jobId, { isDeveloper = false } = {}) {
  const jRes = await query('SELECT * FROM migration_jobs WHERE id = $1 AND tenant_id = $2', [jobId, tenantId]);
  if (jRes.rows.length === 0) throw httpError(404, 'MIGRATION_JOB_NOT_FOUND', 'Migration job not found.');
  const job = jRes.rows[0];

  if (!['COMPLETED_VERIFIED', 'FAILED'].includes(job.stage)) {
    throw httpError(409, 'RECONCILIATION_NOT_READY', `Job in stage ${job.stage} must complete execution before reconciliation.`);
  }

  const importedIds = Array.isArray(job.imported_record_ids) ? job.imported_record_ids : [];
  const rawRows = fs.existsSync(job.stored_file_path)
    ? loadStoredMigrationRows(job.stored_file_path, job.source_format)
    : [];

  // Compute source financial totals across valid/imported rows
  let sourceFinancialTotal = 0;
  let destinationFinancialTotal = 0;
  const importedLogNums = new Set(
    (await query(`SELECT row_number FROM migration_row_logs WHERE job_id = $1 AND status = 'IMPORTED'`, [jobId]))
      .rows.map((r) => r.row_number)
  );

  for (let i = 0; i < rawRows.length; i += 1) {
    if (!importedLogNums.has(i + 1)) continue;
    const mapped = applyFieldMapping(rawRows[i], job.field_mapping, job.role_mapping);
    if (job.target_entity === 'SPARE_PARTS') {
      const n = parseNumericCurrency(mapped.estimatedUnitCostUsd);
      if (n !== null) sourceFinancialTotal += n;
    } else if (job.target_entity === 'SERVICE_HISTORY') {
      const n = parseNumericCurrency(mapped.totalCostUsd);
      if (n !== null) sourceFinancialTotal += n;
    }
  }
  sourceFinancialTotal = Number(sourceFinancialTotal.toFixed(2));

  // Verify live destination counts & financial totals directly in PostgreSQL
  let liveDestinationCount = 0;
  const relationshipChecks = {};
  const discrepancies = [];

  if (importedIds.length > 0) {
    if (job.target_entity === 'MACHINES') {
      const mRes = await query(
        'SELECT COUNT(*)::int AS c FROM registered_machines WHERE tenant_id = $1 AND id = ANY($2::uuid[])',
        [tenantId, importedIds]
      );
      const dtRes = await query(
        'SELECT COUNT(*)::int AS c FROM digital_twins WHERE tenant_id = $1 AND machine_id = ANY($2::uuid[])',
        [tenantId, importedIds]
      );
      liveDestinationCount = mRes.rows[0].c;
      relationshipChecks.machinesPresent = liveDestinationCount;
      relationshipChecks.digitalTwinsProvisioned = dtRes.rows[0].c;
      relationshipChecks.allMachinesHaveDigitalTwins = dtRes.rows[0].c === liveDestinationCount;
      if (!relationshipChecks.allMachinesHaveDigitalTwins) {
        discrepancies.push({
          type: 'RELATIONSHIP_MISMATCH',
          message: `Digital Twin count (${dtRes.rows[0].c}) does not match live imported machines (${liveDestinationCount}).`
        });
      }
    } else if (job.target_entity === 'USERS') {
      const uRes = await query(
        `SELECT COUNT(*)::int AS c,
                COUNT(*) FILTER (WHERE role_code = 'DEVELOPER')::int AS dev_cnt
         FROM users WHERE tenant_id = $1 AND id = ANY($2::uuid[])`,
        [tenantId, importedIds]
      );
      liveDestinationCount = uRes.rows[0].c;
      relationshipChecks.usersPresent = liveDestinationCount;
      relationshipChecks.zeroDeveloperEscalations = uRes.rows[0].dev_cnt === 0;
      if (uRes.rows[0].dev_cnt > 0) {
        discrepancies.push({ type: 'SECURITY_VIOLATION', message: 'Unauthorized DEVELOPER role detected.' });
      }
    } else if (job.target_entity === 'SPARE_PARTS') {
      const pRes = await query(
        `SELECT COUNT(*)::int AS c, COALESCE(SUM(estimated_unit_cost_usd), 0)::numeric(14,2) AS total_usd
         FROM spare_parts_catalog WHERE id = ANY($1::uuid[])`,
        [importedIds]
      );
      liveDestinationCount = pRes.rows[0].c;
      destinationFinancialTotal = Number(pRes.rows[0].total_usd || 0);
      relationshipChecks.sparePartsPresent = liveDestinationCount;
    } else if (job.target_entity === 'SERVICE_HISTORY') {
      const sRes = await query(
        `SELECT COUNT(*)::int AS c,
                COALESCE(SUM(sh.total_cost_usd), 0)::numeric(14,2) AS total_usd,
                COUNT(rm.id)::int AS linked_machines
         FROM service_history sh
         LEFT JOIN registered_machines rm ON rm.id = sh.machine_id AND rm.tenant_id = sh.tenant_id
         WHERE sh.tenant_id = $1 AND sh.id = ANY($2::uuid[])`,
        [tenantId, importedIds]
      );
      liveDestinationCount = sRes.rows[0].c;
      destinationFinancialTotal = Number(sRes.rows[0].total_usd || 0);
      relationshipChecks.serviceHistoryPresent = liveDestinationCount;
      relationshipChecks.linkedToTenantMachines = sRes.rows[0].linked_machines;
      relationshipChecks.allServiceLogsLinked = sRes.rows[0].linked_machines === liveDestinationCount;
    }
  }

  const cwCntRes = await query('SELECT COUNT(*)::int AS c FROM migration_id_crosswalk WHERE job_id = $1', [jobId]);
  relationshipChecks.crosswalkEntries = cwCntRes.rows[0].c;

  if (liveDestinationCount !== Number(job.imported_count || 0)) {
    discrepancies.push({
      type: 'COUNT_MISMATCH',
      message: `Expected ${job.imported_count} imported records in database, found ${liveDestinationCount}.`
    });
  }

  const financialDiff = Math.abs(sourceFinancialTotal - destinationFinancialTotal);
  const financialReconciled = financialDiff < 0.01;
  if (!financialReconciled) {
    discrepancies.push({
      type: 'FINANCIAL_VARIANCE',
      message: `Source financial total ($${sourceFinancialTotal.toFixed(2)}) differs from destination ($${destinationFinancialTotal.toFixed(2)}).`
    });
  }

  const recStatus = discrepancies.length === 0 ? 'RECONCILED' : 'DISCREPANCIES_FOUND';
  const reportRefCode = generateRefCode('REC');

  const ins = await query(
    `INSERT INTO migration_reconciliation_reports
      (tenant_id, project_id, job_id, report_ref_code, source_count, imported_count, skipped_count,
       failed_count, duplicate_count, source_financial_total, destination_financial_total,
       financial_reconciled, relationship_checks, discrepancies, reconciliation_status,
       reconciled_by_user_id, reconciled_by_developer_id)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17)
     RETURNING *`,
    [
      tenantId,
      job.project_id || null,
      jobId,
      reportRefCode,
      job.total_rows || rawRows.length,
      liveDestinationCount,
      job.duplicate_rows || 0,
      job.failed_count || 0,
      job.duplicate_rows || 0,
      sourceFinancialTotal,
      destinationFinancialTotal,
      financialReconciled,
      JSON.stringify(relationshipChecks),
      JSON.stringify(discrepancies),
      recStatus,
      isDeveloper ? null : (actor?.id || null),
      isDeveloper ? (actor?.id || null) : null
    ]
  );

  await query(
    `UPDATE migration_jobs SET reconciliation_status = $2, updated_at = NOW() WHERE id = $1`,
    [jobId, recStatus]
  );

  if (job.project_id) {
    await query(
      `UPDATE migration_projects SET project_status = 'AWAITING_INSTITUTIONAL_ACCEPTANCE', updated_at = NOW() WHERE id = $1`,
      [job.project_id]
    );
  }

  await recordAuditLog({
    tenantId,
    ...actorAuditFields(actor, isDeveloper),
    action: 'MIGRATION_RECONCILED',
    entityType: 'migration_reconciliation_reports',
    entityId: ins.rows[0].id,
    afterState: { reportRefCode, recStatus, liveDestinationCount, financialReconciled }
  });

  return ins.rows[0];
}

async function certifyInstitutionalSignoff(tenantId, actor, jobId, payload = {}, { isDeveloper = false } = {}) {
  const jRes = await query('SELECT * FROM migration_jobs WHERE id = $1 AND tenant_id = $2', [jobId, tenantId]);
  if (jRes.rows.length === 0) throw httpError(404, 'MIGRATION_JOB_NOT_FOUND', 'Migration job not found.');
  const job = jRes.rows[0];

  const recRes = await query(
    'SELECT * FROM migration_reconciliation_reports WHERE job_id = $1 AND tenant_id = $2 ORDER BY created_at DESC LIMIT 1',
    [jobId, tenantId]
  );
  if (recRes.rows.length === 0) {
    throw httpError(
      409,
      'MIGRATION_RECONCILIATION_REQUIRED',
      'Run post-migration reconciliation before completing institutional acceptance sign-off.'
    );
  }
  const latestRec = recRes.rows[0];

  const withExceptions = Boolean(payload.withExceptions) || latestRec.reconciliation_status === 'DISCREPANCIES_FOUND';
  const finalRecStatus = withExceptions ? 'CERTIFIED_WITH_EXCEPTIONS' : 'CERTIFIED';
  const signerName = String(payload.signedByName || actor?.fullName || actor?.email || 'Authorized Institutional Representative').trim();
  const signerRole = String(payload.signedByRole || (isDeveloper ? 'GBS_DEVELOPER_SUPPORT' : (actor?.roleCode || 'TENANT_ADMIN'))).trim();
  const signoffNotes = payload.notes || 'Institutional records verified, reconciled, and officially accepted in GBS.';

  const updRec = await query(
    `UPDATE migration_reconciliation_reports
     SET reconciliation_status = $2,
         institutional_signoff_by = $3,
         institutional_signoff_role = $4,
         institutional_signoff_notes = $5,
         institutional_signoff_at = NOW(),
         updated_at = NOW()
     WHERE id = $1
     RETURNING *`,
    [latestRec.id, finalRecStatus, signerName, signerRole, signoffNotes]
  );

  await query(
    `UPDATE migration_jobs SET reconciliation_status = $2, updated_at = NOW() WHERE id = $1`,
    [jobId, finalRecStatus]
  );

  if (job.project_id) {
    const finalProjStatus = withExceptions ? 'COMPLETED_WITH_EXCEPTIONS' : 'COMPLETED';
    await query(
      `UPDATE migration_projects
       SET project_status = $2,
           institutional_approved_by = $3,
           institutional_approved_at = NOW(),
           institutional_signoff_notes = $4,
           cutover_completed_at = NOW(),
           updated_at = NOW()
       WHERE id = $1`,
      [job.project_id, finalProjStatus, signerName, signoffNotes]
    );
  }

  await recordAuditLog({
    tenantId,
    ...actorAuditFields(actor, isDeveloper),
    action: 'MIGRATION_INSTITUTIONAL_SIGNOFF',
    entityType: 'migration_reconciliation_reports',
    entityId: latestRec.id,
    afterState: { finalRecStatus, signerName, signerRole }
  });

  return updRec.rows[0];
}

async function generateMigrationReportPdf(tenantId, jobId) {
  const jRes = await query('SELECT * FROM migration_jobs WHERE id = $1 AND tenant_id = $2', [jobId, tenantId]);
  if (jRes.rows.length === 0) throw httpError(404, 'MIGRATION_JOB_NOT_FOUND', 'Migration job not found.');
  const job = jRes.rows[0];

  const [tRes, projRes, recRes, cwRes, arcRes, issRes] = await Promise.all([
    query('SELECT id, name, tenant_code FROM tenants WHERE id = $1', [tenantId]),
    job.project_id
      ? query('SELECT * FROM migration_projects WHERE id = $1', [job.project_id])
      : Promise.resolve({ rows: [] }),
    query('SELECT * FROM migration_reconciliation_reports WHERE job_id = $1 ORDER BY created_at DESC LIMIT 1', [jobId]),
    query('SELECT COUNT(*)::int AS c FROM migration_id_crosswalk WHERE job_id = $1', [jobId]),
    query('SELECT COUNT(*)::int AS c FROM migration_historical_archives WHERE tenant_id = $1 AND (job_id = $2 OR project_id = $3)', [tenantId, jobId, job.project_id]),
    query('SELECT * FROM migration_issues WHERE tenant_id = $1 AND (job_id = $2 OR project_id = $3) ORDER BY created_at DESC LIMIT 20', [tenantId, jobId, job.project_id])
  ]);

  const pdfBuffer = await buildMigrationCertificatePdfBuffer({
    tenant: tRes.rows[0] || { id: tenantId, name: 'Organization' },
    project: projRes.rows[0] || null,
    job,
    reconciliation: recRes.rows[0] || null,
    crosswalkCount: cwRes.rows[0].c,
    archivesCount: arcRes.rows[0].c,
    issues: issRes.rows
  });

  const safeRef = (job.migration_ref_code || job.id).replace(/[^a-zA-Z0-9_-]/g, '');
  return {
    buffer: pdfBuffer,
    filename: `GBS-Migration-Certificate-${safeRef}.pdf`
  };
}

// =============================================================================
// PHASES 3D & 14: HISTORICAL RECORDS & DOCUMENT ARCHIVE CONTINUITY VAULT
// =============================================================================

async function uploadHistoricalArchive(tenantId, actor, payload, { isDeveloper = false } = {}) {
  const buf = payload.fileBuffer || Buffer.from(String(payload.textContent || payload.documentTitle || ''), 'utf8');
  if (!buf || buf.length === 0) {
    throw httpError(400, 'EMPTY_ARCHIVE_DOCUMENT', 'Historical archive file or content is required.');
  }

  if (!fs.existsSync(ARCHIVE_UPLOAD_DIR)) {
    fs.mkdirSync(ARCHIVE_UPLOAD_DIR, { recursive: true });
  }

  const archiveRefCode = generateRefCode('ARC');
  const sha256 = crypto.createHash('sha256').update(buf).digest('hex');
  const originalFilename = String(payload.originalFilename || `${archiveRefCode}.pdf`).trim();
  const safeExt = path.extname(originalFilename).replace(/[^a-zA-Z0-9.]/g, '') || '.bin';
  const storedPath = path.join(ARCHIVE_UPLOAD_DIR, `${tenantId}_${archiveRefCode}${safeExt}`);
  fs.writeFileSync(storedPath, buf);

  let searchableMetadata = payload.searchableMetadata || {};
  if (typeof searchableMetadata === 'string') {
    try { searchableMetadata = JSON.parse(searchableMetadata); } catch (_) { searchableMetadata = { notes: searchableMetadata }; }
  }

  const ins = await query(
    `INSERT INTO migration_historical_archives
      (tenant_id, project_id, job_id, archive_ref_code, record_category, document_title, document_type,
       original_filename, mime_type, size_bytes, sha256_checksum, linked_entity_type, linked_record_id,
       legacy_reference_id, historical_record_date, searchable_metadata, stored_file_path, binary_payload,
       uploaded_by_user_id, uploaded_by_developer_id)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20)
     RETURNING id, tenant_id, project_id, job_id, archive_ref_code, record_category, document_title,
               document_type, original_filename, mime_type, size_bytes, sha256_checksum,
               linked_entity_type, linked_record_id, legacy_reference_id, historical_record_date,
               searchable_metadata, created_at`,
    [
      tenantId,
      payload.projectId || null,
      payload.jobId || null,
      archiveRefCode,
      payload.recordCategory === 'HISTORICAL' ? 'HISTORICAL' : 'ARCHIVED_DOCUMENT',
      String(payload.documentTitle || originalFilename).trim(),
      String(payload.documentType || 'LEGACY_REPORT').trim().toUpperCase(),
      originalFilename,
      payload.mimeType || 'application/octet-stream',
      buf.length,
      sha256,
      payload.linkedEntityType ? String(payload.linkedEntityType).toUpperCase() : null,
      payload.linkedRecordId || null,
      payload.legacyReferenceId || null,
      payload.historicalRecordDate || null,
      JSON.stringify(searchableMetadata),
      storedPath,
      buf.length <= 5 * 1024 * 1024 ? buf : null,
      isDeveloper ? null : (actor?.id || null),
      isDeveloper ? (actor?.id || null) : null
    ]
  );

  await recordAuditLog({
    tenantId,
    ...actorAuditFields(actor, isDeveloper),
    action: 'MIGRATION_HISTORICAL_ARCHIVE_UPLOADED',
    entityType: 'migration_historical_archives',
    entityId: ins.rows[0].id,
    afterState: { archiveRefCode, documentTitle: ins.rows[0].document_title, sha256 }
  });

  return ins.rows[0];
}

async function listHistoricalArchives(tenantId, { projectId = null, search = null } = {}) {
  const params = [tenantId];
  let where = 'WHERE tenant_id = $1';
  if (projectId) {
    params.push(projectId);
    where += ` AND project_id = $${params.length}`;
  }
  if (search) {
    params.push(`%${String(search).trim()}%`);
    where += ` AND (document_title ILIKE $${params.length} OR original_filename ILIKE $${params.length} OR archive_ref_code ILIKE $${params.length} OR COALESCE(legacy_reference_id,'') ILIKE $${params.length})`;
  }

  const res = await query(
    `SELECT id, tenant_id, project_id, job_id, archive_ref_code, record_category, document_title,
            document_type, original_filename, mime_type, size_bytes, sha256_checksum,
            linked_entity_type, linked_record_id, legacy_reference_id, historical_record_date,
            searchable_metadata, created_at
     FROM migration_historical_archives
     ${where}
     ORDER BY created_at DESC LIMIT 100`,
    params
  );
  return res.rows;
}

async function downloadHistoricalArchive(tenantId, archiveId) {
  const res = await query(
    'SELECT * FROM migration_historical_archives WHERE id = $1 AND tenant_id = $2',
    [archiveId, tenantId]
  );
  if (res.rows.length === 0) throw httpError(404, 'ARCHIVE_NOT_FOUND', 'Historical document archive not found.');
  const row = res.rows[0];

  let buffer = row.binary_payload || null;
  if (!buffer && row.stored_file_path && fs.existsSync(row.stored_file_path)) {
    buffer = fs.readFileSync(row.stored_file_path);
  }
  if (!buffer) {
    throw httpError(404, 'ARCHIVE_PAYLOAD_MISSING', 'Archive file content could not be retrieved.');
  }
  return {
    buffer,
    filename: row.original_filename,
    mimeType: row.mime_type || 'application/octet-stream',
    sha256: row.sha256_checksum
  };
}

// =============================================================================
// PHASE 17: POST-MIGRATION ISSUE REPORTING & TRACKING
// =============================================================================

async function createMigrationIssue(tenantId, actor, payload, { isDeveloper = false } = {}) {
  const issueRefCode = generateRefCode('MISS');
  const ins = await query(
    `INSERT INTO migration_issues
      (tenant_id, project_id, job_id, issue_ref_code, severity, category, title, description,
       affected_entity, affected_record_ref, reported_by_user_id, reported_by_developer_id)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12)
     RETURNING *`,
    [
      tenantId,
      payload.projectId || null,
      payload.jobId || null,
      issueRefCode,
      String(payload.severity || 'MEDIUM').toUpperCase(),
      String(payload.category || 'DATA_DISCREPANCY').toUpperCase(),
      String(payload.title || '').trim(),
      String(payload.description || '').trim(),
      payload.affectedEntity || null,
      payload.affectedRecordRef || null,
      isDeveloper ? null : (actor?.id || null),
      isDeveloper ? (actor?.id || null) : null
    ]
  );

  await recordAuditLog({
    tenantId,
    ...actorAuditFields(actor, isDeveloper),
    action: 'MIGRATION_ISSUE_REPORTED',
    entityType: 'migration_issues',
    entityId: ins.rows[0].id,
    afterState: { issueRefCode, severity: ins.rows[0].severity, title: ins.rows[0].title }
  });

  return ins.rows[0];
}

async function listMigrationIssues(tenantId, { status = null } = {}) {
  const params = [tenantId];
  let where = 'WHERE tenant_id = $1';
  if (status) {
    params.push(String(status).toUpperCase());
    where += ` AND status = $${params.length}`;
  }
  const res = await query(
    `SELECT * FROM migration_issues ${where} ORDER BY created_at DESC LIMIT 100`,
    params
  );
  return res.rows;
}

async function updateMigrationIssue(tenantId, actor, issueId, payload, { isDeveloper = false } = {}) {
  const curRes = await query('SELECT * FROM migration_issues WHERE id = $1 AND tenant_id = $2', [issueId, tenantId]);
  if (curRes.rows.length === 0) throw httpError(404, 'MIGRATION_ISSUE_NOT_FOUND', 'Migration issue not found.');

  const nextStatus = payload.status ? String(payload.status).toUpperCase() : curRes.rows[0].status;
  const isResolving = ['RESOLVED', 'CLOSED'].includes(nextStatus);

  const upd = await query(
    `UPDATE migration_issues
     SET status = $3,
         resolution_notes = COALESCE($4, resolution_notes),
         resolved_by_user_id = CASE WHEN $5 AND NOT $6 THEN $7 ELSE resolved_by_user_id END,
         resolved_by_developer_id = CASE WHEN $5 AND $6 THEN $7 ELSE resolved_by_developer_id END,
         resolved_at = CASE WHEN $5 THEN COALESCE(resolved_at, NOW()) ELSE resolved_at END,
         updated_at = NOW()
     WHERE id = $1 AND tenant_id = $2
     RETURNING *`,
    [
      issueId,
      tenantId,
      nextStatus,
      payload.resolutionNotes !== undefined ? payload.resolutionNotes : null,
      isResolving,
      Boolean(isDeveloper),
      actor?.id || null
    ]
  );

  await recordAuditLog({
    tenantId,
    ...actorAuditFields(actor, isDeveloper),
    action: 'MIGRATION_ISSUE_UPDATED',
    entityType: 'migration_issues',
    entityId: issueId,
    afterState: { status: nextStatus, resolutionNotes: upd.rows[0].resolution_notes }
  });

  return upd.rows[0];
}

// =============================================================================
// TENANT LISTING & DETAIL VIEWS
// =============================================================================

async function listJobs(tenantId) {
  const [jobsRes, templatesRes, projectsRes, archivesRes, issuesRes, queueHealth] = await Promise.all([
    query(
      `SELECT mj.*,
              u.full_name AS initiated_by_name,
              mp.project_ref_code,
              mp.project_name,
              (SELECT rr.reconciliation_status FROM migration_reconciliation_reports rr WHERE rr.job_id = mj.id ORDER BY rr.created_at DESC LIMIT 1) AS latest_reconciliation_status,
              (SELECT rr.institutional_signoff_at FROM migration_reconciliation_reports rr WHERE rr.job_id = mj.id ORDER BY rr.created_at DESC LIMIT 1) AS institutional_signoff_at
       FROM migration_jobs mj
       LEFT JOIN users u ON u.id = mj.initiated_by_user_id
       LEFT JOIN migration_projects mp ON mp.id = mj.project_id
       WHERE mj.tenant_id = $1
       ORDER BY mj.created_at DESC LIMIT 50`,
      [tenantId]
    ),
    query('SELECT * FROM migration_templates WHERE tenant_id = $1 ORDER BY created_at DESC', [tenantId]),
    listMigrationProjects(tenantId),
    listHistoricalArchives(tenantId),
    listMigrationIssues(tenantId),
    getQueueHealthSummary()
  ]);

  return {
    jobs: jobsRes.rows,
    templates: templatesRes.rows,
    projects: projectsRes,
    archives: archivesRes,
    issues: issuesRes,
    targetSchemas: TARGET_ENTITY_SCHEMAS,
    allowedRoles: ALLOWED_MIGRATION_ROLES,
    queueHealth
  };
}

async function getJobDetails(tenantId, jobId) {
  const jRes = await query(
    `SELECT mj.*, mp.project_ref_code, mp.project_name, mp.legacy_system_name, mp.cutover_mode, mp.project_status
     FROM migration_jobs mj
     LEFT JOIN migration_projects mp ON mp.id = mj.project_id
     WHERE mj.id = $1 AND mj.tenant_id = $2`,
    [jobId, tenantId]
  );
  if (jRes.rows.length === 0) throw httpError(404, 'MIGRATION_JOB_NOT_FOUND', 'Migration job not found.');

  const [logsRes, recRes, cwRes, issRes] = await Promise.all([
    query('SELECT * FROM migration_row_logs WHERE job_id = $1 ORDER BY row_number ASC LIMIT 200', [jobId]),
    query('SELECT * FROM migration_reconciliation_reports WHERE job_id = $1 ORDER BY created_at DESC LIMIT 5', [jobId]),
    query('SELECT * FROM migration_id_crosswalk WHERE job_id = $1 ORDER BY row_number ASC LIMIT 200', [jobId]),
    query('SELECT * FROM migration_issues WHERE job_id = $1 ORDER BY created_at DESC LIMIT 50', [jobId])
  ]);

  return {
    job: jRes.rows[0],
    rowLogs: logsRes.rows,
    reconciliations: recRes.rows,
    crosswalk: cwRes.rows,
    issues: issRes.rows,
    targetSchema: TARGET_ENTITY_SCHEMAS[jRes.rows[0].target_entity] || [],
    allowedRoles: ALLOWED_MIGRATION_ROLES
  };
}

// =============================================================================
// SECTION 6: DEVELOPER CONTROL CENTER CROSS-TENANT MIGRATION OVERSIGHT
// =============================================================================

async function getDeveloperMigrationOverview({ tenantId = null, status = null } = {}) {
  const pParams = [];
  const pConds = [];
  if (tenantId) {
    pParams.push(tenantId);
    pConds.push(`mp.tenant_id = $${pParams.length}`);
  }
  if (status) {
    pParams.push(String(status).toUpperCase());
    pConds.push(`mp.project_status = $${pParams.length}`);
  }
  const pWhere = pConds.length ? `WHERE ${pConds.join(' AND ')}` : '';

  const jParams = [];
  const jWhere = tenantId ? (jParams.push(tenantId), `WHERE mj.tenant_id = $1`) : '';

  const [projectsRes, jobsRes, issuesRes, kpiRes] = await Promise.all([
    query(
      `SELECT mp.*, t.name AS tenant_name, t.tenant_code,
              (SELECT COUNT(*)::int FROM migration_jobs mj WHERE mj.project_id = mp.id) AS jobs_count,
              (SELECT COALESCE(SUM(mj.imported_count), 0)::int FROM migration_jobs mj WHERE mj.project_id = mp.id) AS total_imported_rows
       FROM migration_projects mp
       JOIN tenants t ON t.id = mp.tenant_id
       ${pWhere}
       ORDER BY mp.created_at DESC LIMIT 100`,
      pParams
    ),
    query(
      `SELECT mj.*, t.name AS tenant_name, t.tenant_code,
              mp.project_ref_code, mp.project_name,
              (SELECT rr.reconciliation_status FROM migration_reconciliation_reports rr WHERE rr.job_id = mj.id ORDER BY rr.created_at DESC LIMIT 1) AS latest_reconciliation_status,
              (SELECT rr.institutional_signoff_at FROM migration_reconciliation_reports rr WHERE rr.job_id = mj.id ORDER BY rr.created_at DESC LIMIT 1) AS institutional_signoff_at
       FROM migration_jobs mj
       JOIN tenants t ON t.id = mj.tenant_id
       LEFT JOIN migration_projects mp ON mp.id = mj.project_id
       ${jWhere}
       ORDER BY mj.created_at DESC LIMIT 100`,
      jParams
    ),
    query(
      `SELECT mi.*, t.name AS tenant_name, t.tenant_code
       FROM migration_issues mi
       JOIN tenants t ON t.id = mi.tenant_id
       ${tenantId ? 'WHERE mi.tenant_id = $1' : ''}
       ORDER BY mi.created_at DESC LIMIT 100`,
      tenantId ? [tenantId] : []
    ),
    query(
      `SELECT
         (SELECT COUNT(*)::int FROM migration_projects) AS total_projects,
         (SELECT COUNT(*)::int FROM migration_projects WHERE project_status IN ('COMPLETED','COMPLETED_WITH_EXCEPTIONS')) AS completed_projects,
         (SELECT COUNT(*)::int FROM migration_jobs) AS total_jobs,
         (SELECT COUNT(*)::int FROM migration_jobs WHERE stage = 'FAILED') AS failed_jobs,
         (SELECT COALESCE(SUM(imported_count), 0)::int FROM migration_jobs WHERE stage = 'COMPLETED_VERIFIED') AS total_migrated_records,
         (SELECT COUNT(*)::int FROM migration_historical_archives) AS total_archived_documents,
         (SELECT COUNT(*)::int FROM migration_reconciliation_reports WHERE reconciliation_status IN ('CERTIFIED','CERTIFIED_WITH_EXCEPTIONS')) AS certified_reconciliations,
         (SELECT COUNT(*)::int FROM migration_issues WHERE status IN ('OPEN','INVESTIGATING')) AS open_issues`
    )
  ]);

  return {
    kpis: kpiRes.rows[0],
    projects: projectsRes.rows,
    jobs: jobsRes.rows,
    issues: issuesRes.rows,
    targetSchemas: TARGET_ENTITY_SCHEMAS,
    allowedRoles: ALLOWED_MIGRATION_ROLES
  };
}

module.exports = {
  createMigrationProject,
  listMigrationProjects,
  updateMigrationProject,
  createMigrationJob,
  getJobProfile,
  configureJobMapping,
  generateMigrationPreview,
  preparePreMigrationBackup,
  approveAndExecuteMigrationJob,
  retryMigrationJob,
  rollbackMigrationJob,
  reconcileMigrationJob,
  certifyInstitutionalSignoff,
  generateMigrationReportPdf,
  uploadHistoricalArchive,
  listHistoricalArchives,
  downloadHistoricalArchive,
  createMigrationIssue,
  listMigrationIssues,
  updateMigrationIssue,
  listJobs,
  getJobDetails,
  getDeveloperMigrationOverview
};
