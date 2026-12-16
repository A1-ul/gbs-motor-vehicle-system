'use strict';

const express = require('express');
const { z } = require('zod');
const controller = require('./maintenance.controller');
const { authenticate } = require('../middleware/auth.middleware');
const { enforceTenantIsolation } = require('../middleware/tenant-isolation.middleware');
const { validateRequest } = require('../middleware/validation.middleware');

const router = express.Router();

const scheduleSchema = z.object({
  machineId: z.string().uuid(),
  title: z.string().min(3).max(180),
  maintenanceType: z.enum(['PREVENTIVE', 'PREDICTIVE', 'CORRECTIVE', 'SAFETY_INSPECTION']),
  priority: z.enum(['CRITICAL', 'HIGH', 'MEDIUM', 'LOW']),
  assignedToUserId: z.string().uuid().optional().nullable(),
  dueDate: z.string().datetime(),
  notes: z.string().max(1000).optional()
});

const patchScheduleSchema = z.object({
  status: z.enum(['SCHEDULED', 'IN_PROGRESS', 'COMPLETED', 'OVERDUE', 'CANCELLED']),
  notes: z.string().max(1000).optional()
});

const serviceHistorySchema = z.object({
  caseId: z.string().uuid().optional().nullable(),
  serviceSummary: z.string().min(4).max(1000),
  partsReplaced: z.array(z.any()).optional(),
  totalCostUsd: z.number().nonnegative().optional(),
  verifiedResolved: z.boolean().optional()
});

router.use(authenticate, enforceTenantIsolation);

router.get('/schedules', controller.getSchedules);
router.post('/schedules', validateRequest(scheduleSchema), controller.postSchedule);
router.patch('/schedules/:scheduleId', validateRequest(patchScheduleSchema), controller.patchSchedule);
router.get('/machines/:machineId/service-history', controller.getServiceHistory);
router.post('/machines/:machineId/service-history', validateRequest(serviceHistorySchema), controller.postServiceHistory);

module.exports = router;
