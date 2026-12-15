'use strict';

const ROLES = Object.freeze({
  DEVELOPER: 'DEVELOPER',
  TENANT_ADMIN: 'TENANT_ADMIN',
  MANUFACTURER_TECH: 'MANUFACTURER_TECH',
  ENGINEER: 'ENGINEER',
  MECHANIC: 'MECHANIC',
  OPERATOR: 'OPERATOR',
  VEHICLE_OWNER: 'VEHICLE_OWNER'
});

const TENANT_ROLES = Object.freeze([
  ROLES.TENANT_ADMIN,
  ROLES.MANUFACTURER_TECH,
  ROLES.ENGINEER,
  ROLES.MECHANIC,
  ROLES.OPERATOR,
  ROLES.VEHICLE_OWNER
]);

const ROLE_COMPETENCE_TIERS = Object.freeze({
  DEVELOPER: 5,
  TENANT_ADMIN: 4,
  MANUFACTURER_TECH: 4,
  ENGINEER: 3,
  MECHANIC: 2,
  OPERATOR: 1,
  VEHICLE_OWNER: 0
});

const SEVERITY_LEVELS = Object.freeze({
  CRITICAL: 'CRITICAL',
  HIGH: 'HIGH',
  MEDIUM: 'MEDIUM',
  LOW: 'LOW'
});

const FAULT_CONFIRMATION_STATES = Object.freeze({
  CONFIRMED_HARDWARE_FAULT: 'CONFIRMED_HARDWARE_FAULT',
  SUSPECTED_FAULT: 'SUSPECTED_FAULT',
  COMMUNICATION_OR_SOFTWARE_ISSUE: 'COMMUNICATION_OR_SOFTWARE_ISSUE',
  REQUIRES_PHYSICAL_INSPECTION: 'REQUIRES_PHYSICAL_INSPECTION',
  UNSUPPORTED_SYSTEM: 'UNSUPPORTED_SYSTEM'
});

const SUBSCRIPTION_STATES = Object.freeze([
  'PENDING',
  'VERIFICATION_REQUIRED',
  'APPROVED',
  'PROVISIONING',
  'ACTIVE_TRIAL',
  'TRIAL_EXPIRING',
  'TRIAL_EXPIRED',
  'ACTIVE_PAID',
  'GRACE_PERIOD',
  'SUSPENDED',
  'LOCKED',
  'CANCELLED',
  'ARCHIVED'
]);

const HEAVY_EQUIPMENT_CATEGORIES = Object.freeze([
  'EXCAVATION',
  'EARTHMOVING',
  'MINING',
  'CONSTRUCTION',
  'ROAD_CONSTRUCTION',
  'TRANSPORTATION',
  'AGRICULTURE',
  'MATERIAL_HANDLING',
  'INDUSTRIAL',
  'SPECIAL_EQUIPMENT'
]);

const SUPPORTED_PROTOCOLS = Object.freeze([
  'OBD_II_EOBD',
  'CAN',
  'CAN_FD',
  'UDS_ISO_14229',
  'DOIP_ISO_13400',
  'SAE_J1939',
  'MANUFACTURER_PROPRIETARY'
]);

const HARDWARE_CATEGORIES = Object.freeze([
  'UNIVERSAL_DIAGNOSTIC_INTERFACE',
  'INTELLIGENT_SIGNAL_ANALYZER',
  'ELECTRONIC_TESTING_UNIT',
  'PROTOCOL_ADAPTER_HUB',
  'ENGINEERING_WORKSTATION'
]);

