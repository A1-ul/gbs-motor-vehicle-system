'use strict';

const service = require('./layer-b-adapter.service');

async function manifest(_req, res, next) {
  try {
    res.json({ success: true, adapter: service.getAdapterManifest() });
  } catch (err) {
    next(err);
  }
}

async function handshake(req, res, next) {
  try {
    const data = await service.executeLayerBHandshake(req.body, { ipAddress: req.ip });
    res.json({ success: true, ...data });
  } catch (err) {
    next(err);
  }
}

async function receiveCommand(req, res, next) {
  try {
    const result = await service.receiveAndExecuteLayerBCommand(req.body, { ipAddress: req.ip });
    res.json({ success: true, result });
  } catch (err) {
    next(err);
  }
}

async function syncTenantStatus(req, res, next) {
  try {
    const status = await service.syncLayerBTenantStatus(req.body);
    res.json({ success: true, tenantStatus: status });
  } catch (err) {
    next(err);
  }
}

module.exports = {
  manifest,
  handshake,
  receiveCommand,
  syncTenantStatus
};
