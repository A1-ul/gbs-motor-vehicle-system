'use strict';

const svc = require('./cde-governance.service');

async function updateRole(req, res, next) {
  try {
    const out = await svc.updateDeveloperRole(req.centralDev, req.params.id, req.body, { ipAddress: req.ip });
    res.status(200).json({ success: true, ...out });
  } catch (err) {
    next(err);
  }
}

async function updateStatus(req, res, next) {
  try {
    const out = await svc.updateDeveloperAccountStatus(req.centralDev, req.params.id, req.body, { ipAddress: req.ip });
    res.status(200).json({ success: true, ...out });
  } catch (err) {
    next(err);
  }
}

async function listDualApprovals(req, res, next) {
  try {
    const approvals = await svc.listDualApprovals({ status: req.query.status || null });
    res.status(200).json({ success: true, count: approvals.length, approvals });
  } catch (err) {
    next(err);
  }
}

async function createDualApproval(req, res, next) {
  try {
    const out = await svc.requestDualApproval(req.centralDev, req.body, { ipAddress: req.ip });
    res.status(201).json({ success: true, ...out });
  } catch (err) {
    next(err);
  }
}

async function decideDualApproval(req, res, next) {
  try {
    const out = await svc.decideDualApproval(req.centralDev, req.params.id, req.body, { ipAddress: req.ip });
    res.status(200).json({ success: true, ...out });
  } catch (err) {
    next(err);
  }
}

async function listSecrets(_req, res, next) {
  try {
    const out = await svc.listManagedSecrets();
    res.status(200).json({ success: true, ...out });
  } catch (err) {
    next(err);
  }
}

async function registerSecret(req, res, next) {
  try {
    const out = await svc.registerManagedSecretMeta(req.centralDev, req.body);
    res.status(201).json({ success: true, ...out });
  } catch (err) {
    next(err);
  }
}

async function rotateSecret(req, res, next) {
  try {
    const out = await svc.recordSecretRotation(req.centralDev, req.params.id, req.body || {}, { ipAddress: req.ip });
    res.status(200).json({ success: true, ...out });
  } catch (err) {
    next(err);
  }
}

module.exports = {
  updateRole,
  updateStatus,
  listDualApprovals,
  createDualApproval,
  decideDualApproval,
  listSecrets,
  registerSecret,
  rotateSecret
};
