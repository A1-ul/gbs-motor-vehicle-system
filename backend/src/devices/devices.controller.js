'use strict';

const devicesService = require('./devices.service');
const vciBridgeService = require('./vci-bridge.service');

async function getCables(req, res, next) {
  try {
    const cables = await devicesService.listDiagnosticCables();
    res.status(200).json({ success: true, count: cables.length, cables });
  } catch (err) {
    next(err);
  }
}

async function matchCable(req, res, next) {
  try {
    const data = await devicesService.matchVisualCableAndPort(req.tenantId, {
      machineId: req.query.machineId,
      generationId: req.query.generationId,
      machineCategory: req.query.machineCategory,
      protocolCode: req.query.protocolCode
    });
    res.status(200).json({ success: true, ...data });
  } catch (err) {
    next(err);
  }
}

async function getProtocols(req, res, next) {
  try {
    const data = await devicesService.listProtocolHub(req.query.manufacturerId);
    res.status(200).json({ success: true, ...data });
  } catch (err) {
    next(err);
  }
}

async function checkProtocol(req, res, next) {
  try {
    const data = await devicesService.checkProtocolCompatibility(req.tenantId, req.body);
    res.status(200).json({ success: true, ...data });
  } catch (err) {
    next(err);
  }
}

async function registerProtocolPackage(req, res, next) {
  try {
    const pkg = await devicesService.addProtocolPackage(req.tenantId, req.user, req.body);
    res.status(201).json({ success: true, protocolPackage: pkg });
  } catch (err) {
    next(err);
  }
}

async function getHardware(req, res, next) {
  try {
    const data = await devicesService.listHardwareRegistry(req.tenantId);
    res.status(200).json({ success: true, ...data });
  } catch (err) {
    next(err);
  }
}

async function createHardware(req, res, next) {
  try {
    const device = await devicesService.registerHardwareDevice(req.tenantId, req.user, req.body);
    res.status(201).json({ success: true, device });
  } catch (err) {
    next(err);
  }
}

async function verifyIsolation(req, res, next) {
  try {
    const device = await devicesService.verifyHardwareIsolation(req.tenantId, req.user, req.params.id, req.body);
    res.status(200).json({ success: true, device });
  } catch (err) {
    next(err);
  }
}

async function authorizeActiveTest(req, res, next) {
  try {
    const out = await devicesService.authorizeActiveTest(req.tenantId, req.user, req.params.id, req.body, req.safetyAdvisories || []);
    res.status(201).json({ success: true, ...out });
  } catch (err) {
    next(err);
  }
}

async function revertReadOnly(req, res, next) {
  try {
    const device = await devicesService.revertHardwareToReadOnly(req.tenantId, req.user, req.params.id);
    res.status(200).json({ success: true, device });
  } catch (err) {
    next(err);
  }
}

async function connect(req, res, next) {
  try {
    const out = await devicesService.connectMachine(req.tenantId, req.user, req.body);
    res.status(201).json({ success: true, ...out });
  } catch (err) {
    next(err);
  }
}

async function disconnect(req, res, next) {
  try {
    const connection = await devicesService.disconnectMachine(req.tenantId, req.user, req.params.connectionId);
    res.status(200).json({ success: true, connection });
  } catch (err) {
    next(err);
  }
}

async function listConnections(req, res, next) {
  try {
    const connections = await devicesService.listConnections(req.tenantId, req.query.machineId);
    res.status(200).json({ success: true, count: connections.length, connections });
  } catch (err) {
    next(err);
  }
}

async function postMotherboardReading(req, res, next) {
  try {
    const out = await devicesService.recordMotherboardReading(req.tenantId, req.user, req.body);
    res.status(201).json({ success: true, ...out });
  } catch (err) {
    next(err);
  }
}

async function getMotherboardReadings(req, res, next) {
  try {
    const data = await devicesService.getMotherboardReadings(req.tenantId, req.params.machineId, req.query.limit);
    res.status(200).json({ success: true, ...data });
  } catch (err) {
    next(err);
  }
}

async function postSignalCapture(req, res, next) {
  try {
    const capture = await devicesService.recordSignalCapture(req.tenantId, req.user, req.body);
    res.status(201).json({ success: true, capture });
  } catch (err) {
    next(err);
  }
}

async function getSignalCaptures(req, res, next) {
  try {
    const data = await devicesService.getSignalCaptures(req.tenantId, req.params.machineId, req.query.limit);
    res.status(200).json({ success: true, ...data });
  } catch (err) {
    next(err);
  }
}

async function ingestVciBridgeScan(req, res, next) {
  try {
    const out = await vciBridgeService.ingestLiveVciHardwareScan(req.tenantId, req.user, req.body);
    res.status(201).json({ success: true, ...out });
  } catch (err) {
    next(err);
  }
}

module.exports = {
  getCables,
  matchCable,
  getProtocols,
  checkProtocol,
  registerProtocolPackage,
  getHardware,
  createHardware,
  verifyIsolation,
  authorizeActiveTest,
  revertReadOnly,
  connect,
  disconnect,
  listConnections,
  postMotherboardReading,
  getMotherboardReadings,
  postSignalCapture,
  getSignalCaptures,
  ingestVciBridgeScan
};
