'use strict';

const svc = require('./demo.service');
const trialSvc = require('./demo-trial-limit.service');
const { isSeparateDemoDatabaseConfigured } = require('../config/demo-database');

async function getStatus(_req, res) {
  const separateDb = isSeparateDemoDatabaseConfigured();
  res.status(200).json({
    success: true,
    demoAvailable: true,
    isolatedDatabase: separateDb,
    mode: separateDb ? 'SEPARATE_DEMO_DATABASE' : 'ISOLATED_TENANT_FALLBACK',
    sessionTtlMinutes: 120,
    autoPurgeEnabled: true,
    productionIsolationGuaranteed: true
  });
}

async function createSession(_req, res, next) {
  try {
    const out = await svc.createIsolatedDemoSession();
    res.status(201).json({ success: true, ...out });
  } catch (err) {
    next(err);
  }
}

async function getSession(req, res, next) {
  try {
    const out = await svc.getDemoSessionInfo(req.params.tenantId);
    res.status(200).json({ success: true, ...out });
  } catch (err) {
    next(err);
  }
}

async function getTrialQuota(req, res, next) {
  try {
    const tenantId = req.user && req.user.tenantId;
    if (!tenantId || !req.user.isDemoSandbox) {
      return res.status(403).json({
        success: false,
        error: { code: 'DEMO_CONTEXT_REQUIRED', message: 'Demo sandbox session is required to query demo trial quota.' }
      });
    }
    const quota = await trialSvc.getDemoTrialQuota(tenantId);
    return res.status(200).json({ success: true, demoTrialQuota: quota });
  } catch (err) {
    return next(err);
  }
}

async function deleteSession(req, res, next) {
  try {
    const out = await svc.destroyDemoSession(req.params.tenantId);
    res.status(200).json({ success: true, ...out });
  } catch (err) {
    next(err);
  }
}

module.exports = {
  getStatus,
  createSession,
  getSession,
  getTrialQuota,
  deleteSession
};
