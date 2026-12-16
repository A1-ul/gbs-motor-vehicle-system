'use strict';

const machinesService = require('./machines.service');

async function catalog(req, res, next) {
  try {
    const data = await machinesService.getMachineCatalog();
    res.status(200).json({ success: true, ...data });
  } catch (err) {
    next(err);
  }
}

async function addManufacturer(req, res, next) {
  try {
    const manufacturer = await machinesService.createManufacturer(req.tenantId, req.user, req.body);
    res.status(201).json({ success: true, manufacturer });
  } catch (err) {
    next(err);
  }
}

async function addModel(req, res, next) {
  try {
    const model = await machinesService.createMachineModel(req.tenantId, req.user, req.body);
    res.status(201).json({ success: true, model });
  } catch (err) {
    next(err);
  }
}

async function addGeneration(req, res, next) {
  try {
    const generation = await machinesService.createMachineGeneration(req.tenantId, req.user, req.body);
    res.status(201).json({ success: true, generation });
  } catch (err) {
    next(err);
  }
}

async function list(req, res, next) {
  try {
    const data = await machinesService.listMachines(req.tenantId, req.user, {
      category: req.query.category,
      status: req.query.status,
      search: req.query.search,
      ownerUserId: req.query.ownerUserId,
      assignedOperatorId: req.query.assignedOperatorId
    });
    res.status(200).json({ success: true, count: data.machines.length, ...data });
  } catch (err) {
    next(err);
  }
}

async function getOne(req, res, next) {
  try {
    const data = await machinesService.getMachineProfile(req.tenantId, req.params.machineId);
    res.status(200).json({ success: true, ...data });
  } catch (err) {
    next(err);
  }
}

async function register(req, res, next) {
  try {
    const out = await machinesService.registerMachine(req.tenantId, req.user, req.body);
    res.status(201).json({ success: true, ...out });
  } catch (err) {
    next(err);
  }
}

async function update(req, res, next) {
  try {
    const machine = await machinesService.updateMachine(req.tenantId, req.user, req.params.machineId, req.body);
    res.status(200).json({ success: true, machine });
  } catch (err) {
    next(err);
  }
}

async function getFailureHistory(req, res, next) {
  try {
    const profile = await machinesService.getMachineProfile(req.tenantId, req.params.machineId);
    res.status(200).json({ success: true, count: profile.failureHistory.length, failureHistory: profile.failureHistory });
  } catch (err) {
    next(err);
  }
}

async function postFailureHistory(req, res, next) {
  try {
    const entry = await machinesService.addFailureHistory(req.tenantId, req.user, req.params.machineId, req.body);
    res.status(201).json({ success: true, failureRecord: entry });
  } catch (err) {
    next(err);
  }
}

module.exports = {
  catalog,
  addManufacturer,
  addModel,
  addGeneration,
  list,
  getOne,
  register,
  update,
  getFailureHistory,
  postFailureHistory
};
