'use strict';

const express = require('express');
const multer = require('multer');
const { z } = require('zod');
const svc = require('./migration.service');
const { validateRequest } = require('../middleware/validation.middleware');
const { UPLOAD_POLICY } = require('../../../storage/uploads/upload-policy');

const router = express.Router();

const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: UPLOAD_POLICY.maxFileSizeBytes }
});

const devProjectCreateSchema = z.object({
  tenantId: z.string().uuid(),
  projectName: z.string().min(2).max(180),
  institutionName: z.string().min(2).max(200).optional(),
  institutionType: z.string().max(80).optional(),
  legacySystemName: z.string().min(2).max(180),
  legacyDatabaseType: z.string().max(80).optional(),
  authorizedRepresentative: z.string().min(2).max(180).optional(),
  departmentsScope: z.array(z.string()).optional(),
  dataCategories: z.array(z.string()).optional(),
  cutoverMode: z.enum(['PHASED_SYNC', 'ONE_TIME']).optional(),
  notes: z.string().max(2000).optional().nullable()
});

const mapSchema = z.object({
  fieldMapping: z.record(z.string()),
  roleMapping: z.record(z.string()).optional().nullable(),
  recordCategory: z.enum(['ACTIVE', 'HISTORICAL', 'ARCHIVED_DOCUMENT']).optional(),
  saveTemplateName: z.string().min(2).max(140).optional().nullable()
});

// Cross-Tenant Developer Migration Oversight (Command 4 Section 6 & Page 1)
router.get('/overview', async (req, res, next) => {
  try {
    const out = await svc.getDeveloperMigrationOverview({
      tenantId: req.query.tenantId || null,
      status: req.query.status || null
    });
    res.status(200).json({ success: true, ...out });
  } catch (err) {
    next(err);
  }
});

// Developer-Assisted Tenant Migration Project Initiation (strictly scoped to explicit tenantId)
router.post('/projects', validateRequest(devProjectCreateSchema), async (req, res, next) => {
  try {
    const project = await svc.createMigrationProject(req.body.tenantId, req.developer, req.body, { isDeveloper: true });
    res.status(201).json({ success: true, project });
  } catch (err) {
    next(err);
  }
});

// Developer-Assisted Tenant Job Upload, Mapping, Preview, Backup, Execution, Reconciliation & Report
router.post('/tenants/:tenantId/jobs', upload.single('file'), async (req, res, next) => {
  try {
    let directRows = req.body.rows;
    if (typeof directRows === 'string') {
      try { directRows = JSON.parse(directRows); } catch (_) { directRows = null; }
    }
    const out = await svc.createMigrationJob(req.params.tenantId, req.developer, {
      sourceFormat: req.body.sourceFormat,
      targetEntity: req.body.targetEntity,
      projectId: req.body.projectId || null,
      recordCategory: req.body.recordCategory || 'ACTIVE',
      originalFilename: (req.file && req.file.originalname) || req.body.originalFilename,
      fileBuffer: req.file ? req.file.buffer : null,
      textContent: req.body.textContent || null,
      directRows
    }, { isDeveloper: true });
    res.status(201).json({ success: true, ...out });
  } catch (err) {
    next(err);
  }
});

router.get('/tenants/:tenantId/jobs/:jobId', async (req, res, next) => {
  try {
    const out = await svc.getJobDetails(req.params.tenantId, req.params.jobId);
    res.status(200).json({ success: true, ...out });
  } catch (err) {
    next(err);
  }
});

router.post('/tenants/:tenantId/jobs/:jobId/map', validateRequest(mapSchema), async (req, res, next) => {
  try {
    const job = await svc.configureJobMapping(req.params.tenantId, req.developer, req.params.jobId, req.body, { isDeveloper: true });
    res.status(200).json({ success: true, job });
  } catch (err) {
    next(err);
  }
});

router.post('/tenants/:tenantId/jobs/:jobId/preview', async (req, res, next) => {
  try {
    const out = await svc.generateMigrationPreview(req.params.tenantId, req.params.jobId);
    res.status(200).json({ success: true, ...out });
  } catch (err) {
    next(err);
  }
});

router.post('/tenants/:tenantId/jobs/:jobId/prepare-backup', async (req, res, next) => {
  try {
    const out = await svc.preparePreMigrationBackup(req.params.tenantId, req.developer, req.params.jobId, req.body || {}, { isDeveloper: true });
    res.status(200).json({ success: true, ...out });
  } catch (err) {
    next(err);
  }
});

router.post('/tenants/:tenantId/jobs/:jobId/approve', async (req, res, next) => {
  try {
    const out = await svc.approveAndExecuteMigrationJob(req.params.tenantId, req.developer, req.params.jobId, req.body || {}, { isDeveloper: true });
    res.status(200).json({ success: true, ...out });
  } catch (err) {
    next(err);
  }
});

router.post('/tenants/:tenantId/jobs/:jobId/reconcile', async (req, res, next) => {
  try {
    const reconciliation = await svc.reconcileMigrationJob(req.params.tenantId, req.developer, req.params.jobId, { isDeveloper: true });
    res.status(200).json({ success: true, reconciliation });
  } catch (err) {
    next(err);
  }
});

router.post('/tenants/:tenantId/jobs/:jobId/rollback', async (req, res, next) => {
  try {
    const out = await svc.rollbackMigrationJob(req.params.tenantId, req.developer, req.params.jobId, { isDeveloper: true });
    res.status(200).json({ success: true, ...out });
  } catch (err) {
    next(err);
  }
});

router.get('/tenants/:tenantId/jobs/:jobId/report.pdf', async (req, res, next) => {
  try {
    const { buffer, filename } = await svc.generateMigrationReportPdf(req.params.tenantId, req.params.jobId);
    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
    res.status(200).send(buffer);
  } catch (err) {
    next(err);
  }
});

router.patch('/tenants/:tenantId/issues/:issueId', async (req, res, next) => {
  try {
    const issue = await svc.updateMigrationIssue(req.params.tenantId, req.developer, req.params.issueId, req.body || {}, { isDeveloper: true });
    res.status(200).json({ success: true, issue });
  } catch (err) {
    next(err);
  }
});

module.exports = router;
