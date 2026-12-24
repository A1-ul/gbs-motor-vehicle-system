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

const presenceHeartbeatSchema = z.object({
  status: z.enum(['ONLINE', 'OFFLINE']).optional().default('ONLINE')
});

const attendancePolicySchema = z.object({
  reportingTime: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/),
  closingTime: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/),
  graceMinutes: z.number().int().min(0).max(180).optional().default(15),
  siteName: z.string().min(2).max(180),
  siteLatitude: z.number().min(-90).max(90),
  siteLongitude: z.number().min(-180).max(180),
  allowedRadiusMeters: z.number().int().min(10).max(50000).optional().default(150),
  requireCameraPhoto: z.boolean().optional().default(true)
});

const attendanceClockSchema = z.object({
  actionType: z.enum(['CLOCK_IN', 'CLOCK_OUT']),
  latitude: z.number().min(-90).max(90),
  longitude: z.number().min(-180).max(180),
  photoDataUrl: z.string().max(1300000).optional().nullable(),
  deviceFingerprint: z.string().max(255).optional().nullable()
});

// Live Online Presence & Profile Directory (accessible to all 6 approved organization roles)
router.get('/online', authenticate, enforceTenantIsolation, controller.getOnlineUsers);
router.get('/online/:id/profile', authenticate, enforceTenantIsolation, controller.getOnlineUserProfile);
router.post('/presence/heartbeat', authenticate, enforceTenantIsolation, validateRequest(presenceHeartbeatSchema), controller.presenceHeartbeat);

// Geofenced Staff Attendance & Camera Picture Proof (Admin sets hours & site map coords; all staff clock in/out)
router.get('/attendance/policy', authenticate, enforceTenantIsolation, controller.getAttendancePolicy);
router.put('/attendance/policy', authenticate, enforceTenantIsolation, requireRole(ROLES.TENANT_ADMIN), validateRequest(attendancePolicySchema), controller.updateAttendancePolicy);
router.get('/attendance/geofence-check', authenticate, enforceTenantIsolation, controller.checkAttendanceGeofence);
router.post('/attendance/clock', authenticate, enforceTenantIsolation, validateRequest(attendanceClockSchema), controller.recordAttendanceClock);
router.get('/attendance/logs', authenticate, enforceTenantIsolation, controller.listAttendanceLogs);

const issueStaffIdSchema = z.object({
  cardTitle: z.string().min(2).max(140).optional(),
  departmentLabel: z.string().min(2).max(120).optional(),
  photoDataUrl: z.string().max(1300000).optional().nullable(),
  expiresAt: z.string().optional().nullable()
});

// Organization Staff Digital ID Cards (all roles can view/download own ID; Admin issues/lists all)
router.get('/staff-ids/me', authenticate, enforceTenantIsolation, controller.getMyStaffIdCard);
router.get('/staff-ids/:userId/pdf', authenticate, enforceTenantIsolation, controller.downloadStaffIdCardPdf);
router.get('/staff-ids/:userId', authenticate, enforceTenantIsolation, controller.getUserStaffIdCard);
router.get('/staff-ids', authenticate, enforceTenantIsolation, requireRole(ROLES.TENANT_ADMIN), controller.listStaffIdCards);
router.post('/staff-ids/:userId', authenticate, enforceTenantIsolation, requireRole(ROLES.TENANT_ADMIN), validateRequest(issueStaffIdSchema), controller.issueStaffIdCard);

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
