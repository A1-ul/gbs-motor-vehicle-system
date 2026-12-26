'use strict';

const svc = require('./migration.service');

const VALID_FORMATS = ['EXCEL', 'CSV', 'JSON', 'SQL', 'API'];
const VALID_ENTITIES = ['MACHINES', 'USERS', 'SPARE_PARTS', 'SERVICE_HISTORY'];

async function list(req, res, next) {
  try {
    const out = await svc.listJobs(req.tenantId);
    res.status(200).json({ success: true, ...out });
  } catch (err) {
    next(err);
  }
}

async function getOne(req, res, next) {
  try {
    const out = await svc.getJobDetails(req.tenantId, req.params.jobId);
    res.status(200).json({ success: true, ...out });
  } catch (err) {
    next(err);
  }
}

async function getProfile(req, res, next) {
  try {
    const out = await svc.getJobProfile(req.tenantId, req.params.jobId);
    res.status(200).json({ success: true, ...out });
  } catch (err) {
    next(err);
  }
}

async function createProject(req, res, next) {
  try {
    const project = await svc.createMigrationProject(req.tenantId, req.user, req.body || {});
    res.status(201).json({ success: true, project });
  } catch (err) {
    next(err);
  }
}

async function listProjects(req, res, next) {
  try {
    const projects = await svc.listMigrationProjects(req.tenantId);
    res.status(200).json({ success: true, projects });
  } catch (err) {
    next(err);
  }
}

async function updateProject(req, res, next) {
  try {
    const project = await svc.updateMigrationProject(req.tenantId, req.user, req.params.projectId, req.body || {});
    res.status(200).json({ success: true, project });
  } catch (err) {
    next(err);
  }
}

async function createJob(req, res, next) {
  try {
    const sourceFormat = String(req.body.sourceFormat || '').toUpperCase();
    const targetEntity = String(req.body.targetEntity || '').toUpperCase();
    if (!VALID_FORMATS.includes(sourceFormat) || !VALID_ENTITIES.includes(targetEntity)) {
      return res.status(400).json({
        success: false,
        error: {
          code: 'VALIDATION_ERROR',
          message: 'Valid sourceFormat (EXCEL, CSV, JSON, SQL, API) and targetEntity (MACHINES, USERS, SPARE_PARTS, SERVICE_HISTORY) are required.'
        }
      });
    }

    let directRows = req.body.rows;
    if (typeof directRows === 'string') {
      try { directRows = JSON.parse(directRows); } catch (_) { directRows = null; }
    }

    const out = await svc.createMigrationJob(req.tenantId, req.user, {
      sourceFormat,
      targetEntity,
      templateId: req.body.templateId || null,
      projectId: req.body.projectId || null,
      recordCategory: req.body.recordCategory || 'ACTIVE',
      originalFilename: (req.file && req.file.originalname) || req.body.originalFilename,
      fileBuffer: req.file ? req.file.buffer : null,
      textContent: req.body.textContent || null,
      directRows
    });
    return res.status(201).json({ success: true, ...out });
  } catch (err) {
    return next(err);
  }
}

async function mapJob(req, res, next) {
  try {
    const job = await svc.configureJobMapping(req.tenantId, req.user, req.params.jobId, req.body);
    res.status(200).json({ success: true, job });
  } catch (err) {
    next(err);
  }
}

async function previewJob(req, res, next) {
  try {
    const out = await svc.generateMigrationPreview(req.tenantId, req.params.jobId);
    res.status(200).json({ success: true, ...out });
  } catch (err) {
    next(err);
  }
}

async function prepareBackup(req, res, next) {
  try {
    const out = await svc.preparePreMigrationBackup(req.tenantId, req.user, req.params.jobId, req.body || {});
    res.status(200).json({ success: true, ...out });
  } catch (err) {
    next(err);
  }
}

async function approveJob(req, res, next) {
  try {
    const out = await svc.approveAndExecuteMigrationJob(req.tenantId, req.user, req.params.jobId, req.body || {});
    res.status(200).json({ success: true, ...out });
  } catch (err) {
    next(err);
  }
}

async function retryJob(req, res, next) {
  try {
    const out = await svc.retryMigrationJob(req.tenantId, req.user, req.params.jobId, req.body || {});
    res.status(200).json({ success: true, ...out });
  } catch (err) {
    next(err);
  }
}

