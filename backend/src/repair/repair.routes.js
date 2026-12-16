'use strict';

const express = require('express');
const { z } = require('zod');
const controller = require('./repair.controller');
const { authenticate } = require('../middleware/auth.middleware');
const { enforceTenantIsolation } = require('../middleware/tenant-isolation.middleware');
const { requirePermission } = require('../middleware/rbac.middleware');
const { validateRequest } = require('../middleware/validation.middleware');

const router = express.Router();

const createCaseSchema = z.object({
  faultId: z.string().uuid(),
  assignedTechnicianId: z.string().uuid().optional().nullable(),
  canContinueSafely: z.boolean().optional(),
  immediateSafetyInstruction: z.string().max(1000).optional(),
  consequenceIfIgnored: z.string().max(1000).optional(),
  prohibitedActions: z.array(z.string()).optional(),
  recommendedSolutionType: z.enum([
    'INSPECT', 'CLEAN', 'ADJUST', 'CALIBRATE', 'SERVICE', 'REPAIR', 'REPLACE_COMPONENT', 'ESCALATE_TO_SPECIALIST'
  ]).optional()
});

const actionProtectSchema = z.object({
  attemptedAction: z.enum([
    'OPERATE_WITH_CRITICAL_FAULT',
    'EXCEED_COMPETENCE_REPAIR',
    'INCOMPATIBLE_SPARE_PART',
    'UNSUPPORTED_DISMANTLING',
    'PREMATURE_REPLACEMENT',
    'CLEAR_DTC_TO_HIDE_FAULT',
    'UNSAFE_ELECTRICAL_DISCONNECT',
    'UNSAFE_FIRMWARE_UPDATE',
    'ROLE_SWITCH_SAFETY_BYPASS',
    'BYPASS_SAFETY_INTERLOCK'
  ]),
  userNotes: z.string().max(400).optional()
});

const stageSchema = z.object({
  stage: z.number().int().min(1).max(9).optional(),
  assignedTechnicianId: z.string().uuid().optional(),
  caseStatus: z.enum(['OPEN', 'IN_PROGRESS', 'AWAITING_VERIFICATION', 'RESOLVED_VERIFIED', 'REOPENED', 'ESCALATED']).optional()
});

const escalateSchema = z.object({
  escalatedToRole: z.string().min(2).max(40),
  urgency: z.enum(['EMERGENCY', 'URGENT', 'STANDARD']),
  reason: z.string().min(4).max(1000)
});

const workflowSchema = z.object({
  repairMethod: z.enum(['DIRECT_FIX_NO_DISASSEMBLY', 'PARTIAL_DISASSEMBLY', 'FULL_DISASSEMBLY', 'QUALIFIED_SPECIALIST_ONLY']).optional(),
  simplerProcedureExplanation: z.string().max(1000).optional(),
  alternativeSolutions: z.array(z.string()).optional(),
  manufacturerManualRef: z.string().max(160).optional(),
  steps: z.array(z.any()).optional()
});

const stepUpdateSchema = z.object({
  stepStatus: z.enum(['PENDING', 'COMPLETED', 'SKIPPED', 'BLOCKED_SAFETY']),
  technicianNotes: z.string().max(500).optional()
});

const verifySchema = z.object({
  workflowId: z.string().uuid().optional().nullable(),
  postRepairScanId: z.string().uuid().optional().nullable(),
  originalFaultCleared: z.boolean(),
  relatedFaultsRemaining: z.boolean().default(false),
  newFaultsIntroduced: z.boolean().default(false),
  calibrationVerified: z.boolean().optional(),
  summary: z.string().max(1000).optional(),
  serviceSummary: z.string().max(1000).optional(),
  partsReplaced: z.array(z.any()).optional(),
  totalCostUsd: z.number().nonnegative().optional(),
  measurements: z.array(
    z.object({
      parameterName: z.string().min(2).max(120),
      beforeRepairValue: z.string().min(1).max(80),
      afterRepairValue: z.string().min(1).max(80),
      manufacturerSpec: z.string().min(1).max(80),
      passed: z.boolean()
    })
  ).min(1)
});

router.use(authenticate, enforceTenantIsolation);

router.post('/cases', requirePermission('repair:approved_standard'), validateRequest(createCaseSchema), controller.createCase);
router.get('/cases', controller.listCases);
router.get('/cases/:caseId', controller.getCase);
router.post('/cases/:caseId/protection-check', validateRequest(actionProtectSchema), controller.checkAction);
router.patch('/cases/:caseId/stage', requirePermission('repair:approved_standard'), validateRequest(stageSchema), controller.updateStage);
router.post('/cases/:caseId/escalate', validateRequest(escalateSchema), controller.escalate);

router.post('/cases/:caseId/workflows', requirePermission('repair:approved_standard'), validateRequest(workflowSchema), controller.createWorkflow);
router.get('/workflows/:workflowId', controller.getWorkflow);
router.patch('/workflows/:workflowId/steps/:stepId', requirePermission('repair:approved_standard'), validateRequest(stepUpdateSchema), controller.updateStep);

router.post('/cases/:caseId/verify', requirePermission('diagnostics:verify_repair'), validateRequest(verifySchema), controller.verifyRepair);

module.exports = router;
