'use strict';

const usersService = require('./users.service');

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

module.exports = {
  getRoleCounts,
  listUsers,
  getUser,
  approveUser,
  updateStatus,
  updateRole,
  deleteUser
};
