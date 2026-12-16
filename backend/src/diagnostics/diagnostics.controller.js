'use strict';

const svc = require('./diagnostics.service');

async function postAutoFullScan(req, res, next) {
  try {
    const out = await svc.runAutomaticFullScan(req.tenantId, req.user, req.body);
    res.status(201).json({ success: true, ...out });
  } catch (err) {
    next(err);
  }
}

async function getScans(req, res, next) {
  try {
    const scans = await svc.listScans(req.tenantId, req.query.machineId);
    res.status(200).json({ success: true, count: scans.length, scans });
  } catch (err) {
    next(err);
  }
}

async function getScan(req, res, next) {
  try {
    const data = await svc.getScanDetails(req.tenantId, req.params.scanId);
    res.status(200).json({ success: true, ...data });
  } catch (err) {
    next(err);
  }
}

async function getEngineHealth(req, res, next) {
  try {
    const data = await svc.getEngineHealth(req.tenantId, req.params.machineId);
    res.status(200).json({ success: true, ...data });
  } catch (err) {
    next(err);
  }
}

async function getFaults(req, res, next) {
  try {
    const faults = await svc.listFaults(req.tenantId, {
      machineId: req.query.machineId,
      status: req.query.status,
      severity: req.query.severity
    });
    res.status(200).json({ success: true, count: faults.length, faults });
  } catch (err) {
    next(err);
  }
}

async function clearDtc(req, res, next) {
  try {
    const out = await svc.clearMachineDtcSnapshot(req.tenantId, req.user, req.params.machineId, {
      reason: req.body.reason,
      safetyAdvisories: req.safetyAdvisories || []
    });
    res.status(200).json({ success: true, ...out });
  } catch (err) {
    next(err);
  }
}

async function postSensors(req, res, next) {
  try {
    const out = await svc.ingestSensorReadings(req.tenantId, req.user, req.params.machineId, req.body.readings);
    res.status(201).json({ success: true, ...out });
  } catch (err) {
    next(err);
  }
}

async function getSensors(req, res, next) {
  try {
    const readings = await svc.listSensorReadings(req.tenantId, req.params.machineId, req.query.limit);
    res.status(200).json({ success: true, count: readings.length, readings });
  } catch (err) {
    next(err);
  }
}

async function getWarnings(req, res, next) {
  try {
    const warnings = await svc.listEarlyWarnings(req.tenantId, req.query.machineId);
    res.status(200).json({ success: true, count: warnings.length, warnings });
  } catch (err) {
    next(err);
  }
}

async function ackWarning(req, res, next) {
  try {
    const warning = await svc.acknowledgeWarning(req.tenantId, req.user, req.params.warningId);
    res.status(200).json({ success: true, warning });
  } catch (err) {
    next(err);
  }
}

async function postInvestigation(req, res, next) {
  try {
    const out = await svc.createRootCauseInvestigation(req.tenantId, req.user, req.params.faultId, req.body);
    res.status(201).json({ success: true, ...out });
  } catch (err) {
    next(err);
  }
}

async function getInvestigations(req, res, next) {
  try {
    const investigations = await svc.listFaultInvestigations(req.tenantId, req.params.faultId);
    res.status(200).json({ success: true, count: investigations.length, investigations });
  } catch (err) {
    next(err);
  }
}

async function confirmEvidence(req, res, next) {
  try {
    const investigation = await svc.confirmInvestigationEvidence(req.tenantId, req.user, req.params.investigationId, req.body);
    res.status(200).json({ success: true, investigation });
  } catch (err) {
    next(err);
  }
}

async function evaluatePredictive(req, res, next) {
  try {
    const out = await svc.evaluatePredictiveAndLifespan(req.tenantId, req.user, req.params.machineId);
    res.status(201).json({ success: true, ...out });
  } catch (err) {
    next(err);
  }
}

async function getPredictive(req, res, next) {
  try {
    const data = await svc.getPredictiveOverview(req.tenantId, req.params.machineId);
    res.status(200).json({ success: true, ...data });
  } catch (err) {
    next(err);
  }
}

module.exports = {
  postAutoFullScan,
  getScans,
  getScan,
  getEngineHealth,
  getFaults,
  clearDtc,
  postSensors,
  getSensors,
  getWarnings,
  ackWarning,
  postInvestigation,
  getInvestigations,
  confirmEvidence,
  evaluatePredictive,
  getPredictive
};
