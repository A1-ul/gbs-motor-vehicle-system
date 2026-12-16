'use strict';

const anatomyService = require('./anatomy.service');

async function getOverview(req, res, next) {
  try {
    const data = await anatomyService.getGenerationOverview(req.params.generationId);
    res.status(200).json({ success: true, ...data });
  } catch (err) {
    next(err);
  }
}

async function addSystem(req, res, next) {
  try {
    const system = await anatomyService.createSystem(req.tenantId, req.user, req.params.generationId, req.body);
    res.status(201).json({ success: true, system });
  } catch (err) {
    next(err);
  }
}

async function addBlueprint(req, res, next) {
  try {
    const blueprint = await anatomyService.createBlueprint(req.tenantId, req.user, req.params.generationId, req.body);
    res.status(201).json({ success: true, blueprint });
  } catch (err) {
    next(err);
  }
}

async function addComponent(req, res, next) {
  try {
    const component = await anatomyService.createComponent(req.tenantId, req.user, req.params.generationId, req.body);
    res.status(201).json({ success: true, component });
  } catch (err) {
    next(err);
  }
}

async function addConnection(req, res, next) {
  try {
    const connection = await anatomyService.createComponentConnection(req.tenantId, req.user, req.body);
    res.status(201).json({ success: true, connection });
  } catch (err) {
    next(err);
  }
}

async function getComponent(req, res, next) {
  try {
    const data = await anatomyService.getComponentDigitalIdentity(req.tenantId, req.params.componentId, req.query.machineId);
    res.status(200).json({ success: true, ...data });
  } catch (err) {
    next(err);
  }
}

async function getConnections(req, res, next) {
  try {
    const data = await anatomyService.getMachineConnectionsGraph(req.tenantId, req.params.machineId);
    res.status(200).json({ success: true, ...data });
  } catch (err) {
    next(err);
  }
}

async function get3DModel(req, res, next) {
  try {
    const data = await anatomyService.getMachine3DExplodedModel(req.tenantId, req.params.machineId);
    res.status(200).json({ success: true, ...data });
  } catch (err) {
    next(err);
  }
}

async function getTwin(req, res, next) {
  try {
    const twin = await anatomyService.getDigitalTwin(req.tenantId, req.params.machineId);
    res.status(200).json({ success: true, digitalTwin: twin });
  } catch (err) {
    next(err);
  }
}

async function syncTwin(req, res, next) {
  try {
    const twin = await anatomyService.syncDigitalTwin(req.tenantId, req.user, req.params.machineId, req.body);
    res.status(200).json({ success: true, digitalTwin: twin });
  } catch (err) {
    next(err);
  }
}

async function getSequences(req, res, next) {
  try {
    const data = await anatomyService.getSequences(req.params.generationId, req.query.mode, req.query.systemId);
    res.status(200).json({ success: true, ...data });
  } catch (err) {
    next(err);
  }
}

async function validateStep(req, res, next) {
  try {
    const out = await anatomyService.validateSequenceStepExecution(req.tenantId, req.user, req.body);
    res.status(200).json({ success: true, ...out });
  } catch (err) {
    next(err);
  }
}

async function localizeFault(req, res, next) {
  try {
    const out = await anatomyService.localizeFaultToSmallestComponent(req.tenantId, req.user, req.params.machineId, req.body);
    res.status(200).json({ success: true, ...out });
  } catch (err) {
    next(err);
  }
}

module.exports = {
  getOverview,
  addSystem,
  addBlueprint,
  addComponent,
  addConnection,
  getComponent,
  getConnections,
  get3DModel,
  getTwin,
  syncTwin,
  getSequences,
  validateStep,
  localizeFault
};
