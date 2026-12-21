'use strict';

const express = require('express');
const { z } = require('zod');
const controller = require('./engineering.controller');
const { authenticate } = require('../middleware/auth.middleware');
const { enforceTenantIsolation } = require('../middleware/tenant-isolation.middleware');
const { validateRequest } = require('../middleware/validation.middleware');

const router = express.Router();

const physicalTestResultSchema = z.object({
  machineId: z.string().uuid(),
  faultId: z.string().uuid().optional().nullable(),
  protocolId: z.string().uuid(),
  measuredValue: z.number(),
  cylinderOrCircuitReadings: z.array(z.record(z.any())).optional(),
  technicianNotes: z.string().max(1000).optional().nullable()
});

const instrumentReadingSchema = z.object({
  machineId: z.string().uuid(),
  faultId: z.string().uuid().optional().nullable(),
  instrumentType: z.enum([
    'MULTIMETER',
    'PRESSURE_GAUGE',
    'OSCILLOSCOPE',
    'THERMAL_CAMERA',
    'CLAMP_METER',
    'VACUUM_GAUGE'
  ]),
  captureMode: z.enum(['MANUAL_ENTRY', 'HARDWARE_BRIDGE']).optional(),
  parameterName: z.string().min(2).max(140),
  measuredValue: z.number(),
  unit: z.string().min(1).max(32),
  specMin: z.number().optional().nullable(),
  specMax: z.number().optional().nullable(),
  probeLocation: z.string().max(180).optional().nullable(),
  wiringDiagramId: z.string().uuid().optional().nullable(),
  waveformOrThermalPayload: z.record(z.any()).optional(),
  notes: z.string().max(1000).optional().nullable()
});

const classifyFaultSchema = z.object({
  dtcCode: z.string().max(40).optional(),
  symptomText: z.string().max(400).optional(),
  machineId: z.string().uuid().optional().nullable()
});

const offlineSyncSchema = z.object({
  deviceLabel: z.string().max(120).optional(),
  queuedItems: z.array(
    z.object({
      localId: z.string().max(80).optional(),
      itemType: z.enum(['PHYSICAL_TEST', 'INSTRUMENT_READING', 'DIAGNOSTIC_NOTE', 'FIELD_INSPECTION']),
      capturedAt: z.string().optional(),
      payload: z.record(z.any())
    })
  ).min(1).max(100)
});

// Public / non-sensitive manufacturer coverage matrix can also be queried by authenticated tenants
router.get('/coverage-matrix/public', controller.getCoverageMatrix);

router.use(authenticate, enforceTenantIsolation);

// Guided Physical Tests (REQ-081)
router.get('/physical-tests/protocols', controller.getPhysicalTestProtocols);
router.post('/physical-tests/results', validateRequest(physicalTestResultSchema), controller.postPhysicalTestResult);
router.get('/physical-tests/results', controller.getPhysicalTestResults);

// Testing Instrument Readings (REQ-082)
router.post('/instruments/readings', validateRequest(instrumentReadingSchema), controller.postInstrumentReading);
router.get('/instruments/readings', controller.getInstrumentReadings);

// Expanded Fault Families (REQ-084)
router.get('/fault-families', controller.getFaultFamilies);
router.post('/fault-families/classify', validateRequest(classifyFaultSchema), controller.postClassifyFaultFamily);

// Technical Knowledge Centre & Wiring Diagnostics (REQ-085, REQ-086)
router.get('/knowledge', controller.getKnowledgeDocuments);
router.get('/knowledge/:docId', controller.getKnowledgeDocumentDetail);
router.get('/wiring-diagnostics', controller.getWiringDiagnostics);

// Fleet Management & Multi-Machine Diagnostic History Centre (REQ-089)
router.get('/fleet/history', controller.getFleetHistory);

// Manufacturer / Model Coverage Matrix (REQ-090)
router.get('/coverage-matrix', controller.getCoverageMatrix);

// Offline PWA Reading Queue Cloud Synchronization (REQ-091)
router.post('/offline-sync', validateRequest(offlineSyncSchema), controller.postOfflineSync);

module.exports = router;
