'use strict';

const express = require('express');
const { z } = require('zod');
const controller = require('./devices.controller');
const { authenticate } = require('../middleware/auth.middleware');
const { enforceTenantIsolation } = require('../middleware/tenant-isolation.middleware');
const { requirePermission, requireMinCompetenceTier } = require('../middleware/rbac.middleware');
const { validateRequest } = require('../middleware/validation.middleware');

const router = express.Router();

const protocolCheckSchema = z.object({
  machineId: z.string().uuid().optional(),
  manufacturerId: z.string().uuid().optional(),
  protocolCode: z.string().min(2).max(40)
});

const protocolPackageSchema = z.object({
  manufacturerId: z.string().uuid(),
  protocolCode: z.enum([
    'OBD_II_EOBD',
    'CAN',
    'CAN_FD',
    'UDS_ISO_14229',
    'DOIP_ISO_13400',
    'SAE_J1939',
    'SAE_J1708_J1587',
    'SAE_J2534',
    'ISO_22900_MVCI',
    'MANUFACTURER_PROPRIETARY'
  ]),
  requiresOemLicense: z.boolean().optional(),
  supportedFunctions: z.array(z.string().min(1)).optional(),
  unsupportedFunctionsDisclosure: z.array(z.string().min(1)).optional(),
  packageVersion: z.string().min(1).max(32).optional()
});

const hardwareSchema = z.object({
  hardwareCategory: z.enum([
    'UNIVERSAL_DIAGNOSTIC_INTERFACE',
    'INTELLIGENT_SIGNAL_ANALYZER',
    'ELECTRONIC_TESTING_UNIT',
    'PROTOCOL_ADAPTER_HUB',
    'ENGINEERING_WORKSTATION'
  ]),
  serialNumber: z.string().min(3).max(100),
  firmwareVersion: z.string().min(1).max(40),
  electricalIsolationVerified: z.boolean().optional(),
  overvoltageProtectionVerified: z.boolean().optional(),
  lastCalibrationAt: z.string().datetime().optional()
});

const isolationSchema = z.object({
  electricalIsolationVerified: z.boolean(),
  overvoltageProtectionVerified: z.boolean(),
  lastCalibrationAt: z.string().datetime().optional()
});

const activeTestSchema = z.object({
  machineId: z.string().uuid(),
  testProcedureCode: z.string().min(2).max(80),
  oemProcedureReference: z.string().min(2).max(120),
  safetyIsolationConfirmed: z.literal(true),
  durationMinutes: z.number().int().min(1).max(240).optional()
});

const connectSchema = z.object({
  machineId: z.string().uuid(),
  cableId: z.string().uuid(),
  hardwareDeviceId: z.string().uuid().optional(),
  protocolCode: z.enum([
    'OBD_II_EOBD',
    'CAN',
    'CAN_FD',
    'UDS_ISO_14229',
    'DOIP_ISO_13400',
    'SAE_J1939',
    'SAE_J1708_J1587',
    'SAE_J2534',
    'ISO_22900_MVCI',
    'MANUFACTURER_PROPRIETARY'
  ]),
  handshakeFrame: z.object({
    busDetected: z.boolean(),
    busVoltageV: z.number()
  }).optional()
});

const motherboardSchema = z.object({
  machineId: z.string().uuid(),
  connectionId: z.string().uuid().optional(),
  boardIdentifier: z.string().min(2).max(120),
  voltageV: z.number().optional(),
  expectedVoltageMinV: z.number().optional(),
  expectedVoltageMaxV: z.number().optional(),
  currentA: z.number().optional(),
  resistanceOhm: z.number().optional(),
  boardTempC: z.number().optional(),
  busIntegrityStatus: z.enum(['NORMAL', 'INTERMITTENT', 'SHORT_CIRCUIT', 'OPEN_CIRCUIT', 'COMM_TIMEOUT'])
});

const signalSchema = z.object({
  machineId: z.string().uuid(),
  channelName: z.string().min(1).max(80),
  sampleRateHz: z.number().int().positive(),
  peakVoltageV: z.number().optional(),
  expectedMaxPeakVoltageV: z.number().optional(),
  frequencyHz: z.number().nonnegative().optional(),
  waveformSummary: z.record(z.any()).optional(),
  anomalyDetected: z.boolean().optional()
});

