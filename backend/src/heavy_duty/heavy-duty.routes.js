'use strict';

const express = require('express');
const { z } = require('zod');
const controller = require('./heavy-duty.controller');
const { authenticate } = require('../middleware/auth.middleware');
const { enforceTenantIsolation } = require('../middleware/tenant-isolation.middleware');
const { requirePermission } = require('../middleware/rbac.middleware');
const { validateRequest } = require('../middleware/validation.middleware');

const router = express.Router();

const profileSchema = z.object({
  equipmentCategory: z.enum([
    'EXCAVATION', 'EARTHMOVING', 'MINING', 'CONSTRUCTION', 'ROAD_CONSTRUCTION',
    'TRANSPORTATION', 'AGRICULTURE', 'MATERIAL_HANDLING', 'INDUSTRIAL', 'SPECIAL_EQUIPMENT'
  ]),
  ratedHydraulicPressureBar: z.number().positive().optional(),
  ratedLoadTonnes: z.number().positive().optional(),
  undercarriageType: z.string().max(60).optional(),
  externalSensorsAttached: z.array(z.string()).optional()
});

const excavator15PtSchema = z.object({
  scanId: z.string().uuid().optional().nullable(),
  isolatedSource: z.enum([
    'HYDRAULIC_PUMP', 'DAMAGED_HOSE', 'FAULTY_SENSOR', 'ELECTRICAL_CONNECTION',
    'WORN_MECHANICAL', 'ENGINE_ECM', 'NORMAL', 'REQUIRES_FURTHER_TEST'
  ]).optional(),
  summary: z.string().max(1000).optional(),
  items: z.array(
    z.object({
      pointCode: z.string().min(2).max(60),
      status: z.enum(['NORMAL', 'WARNING', 'FAULT_DETECTED', 'REQUIRES_INSPECTION']),
      severity: z.enum(['CRITICAL', 'HIGH', 'MEDIUM', 'LOW']).default('LOW'),
      notes: z.string().min(2).max(500)
    })
  ).length(15)
});

const hydraulicSchema = z.object({
  mainPumpPressureBar: z.number().nonnegative().optional(),
  pilotPressureBar: z.number().nonnegative().optional(),
  oilTempC: z.number().optional(),
  flowRateLpm: z.number().nonnegative().optional(),
  filterDifferentialBar: z.number().nonnegative().optional(),
  cylinderLeakDetected: z.boolean().optional(),
  valveDriftDetected: z.boolean().optional()
});

const wearSchema = z.object({
  componentGroup: z.enum(['BEARINGS', 'GEARS', 'TRACK_CHAINS', 'ROLLERS_SPROCKETS', 'SWING_BEARING', 'TRAVEL_MOTOR', 'BRAKES', 'STRUCTURAL_PINS']),
  wearPercent: z.number().min(0).max(100),
  vibrationMmS: z.number().nonnegative().optional(),
  notes: z.string().min(3).max(500)
});

const loadSchema = z.object({
  measuredLoadTonnes: z.number().nonnegative(),
  ratedCapacityTonnes: z.number().positive(),
  operatingDutyCycle: z.enum(['LIGHT', 'NORMAL', 'HEAVY', 'SEVERE']).optional()
});

const structuralSchema = z.object({
  structureZone: z.string().min(2).max(120),
  crackDetected: z.boolean().optional(),
  deformationDetected: z.boolean().optional(),
  corrosionLevel: z.enum(['NONE', 'MINOR', 'MODERATE', 'SEVERE']).optional(),
  imageEvidenceUrls: z.array(z.string()).optional(),
  findings: z.string().min(4).max(1000)
});

router.use(authenticate, enforceTenantIsolation);

router.get('/profiles', controller.listProfiles);
router.post('/machines/:machineId/profile', requirePermission('diagnostics:heavy_duty'), validateRequest(profileSchema), controller.setProfile);
router.get('/machines/:machineId/dashboard', controller.getDashboard);

router.post('/machines/:machineId/excavator-15pt', requirePermission('diagnostics:heavy_duty'), validateRequest(excavator15PtSchema), controller.postExcavator15Pt);
router.post('/machines/:machineId/hydraulics', requirePermission('diagnostics:heavy_duty'), validateRequest(hydraulicSchema), controller.postHydraulics);
router.post('/machines/:machineId/wear', requirePermission('diagnostics:heavy_duty'), validateRequest(wearSchema), controller.postWear);
router.post('/machines/:machineId/load', requirePermission('diagnostics:heavy_duty'), validateRequest(loadSchema), controller.postLoad);
router.post('/machines/:machineId/structural', requirePermission('diagnostics:heavy_duty'), validateRequest(structuralSchema), controller.postStructural);

module.exports = router;
