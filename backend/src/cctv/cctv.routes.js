'use strict';

const express = require('express');
const { z } = require('zod');
const controller = require('./cctv.controller');
const { authenticate } = require('../middleware/auth.middleware');
const { enforceTenantIsolation } = require('../middleware/tenant-isolation.middleware');
const { requireRole } = require('../middleware/rbac.middleware');
const { validateRequest } = require('../middleware/validation.middleware');
const { ROLES } = require('../config/constants');

const router = express.Router();

const WORKSHOP_CAMERA_ROLES = [
  ROLES.TENANT_ADMIN,
  ROLES.ENGINEER,
  ROLES.MECHANIC,
  ROLES.MANUFACTURER_TECH,
  ROLES.OPERATOR
];

const feedSchema = z.object({
  cameraLabel: z.string().min(2).max(160),
  deviceType: z.enum(['DESKTOP_WEBCAM', 'MOBILE_FRONT', 'MOBILE_REAR', 'WORKSHOP_BAY_CAM', 'IP_BRIDGE']).optional().default('DESKTOP_WEBCAM'),
  locationZone: z.string().min(2).max(160).optional().default('Main Workshop Bay'),
  facingMode: z.enum(['user', 'environment', 'external']).optional().default('environment'),
  deviceId: z.string().max(180).optional(),
  machineId: z.string().uuid().optional().nullable(),
  streamStatus: z.enum(['ONLINE', 'RECORDING', 'STANDBY', 'OFFLINE']).optional().default('ONLINE'),
  latestSnapshotDataUrl: z.string().max(950000).optional().nullable()
});

const footageSchema = z.object({
  cameraFeedId: z.string().uuid().optional().nullable(),
  captureMode: z.enum(['VIDEO_CLIP', 'SNAPSHOT']).optional().default('VIDEO_CLIP'),
  saveDecision: z.enum(['SAVED', 'IGNORED_BY_OPERATOR']),
  durationSeconds: z.number().min(0).max(1800).optional().default(0),
  mediaDataUrl: z.string().max(6 * 1024 * 1024 + 512).optional().nullable(),
  thumbnailDataUrl: z.string().max(950000).optional().nullable(),
  bayLocation: z.string().max(160).optional().nullable(),
  gpsLatitude: z.number().min(-90).max(90).optional().nullable(),
  gpsLongitude: z.number().min(-180).max(180).optional().nullable(),
  notes: z.string().max(500).optional().nullable()
});

const clipIdParams = z.object({
  clipId: z.string().uuid()
});

router.use(authenticate, enforceTenantIsolation, requireRole(...WORKSHOP_CAMERA_ROLES));

router.get('/feeds', controller.getFeeds);
router.post('/feeds', validateRequest(feedSchema), controller.upsertFeed);
router.get('/footage', controller.getFootage);
router.post('/footage', validateRequest(footageSchema), controller.postFootageDecision);
router.delete('/footage/:clipId', validateRequest(clipIdParams, 'params'), controller.removeFootage);

module.exports = router;
