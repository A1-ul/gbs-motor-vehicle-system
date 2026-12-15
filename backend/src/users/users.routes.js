'use strict';

const express = require('express');
const { z } = require('zod');
const controller = require('./users.controller');
const { authenticate } = require('../middleware/auth.middleware');
const { enforceTenantIsolation } = require('../middleware/tenant-isolation.middleware');
const { requireRole, requirePermission } = require('../middleware/rbac.middleware');
const { validateRequest } = require('../middleware/validation.middleware');
const { ROLES } = require('../config/constants');

const router = express.Router();

const approveSchema = z.object({
  decision: z.enum(['APPROVED', 'REJECTED']),
  reason: z.string().max(300).optional()
});

const statusSchema = z.object({
  accountStatus: z.enum(['ACTIVE', 'INACTIVE', 'DISABLED', 'LOCKED']),
  reason: z.string().max(300).optional()
});

const roleSchema = z.object({
  roleCode: z.string().min(3).max(40),
  reason: z.string().max(300).optional()
});

router.use(authenticate, enforceTenantIsolation, requireRole(ROLES.TENANT_ADMIN));

// Triggered explicitly when Admin clicks the drop-list button to check registers (Step 7)
router.get('/role-counts', requirePermission('users:role_counts_droplist'), controller.getRoleCounts);

router.get('/', requirePermission('users:verify_approve'), controller.listUsers);
router.get('/:id', requirePermission('users:verify_approve'), controller.getUser);
router.patch('/:id/approve', requirePermission('users:verify_approve'), validateRequest(approveSchema), controller.approveUser);
router.patch('/:id/status', requirePermission('users:verify_approve'), validateRequest(statusSchema), controller.updateStatus);
router.patch('/:id/role', requirePermission('users:verify_approve'), validateRequest(roleSchema), controller.updateRole);
router.delete('/:id', requirePermission('users:verify_approve'), controller.deleteUser);

module.exports = router;
