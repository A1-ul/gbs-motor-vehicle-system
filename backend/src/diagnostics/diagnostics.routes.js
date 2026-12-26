'use strict';

const express = require('express');
const { z } = require('zod');
const controller = require('./diagnostics.controller');
const { authenticate } = require('../middleware/auth.middleware');
const { enforceTenantIsolation } = require('../middleware/tenant-isolation.middleware');
const { requirePermission, requireMinCompetenceTier } = require('../middleware/rbac.middleware');
const { validateRequest } = require('../middleware/validation.middleware');

const router = express.Router();

const autoScanSchema = z.object({
  machineId: z.string().uuid(),
  connectionId: z.string().uuid().optional(),
  scanType: z.enum([
    'AUTOMATIC_FULL_SCAN',
    'ENGINE_HEALTH_RESTORATION',
    'HEAVY_DUTY_EXCAVATOR',
    'POST_REPAIR_VERIFICATION',
    'TARGETED_SUBSYSTEM'
  ]).optional(),
  summary: z.string().max(1000).optional(),
  unsupportedSystems: z.array(z.string()).optional(),
  incompleteTests: z.array(z.string()).optional(),
  subsystems: z.array(
    z.object({
      subsystemName: z.string().min(2).max(120),
      status: z.enum(['PASS', 'WARNING', 'FAULT_DETECTED', 'REQUIRES_INSPECTION', 'UNSUPPORTED_SYSTEM']),
      evidence: z.record(z.any()).optional()
    })
  ).default([]),
  detectedFaults: z.array(
    z.object({
      componentId: z.string().uuid().optional().nullable(),
      faultCode: z.string().min(2).max(40),
      subsystem: z.string().min(2).max(120),
      title: z.string().min(3).max(200),
      simpleExplanation: z.string().min(3).max(1000),
      technicalExplanation: z.string().min(3).max(1500),
      confirmationStatus: z.enum([
        'CONFIRMED_HARDWARE_FAULT',
        'SUSPECTED_FAULT',
        'COMMUNICATION_OR_SOFTWARE_ISSUE',
        'REQUIRES_PHYSICAL_INSPECTION',
        'UNSUPPORTED_SYSTEM'
      ]),
      severity: z.enum(['CRITICAL', 'HIGH', 'MEDIUM', 'LOW']),
      isIntermittent: z.boolean().optional(),
      evidenceSummary: z.record(z.any()).optional()
    })
  ).default([])
});

const clearDtcSchema = z.object({
  reason: z.string().min(3).max(300).optional()
});

const sensorBatchSchema = z.object({
  readings: z.array(
    z.object({
      sensorName: z.string().min(2).max(120),
      sensorCategory: z.enum([
        'TEMPERATURE', 'PRESSURE', 'HYDRAULIC_PRESSURE', 'OIL_PRESSURE', 'VOLTAGE', 'CURRENT',
        'VIBRATION', 'ACOUSTIC_NOISE', 'FUEL_RATE', 'SPEED_RPM', 'POSITION', 'FLUID_LEVEL', 'EMISSIONS'
      ]),
      measuredValue: z.number(),
      unit: z.string().min(1).max(24),
      specMin: z.number().optional().nullable(),
      specMax: z.number().optional().nullable()
    })
  ).min(1)
});

const investigationSchema = z.object({
  originCategory: z.enum([
    'COMPONENT_FAILURE', 'WIRING_OR_CONNECTOR', 'POWER_SUPPLY', 'SOFTWARE_OR_FIRMWARE',
    'COMMUNICATION_NETWORK', 'RELATED_MECHANICAL_SYSTEM', 'UNDETERMINED_PENDING_TEST'
  ]).optional(),
  confirmedComponentId: z.string().uuid().optional().nullable(),
  physicalTestConfirmed: z.boolean().default(false),
  replacementApproved: z.boolean().default(false),
  conclusion: z.string().min(5).max(1000),
  nextRequiredChecks: z.array(z.string()).optional(),
  evidenceItems: z.array(
    z.object({
      componentName: z.string().min(2).max(140),
      componentId: z.string().uuid().optional().nullable(),
      inspectionResult: z.enum(['NORMAL', 'ABNORMAL_READINGS', 'REQUIRES_TESTING', 'REQUIRES_INSPECTION', 'CONFIRMED_DEFECTIVE']),
      notes: z.string().min(2).max(500)
    })
  ).default([])
});

const confirmEvidenceSchema = z.object({
  originCategory: z.enum([
    'COMPONENT_FAILURE', 'WIRING_OR_CONNECTOR', 'POWER_SUPPLY', 'SOFTWARE_OR_FIRMWARE',
    'COMMUNICATION_NETWORK', 'RELATED_MECHANICAL_SYSTEM'
  ]).optional(),
  confirmedComponentId: z.string().uuid(),
  physicalTestConfirmed: z.literal(true),
  approveReplacement: z.boolean().optional(),
  conclusion: z.string().min(5).max(1000)
});

const dtcLookupSchema = z.object({
  faultCode: z.string().min(2).max(40),
  machineId: z.string().uuid().optional().nullable()
});

router.use(authenticate, enforceTenantIsolation);

// Instant Intelligent OBD-II / J1939 / OEM Heavy-Duty Fault & Fix Lookup
router.post('/dtc-lookup', validateRequest(dtcLookupSchema), controller.postDtcLookup);

// Automatic Full-System Scan & Engine Health Restoration (M03 / REQ-022)
router.post('/scans/auto-full', requirePermission('diagnostics:full_scan'), validateRequest(autoScanSchema), controller.postAutoFullScan);
router.get('/scans', controller.getScans);
router.get('/scans/:scanId', controller.getScan);
router.get('/machines/:machineId/engine-health', controller.getEngineHealth);

// Deep Faults & Unrestricted DTC Reset with Pre-Clear Snapshot (M03 / REQ-023 / REQ-055)
router.get('/faults', controller.getFaults);
router.get('/faults/:faultId', controller.getFaultDetail);
router.post(
  '/machines/:machineId/clear-dtc',
  requirePermission('diagnostics:clear_dtc'),
  requireMinCompetenceTier(2),
  validateRequest(clearDtcSchema),
  controller.clearDtc
);

// Sensor Intelligence & Early Warnings (M11, M08 / REQ-023)
router.post('/machines/:machineId/sensors/readings', requirePermission('diagnostics:full_scan'), validateRequest(sensorBatchSchema), controller.postSensors);
router.get('/machines/:machineId/sensors', controller.getSensors);
router.get('/warnings', controller.getWarnings);
router.patch('/warnings/:warningId/acknowledge', controller.ackWarning);

// Root-Cause Investigation Matrix (M05 / REQ-024)
router.post('/faults/:faultId/investigations', validateRequest(investigationSchema), controller.postInvestigation);
router.get('/faults/:faultId/investigations', controller.getInvestigations);
router.patch('/investigations/:investigationId/confirm-evidence', validateRequest(confirmEvidenceSchema), controller.confirmEvidence);

// Predictive Failure & Component Lifespan Prediction (M09, M30 / REQ-027)
router.post('/machines/:machineId/predictive/evaluate', requirePermission('diagnostics:full_scan'), controller.evaluatePredictive);
router.get('/machines/:machineId/predictive', controller.getPredictive);

module.exports = router;
