'use strict';

const svc = require('./consultation.service');
const callSvc = require('./call-signaling.service');
const confSvc = require('./conference-rooms.service');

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

async function initiateCall(req, res, next) {
  try {
    const out = await callSvc.initiateCall({
      tenantId: req.tenantId,
      callerUser: req.user,
      calleeUserId: req.body.calleeUserId || null,
      callMode: req.body.callMode || 'VIDEO',
      roomCode: req.body.roomCode || null
    });
    res.status(201).json({ success: true, ...out });
  } catch (err) {
    next(err);
  }
}

async function answerCall(req, res, next) {
  try {
    const out = await callSvc.answerCall({
      tenantId: req.tenantId,
      actor: req.user,
      callUid: req.params.callUid
    });
    res.status(200).json({ success: true, ...out });
  } catch (err) {
    next(err);
  }
}

async function endCall(req, res, next) {
  try {
    const out = await callSvc.endCall({
      tenantId: req.tenantId,
      actor: req.user,
      callUid: req.params.callUid,
      status: req.body?.status || 'ENDED'
    });
    res.status(200).json({ success: true, ...out });
  } catch (err) {
    next(err);
  }
}

async function getCallSession(req, res, next) {
  try {
    const callSession = await callSvc.getCallSession({
      tenantId: req.tenantId,
      callUid: req.params.callUid
    });
    res.status(200).json({ success: true, callSession });
  } catch (err) {
    next(err);
  }
}

async function listActiveCalls(req, res, next) {
  try {
    const calls = await callSvc.listActiveCalls(req.tenantId);
    res.status(200).json({ success: true, count: calls.length, calls });
  } catch (err) {
    next(err);
  }
}

async function listConferences(req, res, next) {
  try {
    const conferences = await confSvc.listConferenceRooms(req.tenantId);
    res.status(200).json({ success: true, count: conferences.length, conferences });
  } catch (err) {
    next(err);
  }
}

async function createConference(req, res, next) {
  try {
    const out = await confSvc.createConferenceRoom(req.tenantId, req.user, req.body);
    res.status(201).json({ success: true, ...out });
  } catch (err) {
    next(err);
  }
}

async function getConference(req, res, next) {
  try {
    const conference = await confSvc.getConferenceRoom(req.tenantId, req.params.roomCode);
    res.status(200).json({ success: true, conference });
  } catch (err) {
    next(err);
  }
}

async function joinConference(req, res, next) {
  try {
    const out = await confSvc.joinConferenceRoom(req.tenantId, req.user, req.params.roomCode);
    res.status(200).json({ success: true, ...out });
  } catch (err) {
    next(err);
  }
}

async function leaveConference(req, res, next) {
  try {
    const out = await confSvc.leaveConferenceRoom(req.tenantId, req.user, req.params.roomCode);
    res.status(200).json({ success: true, ...out });
  } catch (err) {
    next(err);
  }
}

async function endConference(req, res, next) {
  try {
    const out = await confSvc.endConferenceRoom(req.tenantId, req.user, req.params.roomCode);
    res.status(200).json({ success: true, ...out });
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
  complete,
  initiateCall,
  answerCall,
  endCall,
  getCallSession,
  listActiveCalls,
  listConferences,
  createConference,
  getConference,
  joinConference,
  leaveConference,
  endConference
};
