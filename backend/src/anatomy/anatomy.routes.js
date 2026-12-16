'use strict';

const express = require('express');
const { z } = require('zod');
const controller = require('./anatomy.controller');
const { authenticate } = require('../middleware/auth.middleware');
const { enforceTenantIsolation } = require('../middleware/tenant-isolation.middleware');
const { requirePermission } = require('../middleware/rbac.middleware');
const { validateRequest } = require('../middleware/validation.middleware');

const router = express.Router();

const systemSchema = z.object({
  parentSystemId: z.string().uuid().optional().nullable(),
  systemCode: z.string().min(2).max(60),
  systemName: z.string().min(2).max(140),
  systemCategory: z.enum([
    'CHASSIS', 'ENGINE_MOTOR', 'TRANSMISSION', 'SUSPENSION_STEERING', 'BRAKING',
    'FUEL_BATTERY', 'ELECTRICAL', 'COOLING', 'SENSORS_ECU', 'BODY_INTERIOR',
    'SAFETY_ADAS', 'HYDRAULICS', 'UNDERCARRIAGE', 'SWING_SYSTEM', 'BOOM_ARM', 'MOTHERBOARD_PCB'
  ]),
  description: z.string().min(4).max(1000),
  sortOrder: z.number().int().optional()
});

const blueprintSchema = z.object({
  systemId: z.string().uuid().optional().nullable(),
  blueprintCode: z.string().min(2).max(80),
  title: z.string().min(2).max(180),
  revision: z.string().min(1).max(32),
  cadAssetUrl: z.string().max(500).optional().nullable(),
  wiringDiagramUrl: z.string().max(500).optional().nullable(),
  documentationCompleteness: z.enum(['VERIFIED_COMPLETE', 'PARTIAL_DISCLOSED', 'AWAITING_OEM_DOCUMENTATION']).optional(),
  missingSpecifications: z.array(z.string()).optional()
});

const componentSchema = z.object({
  systemId: z.string().uuid(),
  componentCode: z.string().min(2).max(80),
  name: z.string().min(2).max(160),
  oemPartNumber: z.string().min(1).max(100),
  manufacturerName: z.string().min(2).max(140),
  partClassification: z.enum(['OEM', 'APPROVED_REPLACEMENT', 'AFTERMARKET']).optional(),
  locationDescription: z.string().min(3).max(500),
  assemblyPosition: z.string().min(2).max(160),
  functionDescription: z.string().min(3).max(1000),
  technicalSpecs: z.record(z.any()).optional(),
  posX: z.number().optional(),
  posY: z.number().optional(),
  posZ: z.number().optional(),
  explodeX: z.number().optional(),
  explodeY: z.number().optional(),
  explodeZ: z.number().optional(),
  meshShape: z.enum(['BOX', 'CYLINDER', 'SPHERE', 'TORUS', 'CONE', 'PRISM']).optional(),
  meshColor: z.string().max(16).optional(),
  isSmallestReplaceableUnit: z.boolean().optional(),
  requiresHighVoltageIsolation: z.boolean().optional(),
  requiresHydraulicDepressurization: z.boolean().optional(),
  ratedLifespanHours: z.number().int().positive().optional().nullable()
});

const connectionSchema = z.object({
  sourceComponentId: z.string().uuid(),
  targetComponentId: z.string().uuid(),
  connectionType: z.enum(['MECHANICAL', 'ELECTRICAL_POWER', 'ELECTRICAL_SIGNAL', 'HYDRAULIC_PRESSURE', 'COOLANT_FLOW', 'FUEL_FLOW', 'DATA_BUS']),
  connectorLabel: z.string().max(120).optional(),
  circuitOrLineId: z.string().max(80).optional(),
  notes: z.string().max(500).optional()
});

const twinSyncSchema = z.object({
  componentStates: z.record(z.any()).optional(),
  activeFaultComponentIds: z.array(z.string().uuid()).optional()
});

const validateStepSchema = z.object({
  stepId: z.string().uuid(),
  completedStepNumbers: z.array(z.number().int().positive()).default([])
});

const localizeFaultSchema = z.object({
  symptom: z.string().max(300).optional(),
  subsystemKeyword: z.string().max(120).optional(),
  faultCode: z.string().max(40).optional(),
  suspectedComponentId: z.string().uuid().optional(),
  physicalTestConfirmed: z.boolean().optional()
});

router.use(authenticate, enforceTenantIsolation);

// MAAIE Anatomy & Blueprints (M16, M17 / REQ-019)
router.get('/generations/:generationId/overview', requirePermission('anatomy:full_3d'), controller.getOverview);
router.post('/generations/:generationId/systems', requirePermission('anatomy:full_3d'), validateRequest(systemSchema), controller.addSystem);
router.post('/generations/:generationId/blueprints', requirePermission('anatomy:full_3d'), validateRequest(blueprintSchema), controller.addBlueprint);

// Component Digital Identity, Position & Connections (M04, M20, M21 / REQ-020)
router.post('/generations/:generationId/components', requirePermission('anatomy:full_3d'), validateRequest(componentSchema), controller.addComponent);
router.get('/components/:componentId', requirePermission('anatomy:full_3d'), controller.getComponent);
router.post('/connections', requirePermission('anatomy:full_3d'), validateRequest(connectionSchema), controller.addConnection);
router.get('/machines/:machineId/connections', requirePermission('anatomy:full_3d'), controller.getConnections);

// 3D Exploded View, Digital Twin, Dependency Sequences & Fault Localization (M12, M18, M19, M22 / REQ-021)
router.get('/machines/:machineId/3d-model', requirePermission('anatomy:full_3d'), controller.get3DModel);
router.get('/machines/:machineId/digital-twin', requirePermission('anatomy:full_3d'), controller.getTwin);
router.patch('/machines/:machineId/digital-twin/sync', requirePermission('anatomy:full_3d'), validateRequest(twinSyncSchema), controller.syncTwin);
router.get('/generations/:generationId/sequences', requirePermission('anatomy:full_3d'), controller.getSequences);
router.post('/sequences/validate-step', requirePermission('anatomy:full_3d'), validateRequest(validateStepSchema), controller.validateStep);
router.post('/machines/:machineId/localize-fault', requirePermission('anatomy:full_3d'), validateRequest(localizeFaultSchema), controller.localizeFault);

module.exports = router;