const vciBridgeScanSchema = z.object({
  machineId: z.string().uuid(),
  connectionId: z.string().uuid().optional().nullable(),
  transportType: z.enum([
    'WEBSERIAL_USB',
    'WEBBLUETOOTH_BLE',
    'LOCAL_BRIDGE_WIFI',
    'LOCAL_BRIDGE_J2534',
    'LOCAL_BRIDGE_SERIAL',
    'LOCAL_BRIDGE_J1939',
    'LOCAL_BRIDGE_CAN',
    'LOCAL_BRIDGE_DOIP',
    'LOCAL_BRIDGE_RP1210'
  ]),
  adapterName: z.string().min(2).max(160),
  protocolDetected: z.string().max(80).optional(),
  busVoltageV: z.number().nullable().optional(),
  vinDetected: z.string().max(32).nullable().optional(),
  activeDtcs: z.array(z.union([z.string().min(2).max(40), z.object({ dtcCode: z.string().min(2).max(40) }).passthrough()])).optional(),
  pendingDtcs: z.array(z.union([z.string().min(2).max(40), z.object({ dtcCode: z.string().min(2).max(40) }).passthrough()])).optional(),
  liveSensors: z.array(z.object({
    pid: z.string().max(24).optional(),
    sensorName: z.string().min(1).max(120),
    value: z.number(),
    unit: z.string().max(24).optional(),
    minNormal: z.number().optional(),
    maxNormal: z.number().optional()
  })).optional(),
  rawDtcHex: z.object({
    mode03: z.string().max(2000).optional(),
    mode07: z.string().max(2000).optional(),
    j1939Dm1: z.string().max(4000).optional()
  }).optional(),
  rawPidResponses: z.record(z.string().max(500)).optional()
});

router.use(authenticate, enforceTenantIsolation);

// Visual Diagnostic Cable & Port Identification (M01 / REQ-014)
router.get('/cables', requirePermission('devices:connect_cable_guide'), controller.getCables);
router.get('/cables/match', requirePermission('devices:connect_cable_guide'), controller.matchCable);

// Protocol Adapter Hub & Heavy-Duty Communications (M27 / REQ-015)
router.get('/protocols', requirePermission('devices:connect_cable_guide'), controller.getProtocols);
router.post('/protocols/compatibility', requirePermission('devices:connect_cable_guide'), validateRequest(protocolCheckSchema), controller.checkProtocol);
router.post('/protocols/packages', requirePermission('devices:oem_protocols'), validateRequest(protocolPackageSchema), controller.registerProtocolPackage);

// 5 Diagnostic Hardware Categories & Safe Read-Only / Unrestricted Active Test Gate (M35 / REQ-016)
router.get('/hardware', requirePermission('devices:connect_cable_guide'), controller.getHardware);
router.post('/hardware', requirePermission('devices:connect_cable_guide'), validateRequest(hardwareSchema), controller.createHardware);
router.patch('/hardware/:id/verify-isolation', requirePermission('devices:connect_cable_guide'), validateRequest(isolationSchema), controller.verifyIsolation);
router.post(
  '/hardware/:id/authorize-active-test',
  requirePermission('devices:authorize_active_test'),
  requireMinCompetenceTier(4), // Non-blocking safety advisory under REQ-055
  validateRequest(activeTestSchema),
  controller.authorizeActiveTest
);
router.post('/hardware/:id/revert-read-only', requirePermission('devices:connect_cable_guide'), controller.revertReadOnly);

// Universal Machine Connection Handshake (M01 / REQ-014)
router.get('/connections', requirePermission('devices:connect_cable_guide'), controller.listConnections);
router.post('/connections/connect', requirePermission('devices:connect_cable_guide'), validateRequest(connectSchema), controller.connect);
router.post('/connections/:connectionId/disconnect', requirePermission('devices:connect_cable_guide'), controller.disconnect);

// Motherboard Intelligence & Signal Analyzer Engine (M02 / REQ-017)
router.post('/motherboard/readings', requirePermission('diagnostics:full_scan'), validateRequest(motherboardSchema), controller.postMotherboardReading);
router.get('/motherboard/:machineId/readings', requirePermission('diagnostics:full_scan'), controller.getMotherboardReadings);
router.post('/signals/captures', requirePermission('diagnostics:full_scan'), validateRequest(signalSchema), controller.postSignalCapture);
router.get('/signals/:machineId/captures', requirePermission('diagnostics:full_scan'), controller.getSignalCaptures);

// Local Workshop VCI Hardware Bridge Live Scan Ingestion (WebSerial / WebBluetooth / Local J2534 & Wi-Fi Agent)
router.post('/vci-bridge/ingest-scan', requirePermission('diagnostics:full_scan'), validateRequest(vciBridgeScanSchema), controller.ingestVciBridgeScan);

module.exports = router;
