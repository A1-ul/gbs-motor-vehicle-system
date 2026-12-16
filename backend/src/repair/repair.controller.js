'use strict';

const svc = require('./repair.service');

async function createCase(req, res, next) {
  try {
    const out = await svc.createFaultResponseCase(req.tenantId, req.user, req.body);
    res.status(201).json({ success: true, ...out });
  } catch (err) {
    next(err);
  }
}

async function listCases(req, res, next) {
  try {
    const cases = await svc.listCases(req.tenantId, {
      machineId: req.query.machineId,
      status: req.query.status,
      severity: req.query.severity
    });
    res.status(200).json({ success: true, count: cases.length, cases });
  } catch (err) {
    next(err);
  }
}

async function getCase(req, res, next) {
  try {
    const data = await svc.getCaseDetails(req.tenantId, req.params.caseId);
    res.status(200).json({ success: true, ...data });
  } catch (err) {
    next(err);
  }
}

async function checkAction(req, res, next) {
  try {
    const out = await svc.evaluateActionProtection(req.tenantId, req.user, req.params.caseId, req.body);
    res.status(out.blocked ? 422 : 200).json({ success: !out.blocked, ...out });
  } catch (err) {
    next(err);
  }
}

async function updateStage(req, res, next) {
  try {
    const faultCase = await svc.advanceAttendanceStage(req.tenantId, req.user, req.params.caseId, req.body);
    res.status(200).json({ success: true, faultCase });
  } catch (err) {
    next(err);
  }
}

async function escalate(req, res, next) {
  try {
    const escalation = await svc.escalateCase(req.tenantId, req.user, req.params.caseId, req.body);
    res.status(201).json({ success: true, escalation });
  } catch (err) {
    next(err);
  }
}

async function createWorkflow(req, res, next) {
  try {
    const out = await svc.generateRepairWorkflow(req.tenantId, req.user, req.params.caseId, req.body);
    res.status(201).json({ success: true, ...out });
  } catch (err) {
    next(err);
  }
}

async function getWorkflow(req, res, next) {
  try {
    const data = await svc.getWorkflow(req.tenantId, req.params.workflowId);
    res.status(200).json({ success: true, ...data });
  } catch (err) {
    next(err);
  }
}

async function updateStep(req, res, next) {
  try {
    const out = await svc.updateRepairStepStatus(req.tenantId, req.user, req.params.workflowId, req.params.stepId, req.body);
    res.status(200).json({ success: true, ...out });
  } catch (err) {
    next(err);
  }
}

async function verifyRepair(req, res, next) {
  try {
    const out = await svc.verifyCompletedRepair(req.tenantId, req.user, req.params.caseId, req.body);
    res.status(201).json({ success: true, ...out });
  } catch (err) {
    next(err);
  }
}

module.exports = {
  createCase,
  listCases,
  getCase,
  checkAction,
  updateStage,
  escalate,
  createWorkflow,
  getWorkflow,
  updateStep,
  verifyRepair
};
