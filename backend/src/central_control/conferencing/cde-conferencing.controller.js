'use strict';

const service = require('./cde-conferencing.service');

async function infrastructure(req, res, next) {
  try {
    res.json({ success: true, infrastructure: service.getInfrastructureStatus() });
  } catch (err) {
    next(err);
  }
}

async function listRooms(req, res, next) {
  try {
    const rooms = await service.listMeetings({ status: req.query.status || null });
    res.json({ success: true, total: rooms.length, rooms });
  } catch (err) {
    next(err);
  }
}

async function getRoom(req, res, next) {
  try {
    const data = await service.getMeetingDetail(req.params.roomUid);
    res.json({ success: true, ...data });
  } catch (err) {
    next(err);
  }
}

async function createRoom(req, res, next) {
  try {
    const data = await service.scheduleOrCreateRoom(req.centralDev, req.body, { ipAddress: req.ip });
    res.status(201).json({ success: true, ...data });
  } catch (err) {
    next(err);
  }
}

async function invite(req, res, next) {
  try {
    const data = await service.inviteTenantsToRoom(req.centralDev, req.params.roomUid, req.body, { ipAddress: req.ip });
    res.status(201).json({ success: true, ...data });
  } catch (err) {
    next(err);
  }
}

async function joinTokenPublic(req, res, next) {
  try {
    const data = await service.issueRoomJoinToken(
      req.params.roomUid,
      { inviteCode: req.body.inviteCode || null, developerActor: null },
      { ipAddress: req.ip }
    );
    res.json({ success: true, ...data });
  } catch (err) {
    next(err);
  }
}

async function joinTokenDeveloper(req, res, next) {
  try {
    const data = await service.issueRoomJoinToken(
      req.params.roomUid,
      { inviteCode: null, developerActor: req.centralDev },
      { ipAddress: req.ip }
    );
    res.json({ success: true, ...data });
  } catch (err) {
    next(err);
  }
}

async function admit(req, res, next) {
  try {
    const data = await service.admitParticipant(req.centralDev, req.params.roomUid, req.params.participantId, { ipAddress: req.ip });
    res.json({ success: true, ...data });
  } catch (err) {
    next(err);
  }
}

async function mediaControls(req, res, next) {
  try {
    const data = await service.updateMediaControls(req.centralDev, req.params.roomUid, req.params.participantId, req.body);
    res.json({ success: true, ...data });
  } catch (err) {
    next(err);
  }
}

async function qualityTelemetry(req, res, next) {
  try {
    const data = await service.recordConnectionQuality(req.params.roomUid, req.params.participantId, req.body);
    res.json({ success: true, ...data });
  } catch (err) {
    next(err);
  }
}

async function removeParticipant(req, res, next) {
  try {
    const data = await service.removeParticipant(req.centralDev, req.params.roomUid, req.params.participantId, req.body || {}, { ipAddress: req.ip });
    res.json({ success: true, ...data });
  } catch (err) {
    next(err);
  }
}

async function terminate(req, res, next) {
  try {
    const data = await service.terminateMeeting(req.centralDev, req.params.roomUid, req.body || {}, { ipAddress: req.ip });
    res.json({ success: true, ...data });
  } catch (err) {
    next(err);
  }
}

module.exports = {
  infrastructure,
  listRooms,
  getRoom,
  createRoom,
  invite,
  joinTokenPublic,
  joinTokenDeveloper,
  admit,
  mediaControls,
  qualityTelemetry,
  removeParticipant,
  terminate
};
