'use strict';

const express = require('express');
const multer = require('multer');
const { z } = require('zod');
const controller = require('./migration.controller');
const { authenticate } = require('../middleware/auth.middleware');
const { enforceTenantIsolation } = require('../middleware/tenant-isolation.middleware');
const { requirePermission } = require('../middleware/rbac.middleware');
const { validateRequest } = require('../middleware/validation.middleware');
const { UPLOAD_POLICY } = require('../../../storage/uploads/upload-policy');

const router = express.Router();

const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: UPLOAD_POLICY.maxFileSizeBytes }
});

const projectCreateSchema = z.object({
  projectName: z.string().min(2).max(180),
  institutionName: z.string().min(2).max(200).optional(),
  institutionType: z.string().max(80).optional(),
  gbsProductCode: z.string().max(64).optional(),
  legacySystemName: z.string().min(2).max(180),
  legacyDatabaseType: z.string().max(80).optional(),
  authorizedRepresentative: z.string().min(2).max(180).optional(),
  departmentsScope: z.array(z.string()).optional(),
  dataCategories: z.array(z.string()).optional(),
  cutoverMode: z.enum(['PHASED_SYNC', 'ONE_TIME']).optional(),
  notes: z.string().max(2000).optional().nullable()
});

const projectUpdateSchema = z.object({
  projectStatus: z.enum([
    'DRAFT', 'INITIATED', 'SOURCE_RECEIVED', 'PROFILING_IN_PROGRESS', 'MAPPING_IN_PROGRESS',
    'READY_FOR_TEST_MIGRATION', 'TEST_MIGRATION_COMPLETED', 'VALIDATION_FAILED', 'CORRECTION_REQUIRED',
    'APPROVED_FOR_EXECUTION', 'MIGRATION_IN_PROGRESS', 'RECONCILIATION_IN_PROGRESS',
    'AWAITING_INSTITUTIONAL_ACCEPTANCE', 'COMPLETED', 'COMPLETED_WITH_EXCEPTIONS', 'ROLLED_BACK', 'CANCELLED'
  ]).optional(),
  cutoverMode: z.enum(['PHASED_SYNC', 'ONE_TIME']).optional(),
  notes: z.string().max(2000).optional().nullable()
});

const mapSchema = z.object({
  fieldMapping: z.record(z.string()),
  roleMapping: z.record(z.string()).optional().nullable(),
  recordCategory: z.enum(['ACTIVE', 'HISTORICAL', 'ARCHIVED_DOCUMENT']).optional(),
  saveTemplateName: z.string().min(2).max(140).optional().nullable()
});

const approveSchema = z.object({
  executeImmediately: z.boolean().optional(),
  requireExplicitBackup: z.boolean().optional()
});

const signoffSchema = z.object({
  signedByName: z.string().min(2).max(180).optional(),
  signedByRole: z.string().max(80).optional(),
  notes: z.string().max(2000).optional(),
  withExceptions: z.boolean().optional()
});

const issueCreateSchema = z.object({
  projectId: z.string().uuid().optional().nullable(),
  jobId: z.string().uuid().optional().nullable(),
  severity: z.enum(['LOW', 'MEDIUM', 'HIGH', 'CRITICAL']).optional(),
  category: z.string().max(48).optional(),
  title: z.string().min(3).max(200),
  description: z.string().min(3).max(4000),
  affectedEntity: z.string().max(40).optional().nullable(),
  affectedRecordRef: z.string().max(120).optional().nullable()
});

const issueUpdateSchema = z.object({
  status: z.enum(['OPEN', 'INVESTIGATING', 'RESOLVED', 'CLOSED']).optional(),
  resolutionNotes: z.string().max(4000).optional().nullable()
});

router.use(authenticate, enforceTenantIsolation, requirePermission('migration:execute_tenant'));

// Phase 2 & 18: Institutional Migration Projects
router.get('/projects', controller.listProjects);
router.post('/projects', validateRequest(projectCreateSchema), controller.createProject);
router.patch('/projects/:projectId', validateRequest(projectUpdateSchema), controller.updateProject);

// Core 12-Stage + Continuity Migration Jobs
router.get('/jobs', controller.list);
router.post('/jobs', upload.single('file'), controller.createJob);
router.get('/jobs/:jobId', controller.getOne);
router.get('/jobs/:jobId/profile', controller.getProfile);
router.post('/jobs/:jobId/map', validateRequest(mapSchema), controller.mapJob);
router.post('/jobs/:jobId/preview', controller.previewJob);
router.post('/jobs/:jobId/prepare-backup', controller.prepareBackup);
router.post('/jobs/:jobId/approve', validateRequest(approveSchema), controller.approveJob);
router.post('/jobs/:jobId/retry', validateRequest(approveSchema), controller.retryJob);
router.post('/jobs/:jobId/rollback', controller.rollbackJob);
router.post('/jobs/:jobId/reconcile', controller.reconcileJob);
router.post('/jobs/:jobId/certify-signoff', validateRequest(signoffSchema), controller.certifyJobSignoff);
router.get('/jobs/:jobId/report.pdf', controller.downloadReportPdf);

// Phase 3D & 14: Historical Records & Document Archive Vault
router.get('/archives', controller.listArchives);
router.post('/archives', upload.single('file'), controller.uploadArchive);
router.get('/archives/:archiveId/download', controller.downloadArchive);

// Phase 17: Post-Migration Issues & Tracking
router.get('/issues', controller.listIssues);
router.post('/issues', validateRequest(issueCreateSchema), controller.createIssue);
router.patch('/issues/:issueId', validateRequest(issueUpdateSchema), controller.updateIssue);

module.exports = router;
