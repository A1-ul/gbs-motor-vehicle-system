'use strict';

const svc = require('./consultation.service');

async function request(req, res, next) {
  try {
    const out = await svc.requestConsultation(req.tenantId, req.user, req.body);
    res.status(201).json({ success: true, ...out });
  } catch (err) {
    next(err);
  }
}

async function list(req, res, next) {
  try {
    const consultations = await svc.listConsultations(req.tenantId, req.query);
    res.status(200).json({ success: true, count: consultations.length, consultations });
  } catch (err) {
    next(err);
  }
}

async function getOne(req, res, next) {
  try {
    const out = await svc.getConsultationDetails(req.tenantId, req.params.id);
    res.status(200).json({ success: true, ...out });
  } catch (err) {
    next(err);
  }
}

async function start(req, res, next) {
  try {
    const out = await svc.startConsultationSession(req.tenantId, req.user, req.params.id);
    res.status(200).json({ success: true, ...out });
  } catch (err) {
    next(err);
  }
}

async function invite(req, res, next) {
  try {
    const out = await svc.inviteParticipant(req.tenantId, req.user, req.params.id, req.body);
    res.status(200).json({ success: true, ...out });
  } catch (err) {
    next(err);
  }
}

async function join(req, res, next) {
  try {
    const participant = await svc.joinOrLeaveConsultation(req.tenantId, req.user, req.params.id, 'JOIN');
    res.status(200).json({ success: true, participant });
  } catch (err) {
    next(err);
  }
}

async function leave(req, res, next) {
  try {
    const participant = await svc.joinOrLeaveConsultation(req.tenantId, req.user, req.params.id, 'LEAVE');
    res.status(200).json({ success: true, participant });
  } catch (err) {
    next(err);
  }
}

const VALID_ARTIFACT_TYPES = ['HD_CAMERA_IMAGE', 'DIAGNOSTIC_SNAPSHOT', 'AUDIO_RECORDING_META', 'GUIDANCE_NOTE'];

async function postArtifact(req, res, next) {
  try {
    const artifactType = req.body.artifactType || 'HD_CAMERA_IMAGE';
    if (!VALID_ARTIFACT_TYPES.includes(artifactType)) {
      return res.status(400).json({
        success: false,
        error: { code: 'VALIDATION_ERROR', message: `artifactType must be one of: ${VALID_ARTIFACT_TYPES.join(', ')}` }
      });
    }
    let metadata = req.body.metadata;
    if (typeof metadata === 'string') {
      try { metadata = JSON.parse(metadata); } catch (_) { metadata = {}; }
    }
    const artifact = await svc.addArtifact(
      req.tenantId,
      req.user,
      req.params.id,
      {
        artifactType,
        fileUrl: req.body.fileUrl,
        caption: req.body.caption,
        metadata
      },
      req.file || null
    );
    return res.status(201).json({ success: true, artifact });
  } catch (err) {
    return next(err);
  }
}

async function complete(req, res, next) {
  try {
    const consultation = await svc.completeConsultationSession(req.tenantId, req.user, req.params.id, req.body || {});
    res.status(200).json({ success: true, consultation });
  } catch (err) {
    next(err);
  }
}

module.exports = {
  request,
  list,
  getOne,
  start,
  invite,
  join,
  leave,
  postArtifact,
  complete
};
