'use strict';

const express = require('express');
const { z } = require('zod');
const controller = require('./machines.controller');
const { authenticate } = require('../middleware/auth.middleware');
const { enforceTenantIsolation } = require('../middleware/tenant-isolation.middleware');
const { requirePermission } = require('../middleware/rbac.middleware');
const { validateRequest } = require('../middleware/validation.middleware');

const router = express.Router();

const manufacturerSchema = z.object({
  code: z.string().min(2).max(40),
  name: z.string().min(2).max(140),
  sector: z.enum(['AUTOMOTIVE', 'ELECTRIC_VEHICLE', 'HEAVY_DUTY', 'INDUSTRIAL', 'ELECTRONICS', 'AGRICULTURAL', 'MEDICAL_LAB']),
  country: z.string().max(80).optional(),
  licensedDiagnosticSupport: z.boolean().optional()
});

const modelSchema = z.object({
  manufacturerId: z.string().uuid(),
  modelCode: z.string().min(2).max(80),
  modelName: z.string().min(2).max(160),
  machineCategory: z.enum([
    'CAR', 'BUS', 'TRUCK', 'MOTORCYCLE', 'ELECTRIC_VEHICLE', 'HYBRID_VEHICLE', 'AUTONOMOUS_VEHICLE',
    'HEAVY_EXCAVATOR', 'BULLDOZER', 'WHEEL_LOADER', 'MOTOR_GRADER', 'MINING_HAUL_TRUCK', 'CRANE',
    'BACKHOE_LOADER', 'ROAD_PAVER', 'AGRICULTURAL_TRACTOR', 'FORKLIFT', 'GENERATOR',
    'INDUSTRIAL_MACHINE', 'COMPUTER_LAPTOP', 'SMARTPHONE_TABLET', 'ELECTRONIC_EQUIPMENT', 'MEDICAL_LAB'
  ]),
  heavyCategory: z.enum([
    'EXCAVATION', 'EARTHMOVING', 'MINING', 'CONSTRUCTION', 'ROAD_CONSTRUCTION',
    'TRANSPORTATION', 'AGRICULTURE', 'MATERIAL_HANDLING', 'INDUSTRIAL', 'SPECIAL_EQUIPMENT'
  ]).optional().nullable(),
  powertrainType: z.enum(['PETROL', 'DIESEL', 'HYBRID', 'ELECTRIC', 'HYDRAULIC_DIESEL', 'AC_DC_ELECTRONIC', 'AUTONOMOUS_EV'])
});

const generationSchema = z.object({
  modelId: z.string().uuid(),
  generationCode: z.string().min(2).max(60),
  yearStart: z.number().int().min(1950).max(2100),
  yearEnd: z.number().int().min(1950).max(2100).optional().nullable(),
  blueprintRevision: z.string().max(32).optional(),
  constructionSummary: z.string().min(5).max(1000),
  specifications: z.record(z.any()).optional()
});

const registerMachineSchema = z.object({
  modelId: z.string().uuid().optional(),
  generationId: z.string().uuid(),
  vinOrSerial: z.string().min(3).max(120),
  registrationPlate: z.string().max(60).optional(),
  productionYear: z.number().int().min(1950).max(2100),
  operatingHours: z.number().nonnegative().optional(),
  odometerKm: z.number().nonnegative().optional(),
  ownerUserId: z.string().uuid().optional(),
  assignedOperatorId: z.string().uuid().optional(),
  metadata: z.record(z.any()).optional()
});

const updateMachineSchema = z.object({
  registrationPlate: z.string().max(60).optional(),
  operatingHours: z.number().nonnegative().optional(),
  odometerKm: z.number().nonnegative().optional(),
  ownerUserId: z.string().uuid().optional(),
  assignedOperatorId: z.string().uuid().optional()
});

const failureHistorySchema = z.object({
  componentId: z.string().uuid(),
  failureMode: z.string().min(2).max(180),
  operatingHoursAtFailure: z.number().nonnegative().optional(),
  confirmed: z.boolean().optional(),
  resolutionSummary: z.string().max(500).optional()
});

router.use(authenticate, enforceTenantIsolation);

router.get('/catalog', controller.catalog);
router.post('/catalog/manufacturers', requirePermission('machines:manage'), validateRequest(manufacturerSchema), controller.addManufacturer);
router.post('/catalog/models', requirePermission('machines:manage'), validateRequest(modelSchema), controller.addModel);
router.post('/catalog/generations', requirePermission('machines:manage'), validateRequest(generationSchema), controller.addGeneration);

router.get('/', controller.list);
router.post('/', validateRequest(registerMachineSchema), controller.register);
router.get('/:machineId', controller.getOne);
router.patch('/:machineId', validateRequest(updateMachineSchema), controller.update);
router.get('/:machineId/failure-history', controller.getFailureHistory);
router.post('/:machineId/failure-history', validateRequest(failureHistorySchema), controller.postFailureHistory);

module.exports = router;
