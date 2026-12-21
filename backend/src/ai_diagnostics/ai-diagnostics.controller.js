'use strict';

const service = require('./ai-diagnostics.service');

async function postAnalyze(req, res, next) {
  try {
    const out = await service.analyzeDiagnosticMedia({
      tenantId: req.tenantId,
      userId: req.user.id,
      roleCode: req.user.roleCode,
      machineId: req.body.machineId,
      faultId: req.body.faultId || null,
      analysisType: req.body.analysisType || 'VISUAL_PHOTO',
      symptomNotes: req.body.symptomNotes || '',
      file: req.file || null,
      mediaAssetId: req.body.mediaAssetId || null
    });
    return res.status(201).json({ success: true, ...out });
  } catch (err) {
    return next(err);
  }
}

async function getList(req, res, next) {
  try {
    const analyses = await service.listAiDiagnostics(req.tenantId, {
      machineId: req.query.machineId || null,
      analysisType: req.query.analysisType || null
    });
    return res.status(200).json({ success: true, analyses });
  } catch (err) {
    return next(err);
  }
}

async function getDetail(req, res, next) {
  try {
    const analysis = await service.getAiDiagnosticDetail(req.tenantId, req.params.analysisId);
    return res.status(200).json({ success: true, analysis });
  } catch (err) {
    return next(err);
  }
}

async function patchVerify(req, res, next) {
  try {
    const updated = await service.verifyFollowUpDiagnostic({
      tenantId: req.tenantId,
      userId: req.user.id,
      roleCode: req.user.roleCode,
      analysisId: req.params.analysisId,
      verificationStatus: req.body.verificationStatus,
      followUpNotes: req.body.followUpNotes || ''
    });
    return res.status(200).json({ success: true, analysis: updated });
  } catch (err) {
    return next(err);
  }
}

async function postBypassPlan(req, res, next) {
  try {
    const plan = await service.generateUnrestrictedBypassPlan({
      tenantId: req.tenantId,
      userId: req.user.id,
      roleCode: req.user.roleCode,
      machineId: req.body.machineId,
      issueSummary: req.body.issueSummary,
      subsystem: req.body.subsystem || 'General Powertrain'
    });
    return res.status(200).json({ success: true, plan });
  } catch (err) {
    return next(err);
  }
}

module.exports = {
  postAnalyze,
  getList,
  getDetail,
  patchVerify,
  postBypassPlan
};
