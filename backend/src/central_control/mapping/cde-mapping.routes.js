'use strict';

const express = require('express');
const { z } = require('zod');
const controller = require('./cde-mapping.controller');
const { authenticateCentralDeveloper } = require('../identity/cde-auth.middleware');
const { requireCentralRole } = require('../governance/cde-rbac.middleware');
const { validateRequest } = require('../../middleware/validation.middleware');

const router = express.Router();

const locationSchema = z.object({
  country: z.string().min(2).max(80).optional(),
  region: z.string().max(120).optional().nullable(),
  city: z.string().max(120).optional().nullable(),
  registeredAddress: z.string().min(3).max(400),
  latitude: z.number().min(-90).max(90).optional().nullable(),
  longitude: z.number().min(-180).max(180).optional().nullable(),
  locationConsentMode: z.enum(['EXPLICIT_GPS', 'MANUAL_ENTRY']).optional().default('MANUAL_ENTRY'),
  locationSource: z.string().max(40).optional(),
  consentNoticeAcknowledged: z.boolean().optional(),
  changeReason: z.string().max(300).optional()
}).passthrough();

const verifySchema = z.object({
  verificationStatus: z.enum(['VERIFIED', 'NEEDS_CORRECTION']),
  verificationNote: z.string().max(500).optional()
});

router.use(authenticateCentralDeveloper);

router.get('/provider', controller.providerStatus);
router.get('/tenants', controller.listTenantsMap);
router.get('/tenants/:tenantId', controller.getTenantDetail);
router.put('/tenants/:tenantId/location', requireCentralRole(['DEVELOPER_OWNER', 'SYSTEM_ADMIN']), validateRequest(locationSchema), controller.upsertLocation);
router.post('/tenants/:tenantId/verify', requireCentralRole(['DEVELOPER_OWNER', 'SYSTEM_ADMIN']), validateRequest(verifySchema), controller.verifyLocation);

module.exports = router;
