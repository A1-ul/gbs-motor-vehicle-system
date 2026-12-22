'use strict';

const service = require('./cde-commands.service');

async function operations(req, res, next) {
  try {
    const data = service.listSupportedOperations();
    res.json({ success: true, ...data });
  } catch (err) {
    next(err);
  }
}

async function list(req, res, next) {
  try {
    const commands = await service.listSignedCommands({
      systemId: req.query.systemId || null,
      tenantId: req.query.tenantId || null,
      operation: req.query.operation || null,
      executionStatus: req.query.executionStatus || null
    });
    res.json({ success: true, total: commands.length, commands });
  } catch (err) {
    next(err);
  }
}

async function detail(req, res, next) {
  try {
    const command = await service.getSignedCommandDetail(req.params.commandUid);
    res.json({ success: true, command });
  } catch (err) {
    next(err);
  }
}

async function execute(req, res, next) {
  try {
    const result = await service.issueAndExecuteSignedCommand(req.centralDev, req.body, {
      ipAddress: req.ip
    });
    res.status(result.idempotentReplay ? 200 : 201).json({
      success: true,
      command: result
    });
  } catch (err) {
    next(err);
  }
}

async function verifyEnvelope(req, res, next) {
  try {
    const verification = await service.verifySignedCommandEnvelope(req.body, {
      ipAddress: req.ip
    });
    res.json({ success: true, verification });
  } catch (err) {
    next(err);
  }
}

module.exports = {
  operations,
  list,
  detail,
  execute,
  verifyEnvelope
};
