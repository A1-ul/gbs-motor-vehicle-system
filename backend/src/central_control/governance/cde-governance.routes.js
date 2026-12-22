'use strict';

const express = require('express');
const { z } = require('zod');
const controller = require('./cde-governance.controller');
const { authenticateCentralDeveloper } = require('../identity/cde-auth.middleware');
const { requireCentralRole, requireCentralPermission } = require('./cde-rbac.middleware');
const { validateRequest } = require('../../middleware/validation.middleware');

const router = express.Router();

const roleUpdateSchema = z.object({
  roleCode: z.enum(['DEVELOPER_OWNER', 'SECURITY_ADMIN', 'SYSTEM_ADMIN', 'BILLING_ADMIN', 'AUDITOR']),
  reason: z.string().min(3).max(300).optional()
});

const statusUpdateSchema = z.object({
  accountStatus: z.enum(['ACTIVE', 'LOCKED', 'SUSPENDED', 'REVOKED']),
  reason: z.string().min(3).max(300).optional()
});

const createDualApprovalSchema = z.object({
  operationCode: z.enum([
    'CONTROLLED_DELETION',
    'REVOKE_LICENSE',
    'EMERGENCY_LOCKDOWN',
    'ROTATE_ROOT_SECRET',
    'RESTORE_BACKUP',
    'DECOMMISSION_SYSTEM'
  ]),
  targetSystemId: z.string().max(120).optional().nullable(),
  targetTenantId: z.string().uuid().optional().nullable(),
  payload: z.record(z.any()).optional(),
  reason: z.string().min(5).max(500),
  ttlMinutes: z.number().int().min(5).max(1440).optional()
});

const decideDualApprovalSchema = z.object({
  decision: z.enum(['APPROVE', 'REJECT']),
  decisionNote: z.string().max(400).optional()
});

const registerSecretSchema = z.object({
  secretName: z.string().min(3).max(120),
  category: z.string().min(2).max(48),
  storageProvider: z.string().min(2).max(64).optional(),
  rotationIntervalDays: z.number().int().min(7).max(365).optional()
});

const rotateSecretSchema = z.object({
  notes: z.string().max(400).optional()
});

router.use(authenticateCentralDeveloper);

// Role & Account Governance (Strict Anti-Self-Promotion & Last-Owner Protection)
router.patch('/identities/:id/role', requireCentralRole('DEVELOPER_OWNER'), validateRequest(roleUpdateSchema), controller.updateRole);
router.patch('/identities/:id/status', requireCentralRole(['DEVELOPER_OWNER', 'SECURITY_ADMIN']), validateRequest(statusUpdateSchema), controller.updateStatus);

// Dual Approval Engine (High-Impact & Destructive Safeguard)
router.get('/dual-approvals', requireCentralPermission('audit:read'), controller.listDualApprovals);
router.post('/dual-approvals', requireCentralRole(['DEVELOPER_OWNER', 'SECURITY_ADMIN', 'SYSTEM_ADMIN', 'BILLING_ADMIN']), validateRequest(createDualApprovalSchema), controller.createDualApproval);
router.post('/dual-approvals/:id/decide', requireCentralRole(['DEVELOPER_OWNER', 'SECURITY_ADMIN']), validateRequest(decideDualApprovalSchema), controller.decideDualApproval);

// Managed Secrets Metadata & Rotation Governance (Zero Secret Values Stored or Returned)
router.get('/secrets', requireCentralRole(['DEVELOPER_OWNER', 'SECURITY_ADMIN', 'AUDITOR']), controller.listSecrets);
router.post('/secrets', requireCentralRole('DEVELOPER_OWNER'), validateRequest(registerSecretSchema), controller.registerSecret);
router.post('/secrets/:id/rotate', requireCentralRole(['DEVELOPER_OWNER', 'SECURITY_ADMIN']), validateRequest(rotateSecretSchema), controller.rotateSecret);

module.exports = router;
