'use strict';

const svc = require('./maintenance.service');

async function getSchedules(req, res, next) {
  try {
    const schedules = await svc.listSchedules(req.tenantId, {
      machineId: req.query.machineId,
      status: req.query.status
    });
    res.status(200).json({ success: true, count: schedules.length, schedules });
  } catch (err) {
    next(err);
  }
}

async function postSchedule(req, res, next) {
  try {
    const schedule = await svc.createSchedule(req.tenantId, req.user, req.body);
    res.status(201).json({ success: true, schedule });
  } catch (err) {
    next(err);
  }
}

async function patchSchedule(req, res, next) {
  try {
    const schedule = await svc.updateScheduleStatus(req.tenantId, req.user, req.params.scheduleId, req.body);
    res.status(200).json({ success: true, schedule });
  } catch (err) {
    next(err);
  }
}

async function getServiceHistory(req, res, next) {
  try {
    const history = await svc.listMachineServiceHistory(req.tenantId, req.params.machineId);
    res.status(200).json({ success: true, count: history.length, serviceHistory: history });
  } catch (err) {
    next(err);
  }
}

async function postServiceHistory(req, res, next) {
  try {
    const entry = await svc.addServiceHistoryEntry(req.tenantId, req.user, req.params.machineId, req.body);
    res.status(201).json({ success: true, serviceEntry: entry });
  } catch (err) {
    next(err);
  }
}

module.exports = {
  getSchedules,
  postSchedule,
  patchSchedule,
  getServiceHistory,
  postServiceHistory
};
