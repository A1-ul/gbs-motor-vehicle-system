'use strict';

const archSvc = require('./ai-voice-architecture.service');

async function architectureStatus(req, res, next) {
  try {
    const status = await archSvc.getArchitectureStatus(req.user);
    res.status(200).json({ success: true, architecture: status });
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
  initSession,
  updateSessionPreferences
};