async function rollbackJob(req, res, next) {
  try {
    const out = await svc.rollbackMigrationJob(req.tenantId, req.user, req.params.jobId);
    res.status(200).json({ success: true, ...out });
  } catch (err) {
    next(err);
  }
}

async function reconcileJob(req, res, next) {
  try {
    const reconciliation = await svc.reconcileMigrationJob(req.tenantId, req.user, req.params.jobId);
    res.status(200).json({ success: true, reconciliation });
  } catch (err) {
    next(err);
  }
}

async function certifyJobSignoff(req, res, next) {
  try {
    const reconciliation = await svc.certifyInstitutionalSignoff(req.tenantId, req.user, req.params.jobId, req.body || {});
    res.status(200).json({ success: true, reconciliation });
  } catch (err) {
    next(err);
  }
}

async function downloadReportPdf(req, res, next) {
  try {
    const { buffer, filename } = await svc.generateMigrationReportPdf(req.tenantId, req.params.jobId);
    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
    res.status(200).send(buffer);
  } catch (err) {
    next(err);
  }
}

async function listArchives(req, res, next) {
  try {
    const archives = await svc.listHistoricalArchives(req.tenantId, {
      projectId: req.query.projectId || null,
      search: req.query.search || null
    });
    res.status(200).json({ success: true, archives });
  } catch (err) {
    next(err);
  }
}

async function uploadArchive(req, res, next) {
  try {
    const archive = await svc.uploadHistoricalArchive(req.tenantId, req.user, {
      projectId: req.body.projectId || null,
      jobId: req.body.jobId || null,
      recordCategory: req.body.recordCategory || 'ARCHIVED_DOCUMENT',
      documentTitle: req.body.documentTitle,
      documentType: req.body.documentType || 'LEGACY_REPORT',
      originalFilename: (req.file && req.file.originalname) || req.body.originalFilename,
      mimeType: (req.file && req.file.mimetype) || req.body.mimeType || 'application/octet-stream',
      fileBuffer: req.file ? req.file.buffer : null,
      textContent: req.body.textContent || null,
      linkedEntityType: req.body.linkedEntityType || null,
      linkedRecordId: req.body.linkedRecordId || null,
      legacyReferenceId: req.body.legacyReferenceId || null,
      historicalRecordDate: req.body.historicalRecordDate || null,
      searchableMetadata: req.body.searchableMetadata || {}
    });
    res.status(201).json({ success: true, archive });
  } catch (err) {
    next(err);
  }
}

async function downloadArchive(req, res, next) {
  try {
    const out = await svc.downloadHistoricalArchive(req.tenantId, req.params.archiveId);
    res.setHeader('Content-Type', out.mimeType);
    res.setHeader('Content-Disposition', `attachment; filename="${out.filename.replace(/"/g, '')}"`);
    res.setHeader('X-Content-SHA256', out.sha256);
    res.status(200).send(out.buffer);
  } catch (err) {
    next(err);
  }
}

async function listIssues(req, res, next) {
  try {
    const issues = await svc.listMigrationIssues(req.tenantId, { status: req.query.status || null });
    res.status(200).json({ success: true, issues });
  } catch (err) {
    next(err);
  }
}

async function createIssue(req, res, next) {
  try {
    const issue = await svc.createMigrationIssue(req.tenantId, req.user, req.body || {});
    res.status(201).json({ success: true, issue });
  } catch (err) {
    next(err);
  }
}

async function updateIssue(req, res, next) {
  try {
    const issue = await svc.updateMigrationIssue(req.tenantId, req.user, req.params.issueId, req.body || {});
    res.status(200).json({ success: true, issue });
  } catch (err) {
    next(err);
  }
}

module.exports = {
  list,
  getOne,
  getProfile,
  createProject,
  listProjects,
  updateProject,
  createJob,
  mapJob,
  previewJob,
  prepareBackup,
  approveJob,
  retryJob,
  rollbackJob,
  reconcileJob,
  certifyJobSignoff,
  downloadReportPdf,
  listArchives,
  uploadArchive,
  downloadArchive,
  listIssues,
  createIssue,
  updateIssue
};
