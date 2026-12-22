'use strict';

const svc = require('./cde-registry.service');
const integrationSvc = require('./cde-product-integration.service');
const aiRegistrySvc = require('../../ai_voice/ai-voice-registry.service');

async function listSystems(req, res, next) {
  try {
    const systems = await svc.listRegisteredSystems({
      verificationStatus: req.query.status || null,
      productCategory: req.query.category || null
    });
    res.status(200).json({ success: true, count: systems.length, systems });
  } catch (err) {
    next(err);
  }
}

async function getSystem(req, res, next) {
  try {
    const out = await svc.getSystemDetail(req.params.systemId);
    res.status(200).json({ success: true, ...out });
  } catch (err) {
    next(err);
  }
}

async function registerSystem(req, res, next) {
  try {
    const out = await svc.registerNewSystem(req.centralDev, req.body, { ipAddress: req.ip });
    res.status(201).json({ success: true, ...out });
  } catch (err) {
    next(err);
  }
}

async function issueCredential(req, res, next) {
  try {
    const out = await svc.issueSystemCredential(req.centralDev, req.params.systemId, req.body || {}, { ipAddress: req.ip });
    res.status(201).json({ success: true, ...out });
  } catch (err) {
    next(err);
  }
}

async function rotateCredential(req, res, next) {
  try {
    const out = await svc.rotateSystemCredential(req.centralDev, req.params.systemId, { ipAddress: req.ip });
    res.status(200).json({ success: true, ...out });
  } catch (err) {
    next(err);
  }
}

async function revokeCredential(req, res, next) {
  try {
    const out = await svc.revokeSystemCredential(req.centralDev, req.params.credentialId, { ipAddress: req.ip });
    res.status(200).json({ success: true, ...out });
  } catch (err) {
    next(err);
  }
}

async function verifyTechnical(req, res, next) {
  try {
    const out = await svc.recordTechnicalVerification(req.centralDev, req.params.systemId, req.body || {}, { ipAddress: req.ip });
    res.status(200).json({ success: true, ...out });
  } catch (err) {
    next(err);
  }
}

async function verifySecurity(req, res, next) {
  try {
    const out = await svc.recordSecurityVerification(req.centralDev, req.params.systemId, req.body || {}, { ipAddress: req.ip });
    res.status(200).json({ success: true, ...out });
  } catch (err) {
    next(err);
  }
}

async function approveProduction(req, res, next) {
  try {
    const out = await svc.approveSystemForProduction(req.centralDev, req.params.systemId, { ipAddress: req.ip });
    res.status(200).json({ success: true, ...out });
  } catch (err) {
    next(err);
  }
}

async function sdkManifest(req, res, next) {
  try {
    const manifest = await svc.getSdkManifest(req.params.systemId);
    res.status(200).json({ success: true, manifest });
  } catch (err) {
    next(err);
  }
}

async function integrationPlan(_req, res, next) {
  try {
    const plan = await integrationSvc.getIndividualProductIntegrationPlan();
    res.status(200).json({ success: true, ...plan });
  } catch (err) {
    next(err);
  }
}

async function verifyHandshake(req, res, next) {
  try {
    const out = await integrationSvc.runIndividualProductVerificationHandshake(req.centralDev, req.params.systemId, { ipAddress: req.ip });
    res.status(200).json({ success: true, ...out });
  } catch (err) {
    next(err);
  }
}

async function registerAiConnector(req, res, next) {
  try {
    const out = await aiRegistrySvc.registerFutureAiSystemConnector(req.centralDev, req.body || {});
    res.status(201).json({ success: true, ...out });
  } catch (err) {
    next(err);
  }
}

module.exports = {
  listSystems,
  getSystem,
  registerSystem,
  issueCredential,
  rotateCredential,
  revokeCredential,
  verifyTechnical,
  verifySecurity,
  approveProduction,
  sdkManifest,
  integrationPlan,
  verifyHandshake,
  registerAiConnector
};
