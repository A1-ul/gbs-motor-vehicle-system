'use strict';

const express = require('express');
const { z } = require('zod');
const controller = require('./parts.controller');
const { authenticate } = require('../middleware/auth.middleware');
const { enforceTenantIsolation } = require('../middleware/tenant-isolation.middleware');
const { requirePermission } = require('../middleware/rbac.middleware');
const { validateRequest } = require('../middleware/validation.middleware');

const router = express.Router();

const addPartSchema = z.object({
  partNumber: z.string().min(2).max(100),
  partName: z.string().min(2).max(180),
  manufacturerName: z.string().min(2).max(140),
  classification: z.enum(['OEM', 'APPROVED_REPLACEMENT', 'AFTERMARKET']),
  specifications: z.record(z.any()).optional(),
  estimatedUnitCostUsd: z.number().nonnegative().optional().nullable(),
  pricingVerified: z.boolean().optional(),
  componentId: z.string().uuid().optional(),
  generationId: z.string().uuid().optional(),
  isCompatible: z.boolean().optional(),
  compatibilityNotes: z.string().max(400).optional()
});

const verifyCompatSchema = z.object({
  sparePartId: z.string().uuid(),
  componentId: z.string().uuid(),
  machineId: z.string().uuid().optional(),
  generationId: z.string().uuid().optional()
});

const recommendationSchema = z.object({
  faultId: z.string().uuid(),
  componentId: z.string().uuid().optional().nullable(),
  recommendedAction: z.enum([
    'CLEANING', 'CALIBRATION', 'ADJUSTMENT', 'SERVICING',
    'COMPONENT_REPAIR', 'SMALLEST_COMPONENT_REPLACEMENT', 'ASSEMBLY_REPLACEMENT_CONFIRMED', 'NOT_YET_CONFIRMED'
  ]),
  recommendedSparePartId: z.string().uuid().optional().nullable(),
  estimatedPartsCostUsd: z.number().nonnegative().optional().nullable(),
  estimatedLaborHours: z.number().nonnegative().optional().nullable(),
  justification: z.string().min(5).max(1000)
});

router.use(authenticate, enforceTenantIsolation);

router.get('/catalog', controller.getCatalog);
router.post('/catalog', requirePermission('parts:verify_compatibility'), validateRequest(addPartSchema), controller.postPart);
router.post('/compatibility/verify', requirePermission('parts:verify_compatibility'), validateRequest(verifyCompatSchema), controller.verifyCompat);
router.post('/recommendations', requirePermission('parts:verify_compatibility'), validateRequest(recommendationSchema), controller.postRecommendation);
router.get('/faults/:faultId/recommendations', controller.getRecommendations);

module.exports = router;
