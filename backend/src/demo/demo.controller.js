'use strict';

const svc = require('./demo.service');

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

async function deleteSession(req, res, next) {
  try {
    const out = await svc.destroyDemoSession(req.params.tenantId);
    res.status(200).json({ success: true, ...out });
  } catch (err) {
    next(err);
  }
}

module.exports = {
  createSession,
  getSession,
  deleteSession
};
