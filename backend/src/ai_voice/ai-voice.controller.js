'use strict';

const archSvc = require('./ai-voice-architecture.service');
const registrySvc = require('./ai-voice-registry.service');
const gatewaySvc = require('./ai-voice-gateway.service');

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

async function listGatewayOperations(req, res, next) {
  try {
    const operations = gatewaySvc.listAuthorizedOperationsForUser(req.user);
    res.status(200).json({ success: true, count: operations.length, operations });
  } catch (err) {
    next(err);
  }
}

async function executeGateway(req, res, next) {
  try {
    const out = await gatewaySvc.executeGatewayOperation({
      tenantId: req.tenantId,
      actor: req.user,
      systemId: req.body.systemId || 'gbs-motor-vehicle-system',
      operation: req.body.operation,
      params: req.body.params || {},
      confirmationVerified: false
    });
    const statusMap = {
      PERMISSION_DENIED: 403,
      VALIDATION_ERROR: 400,
      SERVICE_UNAVAILABLE: 503
    };
    const httpStatus = statusMap[out.status] || 200;
    res.status(httpStatus).json({ success: out.status === 'SUCCESS' || out.status === 'REQUIRES_CONFIRMATION', ...out });
  } catch (err) {
    next(err);
  }
}

module.exports = {
  architectureStatus,
  listRegistrySystems,
  getNavigationMap,
  probeSystemHealth,
  listGatewayOperations,
  executeGateway,
  initSession,
  updateSessionPreferences
};
