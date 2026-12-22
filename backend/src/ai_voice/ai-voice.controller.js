'use strict';

const archSvc = require('./ai-voice-architecture.service');
const registrySvc = require('./ai-voice-registry.service');

async function architectureStatus(req, res, next) {
  try {
    const status = await archSvc.getArchitectureStatus(req.user);
    res.status(200).json({ success: true, architecture: status });
  } catch (err) {
    next(err);
  }
}

async function listRegistrySystems(req, res, next) {
  try {
    const systems = await registrySvc.listRegisteredAiSystems(req.user);
    res.status(200).json({ success: true, count: systems.length, systems });
  } catch (err) {
    next(err);
  }
}

async function getNavigationMap(req, res, next) {
  try {
    const map = await registrySvc.getAuthorizedNavigationMapForUser(req.user, req.query.systemId || 'gbs-motor-vehicle-system');
    res.status(200).json({ success: true, navigationMap: map });
  } catch (err) {
    next(err);
  }
}

async function probeSystemHealth(req, res, next) {
  try {
    const health = await registrySvc.probeConnectorHealth(req.params.systemId);
    res.status(200).json({ success: true, health });
  } catch (err) {
    next(err);
  }
}

async function initSession(req, res, next) {
  try {
    const out = await archSvc.startOrResumeSession(req.tenantId, req.user, req.body || {});
    res.status(200).json({ success: true, ...out });
  } catch (err) {
    next(err);
  }
}

async function updateSessionPreferences(req, res, next) {
  try {
    const out = await archSvc.updatePreferences(req.tenantId, req.user, req.params.sessionUid, req.body || {});
    res.status(200).json({ success: true, ...out });
  } catch (err) {
    next(err);
  }
}

module.exports = {
  architectureStatus,
  listRegistrySystems,
  getNavigationMap,
  probeSystemHealth,
  initSession,
  updateSessionPreferences
};