const MODULE_REGISTRY = Object.freeze([
  { id: 'M01', name: 'Universal Connection Engine (+ Visual Cable ID)', phase: 5, status: 'PENDING_PHASE_5' },
  { id: 'M02', name: 'Motherboard Intelligence Engine', phase: 5, status: 'PENDING_PHASE_5' },
  { id: 'M03', name: 'Deep Fault Detection Engine', phase: 7, status: 'PENDING_PHASE_7' },
  { id: 'M04', name: 'Component Identification Engine', phase: 6, status: 'PENDING_PHASE_6' },
  { id: 'M05', name: 'Root Cause Investigation Engine', phase: 7, status: 'PENDING_PHASE_7' },
  { id: 'M06', name: 'Replacement Recommendation Engine', phase: 8, status: 'PENDING_PHASE_8' },
  { id: 'M07', name: 'Spare Parts Intelligence Engine', phase: 8, status: 'PENDING_PHASE_8' },
  { id: 'M08', name: 'Machine Health Monitoring Engine', phase: 7, status: 'PENDING_PHASE_7' },
  { id: 'M09', name: 'Predictive Failure Engine', phase: 7, status: 'PENDING_PHASE_7' },
  { id: 'M10', name: 'Firmware & Software Diagnostic Engine', phase: 8, status: 'PENDING_PHASE_8' },
  { id: 'M11', name: 'Sensor Intelligence Engine', phase: 7, status: 'PENDING_PHASE_7' },
  { id: 'M12', name: 'Digital Machine Twin (Version-Controlled)', phase: 6, status: 'PENDING_PHASE_6' },
  { id: 'M13', name: 'Repair Verification Engine', phase: 8, status: 'PENDING_PHASE_8' },
  { id: 'M14', name: 'Engineering Report Engine', phase: 8, status: 'PENDING_PHASE_8' },
  { id: 'M15', name: 'AI Engineering Intelligence Engine', phase: 8, status: 'PENDING_PHASE_8' },
  { id: 'M16', name: 'Machine Anatomy Engine (MAAIE)', phase: 6, status: 'PENDING_PHASE_6' },
  { id: 'M17', name: 'Manufacturing Blueprint Engine (MAAIE)', phase: 6, status: 'PENDING_PHASE_6' },
  { id: 'M18', name: '3D Exploded View Engine (MAAIE)', phase: 6, status: 'PENDING_PHASE_6' },
  { id: 'M19', name: 'Assembly Sequence Engine (MAAIE)', phase: 6, status: 'PENDING_PHASE_6' },
  { id: 'M20', name: 'Component Position Intelligence (MAAIE)', phase: 6, status: 'PENDING_PHASE_6' },
  { id: 'M21', name: 'Component Connection Mapping (MAAIE)', phase: 6, status: 'PENDING_PHASE_6' },
  { id: 'M22', name: 'Part-Level Fault Localization (MAAIE)', phase: 6, status: 'PENDING_PHASE_6' },
  { id: 'M23', name: 'Component Replacement Verification (MAAIE)', phase: 8, status: 'PENDING_PHASE_8' },
  { id: 'M24', name: 'Heavy Equipment Intelligence Engine', phase: 7, status: 'PENDING_PHASE_7' },
  { id: 'M25', name: 'Hydraulic Intelligence Engine', phase: 7, status: 'PENDING_PHASE_7' },
  { id: 'M26', name: 'Mechanical Wear Detection Engine', phase: 7, status: 'PENDING_PHASE_7' },
  { id: 'M27', name: 'Heavy-Duty Vehicle Communication Engine', phase: 5, status: 'PENDING_PHASE_5' },
  { id: 'M28', name: 'Machine Load Analysis Engine', phase: 7, status: 'PENDING_PHASE_7' },
  { id: 'M29', name: 'Structural Inspection Intelligence', phase: 7, status: 'PENDING_PHASE_7' },
  { id: 'M30', name: 'Component Lifespan Prediction Engine', phase: 7, status: 'PENDING_PHASE_7' },
  { id: 'M31', name: 'Heavy Equipment Safety Intelligence', phase: 7, status: 'PENDING_PHASE_7' },
  { id: 'M32', name: 'AI Step-by-Step Repair & Reassembly Guidance Engine', phase: 8, status: 'PENDING_PHASE_8' },
  { id: 'M33', name: 'AI Fault Response, User Protection & Guided Resolution Engine', phase: 8, status: 'PENDING_PHASE_8' },
  { id: 'M34', name: 'Live Engineering Video & Voice Mesh Consultation Engine', phase: 9, status: 'PENDING_PHASE_9' },
  { id: 'M35', name: 'Hardware Interface & Safe Read-Only Layer', phase: 5, status: 'PENDING_PHASE_5' },
  { id: 'M36', name: 'Server Startup Verification & Health Telemetry Engine', phase: 1, status: 'ACTIVE' },
  { id: 'M37', name: 'Enterprise Auth, RBAC & Admin Role Registration Counts', phase: 3, status: 'PENDING_PHASE_3' },
  { id: 'M38', name: 'Hidden Enterprise Developer Control Center', phase: 4, status: 'PENDING_PHASE_4' },
  { id: 'M39', name: 'Multi-Tenant Provisioning & Real-Time Countdown Engine', phase: 4, status: 'PENDING_PHASE_4' },
  { id: 'M40', name: 'Developer-Only Live Tenant GPS Location Services', phase: 4, status: 'PENDING_PHASE_4' },
  { id: 'M41', name: 'Enterprise Data Migration Service (BullMQ)', phase: 9, status: 'PENDING_PHASE_9' },
  { id: 'M42', name: 'Encrypted Backup, Verification & Recovery Engine', phase: 4, status: 'PENDING_PHASE_4' },
  { id: 'M43', name: 'Presentational Guides, AI Voice Assistant & Isolated Demo Sandbox', phase: 9, status: 'PENDING_PHASE_9' }
]);

module.exports = {
  ROLES,
  TENANT_ROLES,
  ROLE_COMPETENCE_TIERS,
  SEVERITY_LEVELS,
  FAULT_CONFIRMATION_STATES,
  SUBSCRIPTION_STATES,
  HEAVY_EQUIPMENT_CATEGORIES,
  SUPPORTED_PROTOCOLS,
  HARDWARE_CATEGORIES,
  MODULE_REGISTRY
};
