'use strict';

const svc = require('./firmware.service');

async function postCheck(req, res, next) {
  try {
    const version = await svc.checkFirmwareVersion(req.tenantId, req.user, req.params.machineId, req.body);
    res.status(201).json({ success: true, firmwareVersion: version });
  } catch (err) {
    next(err);
  }
}

async function getHistory(req, res, next) {
  try {
    const data = await svc.listFirmwareHistory(req.tenantId, req.params.machineId);
    res.status(200).json({ success: true, ...data });
  } catch (err) {
    next(err);
  }
}

async function postUpdate(req, res, next) {
  try {
    const out = await svc.validateAndExecuteFirmwareUpdate(req.tenantId, req.user, req.params.machineId, req.body);
    res.status(201).json({ success: true, ...out });
  } catch (err) {
    next(err);
  }
}

module.exports = {
  postCheck,
  getHistory,
  postUpdate
};
