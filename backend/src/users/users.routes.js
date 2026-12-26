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
  requireCameraPhoto: z.boolean().optional().default(true),
  maxGpsAccuracyMeters: z.number().int().min(5).max(5000).optional().default(100),
  maxLocationAgeSeconds: z.number().int().min(10).max(600).optional().default(90),
  enforceGeofence: z.boolean().optional().default(true),
  requireClockOutPhoto: z.boolean().optional().default(true),
  detectMockLocations: z.boolean().optional().default(true),
  allowManualOverride: z.boolean().optional().default(true),
  allowOfflineExceptionQueue: z.boolean().optional().default(true)
});

const attendanceAuthorizeSchema = z.object({
  actionType: z.enum(['CLOCK_IN', 'CLOCK_OUT']),
  latitude: z.number().min(-90).max(90),
  longitude: z.number().min(-180).max(180),
  gpsAccuracyMeters: z.number().nonnegative().optional().nullable(),
  locationTimestampMs: z.number().optional().nullable(),
  isMockLocation: z.boolean().optional().default(false),
  deviceFingerprint: z.string().max(255).optional().nullable(),
  ttlSeconds: z.number().int().min(15).max(180).optional()
});

const attendanceClockSchema = z.object({
  actionType: z.enum(['CLOCK_IN', 'CLOCK_OUT']),
  latitude: z.number().min(-90).max(90),
  longitude: z.number().min(-180).max(180),
  gpsAccuracyMeters: z.number().nonnegative().optional().nullable(),
  locationTimestampMs: z.number().optional().nullable(),
  isMockLocation: z.boolean().optional().default(false),
  captureToken: z.string().max(200).optional().nullable(),
  photoDataUrl: z.string().max(1300000).optional().nullable(),
  deviceFingerprint: z.string().max(255).optional().nullable()
});

const attendanceLocationCreateSchema = z.object({
  locationCode: z.string().min(2).max(64).optional(),
  locationName: z.string().min(2).max(180),
  branchName: z.string().min(2).max(140).optional(),
  latitude: z.number().min(-90).max(90),
  longitude: z.number().min(-180).max(180),
  allowedRadiusMeters: z.number().int().min(10).max(50000).optional().default(150),
  maxGpsAccuracyMeters: z.number().int().min(5).max(5000).optional().default(100),
  maxLocationAgeSeconds: z.number().int().min(10).max(600).optional().default(90),
  status: z.enum(['ACTIVE', 'INACTIVE', 'SUSPENDED']).optional().default('ACTIVE'),
  isPrimary: z.boolean().optional().default(false)
});

const attendanceLocationUpdateSchema = z.object({
  locationName: z.string().min(2).max(180).optional(),
  branchName: z.string().min(2).max(140).optional(),
  latitude: z.number().min(-90).max(90).optional(),
  longitude: z.number().min(-180).max(180).optional(),
  allowedRadiusMeters: z.number().int().min(10).max(50000).optional(),
  maxGpsAccuracyMeters: z.number().int().min(5).max(5000).optional(),
  maxLocationAgeSeconds: z.number().int().min(10).max(600).optional(),
  status: z.enum(['ACTIVE', 'INACTIVE', 'SUSPENDED']).optional()
});

const attendanceAssignSchema = z.object({
  userId: z.string().uuid(),
  isActive: z.boolean().optional().default(true)
});

const attendanceExceptionCreateSchema = z.object({
  locationId: z.string().uuid().optional().nullable(),
  actionType: z.enum(['CLOCK_IN', 'CLOCK_OUT']),
  exceptionCategory: z.enum([
    'GPS_SIGNAL_FAILURE', 'DEVICE_MALFUNCTION', 'CAMERA_MALFUNCTION',
    'INTERNET_INTERRUPTION', 'EMERGENCY_OFFSITE_DUTY', 'AUTHORIZED_OFFSITE', 'APPROVED_REMOTE_WORK'
  ]),
  reason: z.string().min(5).max(1000),
  requestedForDate: z.string().max(20).optional().nullable(),
  supportingNotes: z.string().max(1000).optional().nullable(),
  offlineCapturedAt: z.string().optional().nullable(),
  reportedLatitude: z.number().min(-90).max(90).optional().nullable(),
  reportedLongitude: z.number().min(-180).max(180).optional().nullable()
});

const attendanceExceptionReviewSchema = z.object({
  decision: z.enum(['APPROVED', 'REJECTED']),
  reviewNotes: z.string().max(1000).optional()
});

// Live Online Presence & Profile Directory (accessible to all 6 approved organization roles)
router.get('/online', authenticate, enforceTenantIsolation, controller.getOnlineUsers);
router.get('/online/:id/profile', authenticate, enforceTenantIsolation, controller.getOnlineUserProfile);
router.post('/presence/heartbeat', authenticate, enforceTenantIsolation, validateRequest(presenceHeartbeatSchema), controller.presenceHeartbeat);

// Universal Geolocation & Camera Attendance Security Engine (Command 3 — Multi-Branch, Single-Use Camera Tokens, Anti-Spoofing, Exceptions)
router.get('/attendance/policy', authenticate, enforceTenantIsolation, controller.getAttendancePolicy);
router.put('/attendance/policy', authenticate, enforceTenantIsolation, requireRole(ROLES.TENANT_ADMIN), validateRequest(attendancePolicySchema), controller.updateAttendancePolicy);
router.get('/attendance/locations', authenticate, enforceTenantIsolation, controller.listAttendanceLocations);
router.post('/attendance/locations', authenticate, enforceTenantIsolation, requireRole(ROLES.TENANT_ADMIN), validateRequest(attendanceLocationCreateSchema), controller.createAttendanceLocation);
router.patch('/attendance/locations/:locationId', authenticate, enforceTenantIsolation, requireRole(ROLES.TENANT_ADMIN), validateRequest(attendanceLocationUpdateSchema), controller.updateAttendanceLocation);
router.get('/attendance/assignments', authenticate, enforceTenantIsolation, requireRole(ROLES.TENANT_ADMIN), controller.listAttendanceAssignments);
router.post('/attendance/locations/:locationId/assign', authenticate, enforceTenantIsolation, requireRole(ROLES.TENANT_ADMIN), validateRequest(attendanceAssignSchema), controller.assignAttendanceLocation);
router.get('/attendance/geofence-check', authenticate, enforceTenantIsolation, controller.checkAttendanceGeofence);
router.post('/attendance/authorize-capture', authenticate, enforceTenantIsolation, validateRequest(attendanceAuthorizeSchema), controller.authorizeAttendanceCapture);
router.post('/attendance/clock-verified', authenticate, enforceTenantIsolation, validateRequest(attendanceClockSchema), controller.recordVerifiedAttendanceClock);
router.post('/attendance/clock', authenticate, enforceTenantIsolation, validateRequest(attendanceClockSchema), controller.recordAttendanceClock);
router.get('/attendance/exceptions', authenticate, enforceTenantIsolation, controller.listAttendanceExceptions);
router.post('/attendance/exceptions', authenticate, enforceTenantIsolation, validateRequest(attendanceExceptionCreateSchema), controller.submitAttendanceException);
router.patch('/attendance/exceptions/:exceptionId/review', authenticate, enforceTenantIsolation, requireRole(ROLES.TENANT_ADMIN), validateRequest(attendanceExceptionReviewSchema), controller.reviewAttendanceException);
router.get('/attendance/security-events', authenticate, enforceTenantIsolation, requireRole(ROLES.TENANT_ADMIN), controller.listAttendanceSecurityEvents);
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
