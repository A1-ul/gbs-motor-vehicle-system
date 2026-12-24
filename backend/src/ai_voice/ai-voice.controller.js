'use strict';

const archSvc = require('./ai-voice-architecture.service');
const registrySvc = require('./ai-voice-registry.service');
const gatewaySvc = require('./ai-voice-gateway.service');
const converseSvc = require('./ai-voice-converse.service');
const repo = require('./ai-voice.repository');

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
      confirmationVerified: false,
      idempotencyKey: req.headers['x-idempotency-key'] || req.body.idempotencyKey || null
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

async function converse(req, res, next) {
  try {
    const out = await converseSvc.converse({
      tenantId: req.tenantId,
      actor: req.user,
      sessionUid: req.body.sessionUid || null,
      utterance: req.body.utterance,
      inputMode: req.body.inputMode || 'TEXT',
      systemId: req.body.systemId || 'gbs-motor-vehicle-system',
      activeRoute: req.body.activeRoute || null,
      activeMachineId: req.body.activeMachineId || null,
      languageCode: req.body.languageCode || 'en-GH'
    });
    res.status(out.httpStatus || 200).json({
      success: out.status !== 'PERMISSION_DENIED' && out.status !== 'FAILED',
      ...out
    });
  } catch (err) {
    next(err);
  }
}

async function respondConfirmation(req, res, next) {
  try {
    const out = await converseSvc.respondToConfirmation({
      tenantId: req.tenantId,
      actor: req.user,
      confirmationUid: req.params.confirmationUid,
      decision: req.body.decision,
      password: req.body.password || '',
      overrideParams: req.body.params || {}
    });
    res.status(out.httpStatus || 200).json({
      success: out.status !== 'PERMISSION_DENIED' && out.status !== 'FAILED',
      ...out
    });
  } catch (err) {
    next(err);
  }
}

async function recordTelemetry(req, res, next) {
  try {
    const row = await repo.recordVoiceAuditEvent({
      tenantId: req.tenantId,
      userId: req.user.id,
      roleCode: req.user.roleCode,
      activeSystemId: req.body.systemId || 'gbs-motor-vehicle-system',
      eventType: req.body.eventType,
      authorizationDecision: 'ALLOWED',
      executionStatus: req.body.status || 'SUCCESS',
      failureReason: req.body.errorMessage || null,
      latencyMs: req.body.latencyMs || 0,
      metadata: { source: 'CLIENT_HYBRID_VOICE_ENGINE', platform: req.body.platform || 'WEB' }
    });
    res.status(201).json({ success: true, auditUid: row.audit_uid });
  } catch (err) {
    next(err);
  }
}

async function listSessionTurns(req, res, next) {
  try {
    const out = await converseSvc.listSessionTurnsForUser(
      req.tenantId,
      req.user,
      req.params.sessionUid,
      req.query.limit || 25
    );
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
  listGatewayOperations,
  executeGateway,
  initSession,
  updateSessionPreferences,
  converse,
  respondConfirmation,
  listSessionTurns,
  recordTelemetry
};
