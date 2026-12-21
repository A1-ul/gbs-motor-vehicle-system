'use strict';

const svc = require('./guides.service');

async function listPublic(_req, res, next) {
  try {
    const guides = await svc.listPublicOperatingGuides();
    res.status(200).json({ success: true, count: guides.length, guides });
  } catch (err) {
    next(err);
  }
}

async function getByRole(req, res, next) {
  try {
    const guides = await svc.getRoleOperatingGuide(req.params.roleCode, req.user || null);
    res.status(200).json({ success: true, roleCode: req.params.roleCode.toUpperCase(), guides });
  } catch (err) {
    next(err);
  }
}

async function askVoiceAssistant(req, res, next) {
  try {
    const out = await svc.askAiVoiceAssistant(req.tenantId, req.user, req.body);
    res.status(200).json({ success: true, ...out });
  } catch (err) {
    next(err);
  }
}

async function getWalkthrough(req, res, next) {
  try {
    const walkthrough = await svc.getRoleWalkthroughPresentation(req.params.roleCode);
    res.status(200).json({ success: true, walkthrough });
  } catch (err) {
    next(err);
  }
}

module.exports = {
  listPublic,
  getByRole,
  getWalkthrough,
  askVoiceAssistant
};
