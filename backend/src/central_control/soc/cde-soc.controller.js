'use strict';

const service = require('./cde-soc.service');

async function overview(req, res, next) {
  try {
    const data = await service.getSocOverview();
    res.json({ success: true, ...data });
  } catch (err) {
    next(err);
  }
}

async function getPolicy(req, res, next) {
  try {
    const policy = await service.getRiskPolicy();
    res.json({ success: true, policy });
  } catch (err) {
    next(err);
  }
}

async function updatePolicy(req, res, next) {
  try {
    const data = await service.updateRiskPolicy(req.centralDev, req.body, { ipAddress: req.ip });
    res.json({ success: true, ...data });
  } catch (err) {
    next(err);
  }
}

async function listIncidents(req, res, next) {
  try {
    const incidents = await service.listIncidents({
      status: req.query.status || null,
      severity: req.query.severity || null,
      category: req.query.category || null,
      systemId: req.query.systemId || null,
      tenantId: req.query.tenantId || null
    });
    res.json({ success: true, total: incidents.length, incidents });
  } catch (err) {
    next(err);
  }
}

async function getIncident(req, res, next) {
  try {
    const data = await service.getIncidentDetail(req.params.incidentId);
    res.json({ success: true, ...data });
  } catch (err) {
    next(err);
  }
}

async function ingestSignal(req, res, next) {
  try {
    const data = await service.ingestSecuritySignal(req.centralDev, req.body, { ipAddress: req.ip });
    res.status(201).json({ success: true, ...data });
  } catch (err) {
    next(err);
  }
}

async function investigate(req, res, next) {
  try {
    const data = await service.investigateIncident(req.centralDev, req.params.incidentId, req.body, { ipAddress: req.ip });
    res.json({ success: true, ...data });
  } catch (err) {
    next(err);
  }
}

async function preserveEvidence(req, res, next) {
  try {
    const data = await service.preserveIncidentEvidence(req.centralDev, req.params.incidentId, req.body || {}, { ipAddress: req.ip });
    res.json({ success: true, ...data });
  } catch (err) {
    next(err);
  }
}

async function initiateLockdown(req, res, next) {
  try {
    const data = await service.initiateEmergencyLockdown(req.centralDev, req.body, { ipAddress: req.ip });
    res.status(201).json({ success: true, ...data });
  } catch (err) {
    next(err);
  }
}

async function liftLockdown(req, res, next) {
  try {
    const data = await service.liftEmergencyLockdown(req.centralDev, req.params.lockdownId, req.body, { ipAddress: req.ip });
    res.json({ success: true, ...data });
  } catch (err) {
    next(err);
  }
}

async function listLockdowns(req, res, next) {
  try {
    const lockdowns = await service.listLockdowns({ status: req.query.status || null });
    res.json({ success: true, total: lockdowns.length, lockdowns });
  } catch (err) {
    next(err);
  }
}

module.exports = {
  overview,
  getPolicy,
  updatePolicy,
  listIncidents,
  getIncident,
  ingestSignal,
  investigate,
  preserveEvidence,
  initiateLockdown,
  liftLockdown,
  listLockdowns
};
