'use strict';

const svc = require('./heavy-duty.service');

async function listProfiles(req, res, next) {
  try {
    const profiles = await svc.listHeavyProfiles(req.tenantId);
    res.status(200).json({ success: true, count: profiles.length, profiles });
  } catch (err) {
    next(err);
  }
}

async function setProfile(req, res, next) {
  try {
    const profile = await svc.configureHeavyProfile(req.tenantId, req.user, req.params.machineId, req.body);
    res.status(201).json({ success: true, profile });
  } catch (err) {
    next(err);
  }
}

async function getDashboard(req, res, next) {
  try {
    const data = await svc.getHeavyMachineDashboard(req.tenantId, req.params.machineId);
    res.status(200).json({ success: true, ...data });
  } catch (err) {
    next(err);
  }
}

async function postExcavator15Pt(req, res, next) {
  try {
    const out = await svc.submitExcavator15PointChecklist(req.tenantId, req.user, req.params.machineId, req.body);
    res.status(201).json({ success: true, ...out });
  } catch (err) {
    next(err);
  }
}

async function postHydraulics(req, res, next) {
  try {
    const out = await svc.analyzeHydraulics(req.tenantId, req.user, req.params.machineId, req.body);
    res.status(201).json({ success: true, ...out });
  } catch (err) {
    next(err);
  }
}

async function postWear(req, res, next) {
  try {
    const assessment = await svc.recordWearAssessment(req.tenantId, req.user, req.params.machineId, req.body);
    res.status(201).json({ success: true, wearAssessment: assessment });
  } catch (err) {
    next(err);
  }
}

async function postLoad(req, res, next) {
  try {
    const out = await svc.analyzeLoadProfile(req.tenantId, req.user, req.params.machineId, req.body);
    res.status(201).json({ success: true, ...out });
  } catch (err) {
    next(err);
  }
}

async function postStructural(req, res, next) {
  try {
    const inspection = await svc.recordStructuralInspection(req.tenantId, req.user, req.params.machineId, req.body);
    res.status(201).json({ success: true, structuralInspection: inspection });
  } catch (err) {
    next(err);
  }
}

module.exports = {
  listProfiles,
  setProfile,
  getDashboard,
  postExcavator15Pt,
  postHydraulics,
  postWear,
  postLoad,
  postStructural
};
