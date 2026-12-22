'use strict';

const express = require('express');
const { z } = require('zod');
const controller = require('./cde-conferencing.controller');
const { authenticateCentralDeveloper } = require('../identity/cde-auth.middleware');
const { requireCentralRole } = require('../governance/cde-rbac.middleware');
const { validateRequest } = require('../../middleware/validation.middleware');

const router = express.Router();

const createRoomSchema = z.object({
  title: z.string().min(3).max(200),
  callMode: z.enum(['VOICE_ONLY', 'VIDEO_AND_VOICE', 'MULTI_TENANT_CONFERENCE']).optional().default('VIDEO_AND_VOICE'),
  scheduledFor: z.string().optional().nullable(),
  waitingRoomEnabled: z.boolean().optional().default(true),
  recordingEnabled: z.boolean().optional().default(false),
  recordingAuthorized: z.boolean().optional().default(false),
  recordingDisclosed: z.boolean().optional().default(false),
  recordingLegallyPermitted: z.boolean().optional().default(false),
  tenantIds: z.array(z.string().uuid()).optional()
});

const inviteSchema = z.object({
  tenantIds: z.array(z.string().uuid()).optional(),
  customInvitees: z.array(z.object({
    displayName: z.string().min(2).max(160),
    email: z.string().email()
  })).optional()
});

const joinPublicSchema = z.object({
  inviteCode: z.string().max(128).optional().nullable()
});

const mediaSchema = z.object({
  cameraEnabled: z.boolean().optional(),
  micEnabled: z.boolean().optional(),
  screenShareEnabled: z.boolean().optional()
});

const qualitySchema = z.object({
  rttMs: z.number().min(0).max(60000),
  packetLossPercent: z.number().min(0).max(100),
  bitrateKbps: z.number().min(0).max(100000),
  qualityTier: z.enum(['EXCELLENT', 'GOOD', 'FAIR', 'POOR']).optional()
});

const reasonSchema = z.object({
  reason: z.string().max(400).optional()
});

// Invited Tenant Join-Token Exchange (strictly verifies hashed room invite code; blocks unauthorized callers)
router.post('/rooms/:roomUid/join-token', validateRequest(joinPublicSchema), controller.joinTokenPublic);

// Protected Central Developer Conferencing Controls
router.use(authenticateCentralDeveloper);

router.get('/infrastructure', controller.infrastructure);
router.get('/rooms', controller.listRooms);
router.get('/rooms/:roomUid', controller.getRoom);
router.post('/rooms', requireCentralRole(['DEVELOPER_OWNER', 'SYSTEM_ADMIN', 'SECURITY_ADMIN', 'BILLING_ADMIN']), validateRequest(createRoomSchema), controller.createRoom);
router.post('/rooms/:roomUid/invite', requireCentralRole(['DEVELOPER_OWNER', 'SYSTEM_ADMIN', 'SECURITY_ADMIN', 'BILLING_ADMIN']), validateRequest(inviteSchema), controller.invite);
router.post('/rooms/:roomUid/host-token', controller.joinTokenDeveloper);
router.post('/rooms/:roomUid/participants/:participantId/admit', requireCentralRole(['DEVELOPER_OWNER', 'SYSTEM_ADMIN', 'SECURITY_ADMIN']), controller.admit);
router.patch('/rooms/:roomUid/participants/:participantId/media', validateRequest(mediaSchema), controller.mediaControls);
router.post('/rooms/:roomUid/participants/:participantId/quality', validateRequest(qualitySchema), controller.qualityTelemetry);
router.post('/rooms/:roomUid/participants/:participantId/remove', requireCentralRole(['DEVELOPER_OWNER', 'SYSTEM_ADMIN', 'SECURITY_ADMIN']), validateRequest(reasonSchema), controller.removeParticipant);
router.post('/rooms/:roomUid/terminate', requireCentralRole(['DEVELOPER_OWNER', 'SYSTEM_ADMIN', 'SECURITY_ADMIN']), validateRequest(reasonSchema), controller.terminate);

module.exports = router;
