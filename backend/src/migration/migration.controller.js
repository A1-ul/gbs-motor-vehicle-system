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

async function approveJob(req, res, next) {
  try {
    const out = await svc.approveAndExecuteMigrationJob(req.tenantId, req.user, req.params.jobId, req.body || {});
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

module.exports = {
  list,
  getOne,
  createJob,
  mapJob,
  previewJob,
  approveJob,
  rollbackJob
};
