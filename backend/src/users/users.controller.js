'use strict';

const usersService = require('./users.service');
const presenceService = require('./presence.service');
const attendanceService = require('./attendance.service');
const staffIdService = require('./staff-id.service');

async function getOnlineUsers(req, res, next) {
  try {
    await presenceService.touchUserPresence(req.user.id, { status: 'ONLINE', action: 'HEARTBEAT' });
    const directory = await presenceService.getOnlineDirectoryForTenant(req.tenantId);
    res.status(200).json({ success: true, ...directory });
  } catch (err) {
    next(err);
  }
}

async function getOnlineUserProfile(req, res, next) {
  try {
    const profile = await presenceService.getOnlineUserProfile(req.tenantId, req.params.id);
    res.status(200).json({ success: true, profile });
  } catch (err) {
    next(err);
  }
}

async function presenceHeartbeat(req, res, next) {
  try {
    const status = req.body && req.body.status === 'OFFLINE' ? 'OFFLINE' : 'ONLINE';
    await presenceService.touchUserPresence(req.user.id, { status, action: 'HEARTBEAT' });
    res.status(200).json({ success: true, status, userId: req.user.id });
  } catch (err) {
    next(err);
  }
}

async function getRoleCounts(req, res, next) {
  try {
    const data = await usersService.getRoleRegistrationCounts(req.tenantId);
    res.status(200).json({ success: true, ...data });
  } catch (err) {
    next(err);
  }
}

async function listUsers(req, res, next) {
  try {
    const data = await usersService.listUsers(req.tenantId, {
      role: req.query.role,
      accountStatus: req.query.accountStatus,
      approvalStatus: req.query.approvalStatus
    });
    res.status(200).json({ success: true, ...data });
  } catch (err) {
    next(err);
  }
}

async function getUser(req, res, next) {
  try {
    const user = await usersService.getUserDetail(req.tenantId, req.params.id);
    res.status(200).json({ success: true, user });
  } catch (err) {
    next(err);
  }
}

async function approveUser(req, res, next) {
  try {
    const user = await usersService.reviewUserApproval(
      req.tenantId,
      req.params.id,
      req.body,
      req.user,
      { ipAddress: req.ip, userAgent: req.headers['user-agent'] }
    );
    res.status(200).json({ success: true, user });
  } catch (err) {
    next(err);
  }
}

async function updateStatus(req, res, next) {
  try {
    const user = await usersService.changeUserStatus(
      req.tenantId,
      req.params.id,
      req.body,
      req.user,
      { ipAddress: req.ip, userAgent: req.headers['user-agent'] }
    );
    res.status(200).json({ success: true, user });
  } catch (err) {
    next(err);
  }
}

async function updateRole(req, res, next) {
  try {
    const user = await usersService.changeUserRole(
      req.tenantId,
      req.params.id,
      req.body,
      req.user,
      { ipAddress: req.ip, userAgent: req.headers['user-agent'] }
    );
    res.status(200).json({ success: true, user });
  } catch (err) {
    next(err);
  }
}

async function deleteUser(req, res, next) {
  try {
    const deleted = await usersService.removeUser(
      req.tenantId,
      req.params.id,
      req.user,
      { ipAddress: req.ip, userAgent: req.headers['user-agent'] }
    );
    res.status(200).json({ success: true, deleted });
  } catch (err) {
    next(err);
  }
}

async function getAttendancePolicy(req, res, next) {
  try {
    const policy = await attendanceService.getAttendancePolicy(req.tenantId);
    res.status(200).json({ success: true, policy });
  } catch (err) {
    next(err);
  }
}

async function updateAttendancePolicy(req, res, next) {
  try {
    const policy = await attendanceService.upsertAttendancePolicy(req.tenantId, req.user, req.body, {
      ipAddress: req.ip
    });
    res.status(200).json({ success: true, policy });
  } catch (err) {
    next(err);
  }
}

async function checkAttendanceGeofence(req, res, next) {
  try {
    const check = await attendanceService.checkGeofenceAccess(req.tenantId, {
      latitude: req.query.latitude,
      longitude: req.query.longitude
    });
    res.status(200).json({ success: true, ...check });
  } catch (err) {
    next(err);
  }
}

async function recordAttendanceClock(req, res, next) {
  try {
    const out = await attendanceService.recordAttendanceClock(req.tenantId, req.user, req.body, {
      ipAddress: req.ip,
      deviceFingerprint: req.body.deviceFingerprint || null
    });
    res.status(201).json({ success: true, ...out });
  } catch (err) {
    next(err);
  }
}

async function listAttendanceLogs(req, res, next) {
  try {
    const logs = await attendanceService.listAttendanceLogs(req.tenantId, req.user, {
      limit: req.query.limit
    });
    res.status(200).json({ success: true, count: logs.length, logs });
  } catch (err) {
    next(err);
  }
}

async function getMyStaffIdCard(req, res, next) {
  try {
    const data = await staffIdService.getStaffIdCardForUser(req.tenantId, req.user, 'me');
    res.status(200).json({ success: true, ...data });
  } catch (err) {
    next(err);
  }
}

async function listStaffIdCards(req, res, next) {
  try {
    const data = await staffIdService.listTenantStaffIdCards(req.tenantId);
    res.status(200).json({ success: true, count: data.cards.length, ...data });
  } catch (err) {
    next(err);
  }
}

async function getUserStaffIdCard(req, res, next) {
  try {
    const data = await staffIdService.getStaffIdCardForUser(req.tenantId, req.user, req.params.userId);
    res.status(200).json({ success: true, ...data });
  } catch (err) {
    next(err);
  }
}

async function issueStaffIdCard(req, res, next) {
  try {
    const out = await staffIdService.issueOrUpdateStaffIdCard(req.tenantId, req.user, req.params.userId, req.body, {
      ipAddress: req.ip
    });
    res.status(201).json({ success: true, ...out });
  } catch (err) {
    next(err);
  }
}

async function downloadStaffIdCardPdf(req, res, next) {
  try {
    const out = await staffIdService.generateStaffIdCardPdfBuffer(req.tenantId, req.user, req.params.userId);
    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Disposition', `attachment; filename="${out.filename}"`);
    res.status(200).send(out.buffer);
  } catch (err) {
    next(err);
  }
}

module.exports = {
  getOnlineUsers,
  getOnlineUserProfile,
  presenceHeartbeat,
  getAttendancePolicy,
  updateAttendancePolicy,
  checkAttendanceGeofence,
  recordAttendanceClock,
  listAttendanceLogs,
  getMyStaffIdCard,
  listStaffIdCards,
  getUserStaffIdCard,
  issueStaffIdCard,
  downloadStaffIdCardPdf,
  getRoleCounts,
  listUsers,
  getUser,
  approveUser,
  updateStatus,
  updateRole,
  deleteUser
};
