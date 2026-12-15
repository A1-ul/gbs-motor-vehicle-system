'use strict';

const authService = require('./auth.service');

async function register(req, res, next) {
  try {
    const result = await authService.registerUser({
      ...req.body,
      ipAddress: req.ip,
      userAgent: req.headers['user-agent']
    });
    res.status(201).json({ success: true, ...result });
  } catch (err) {
    next(err);
  }
}

async function login(req, res, next) {
  try {
    const result = await authService.loginUser({
      ...req.body,
      deviceFingerprint: req.headers['x-device-fingerprint'] || req.body.deviceFingerprint,
      ipAddress: req.ip,
      userAgent: req.headers['user-agent']
    });
    res.status(200).json({ success: true, ...result });
  } catch (err) {
    next(err);
  }
}

async function refresh(req, res, next) {
  try {
    const result = await authService.refreshSession({
      refreshToken: req.body.refreshToken,
      deviceFingerprint: req.headers['x-device-fingerprint'],
      ipAddress: req.ip,
      userAgent: req.headers['user-agent']
    });
    res.status(200).json({ success: true, ...result });
  } catch (err) {
    next(err);
  }
}

async function logout(req, res, next) {
  try {
    const result = await authService.logoutSession({
      refreshToken: req.body.refreshToken,
      user: req.user,
      ipAddress: req.ip,
      userAgent: req.headers['user-agent']
    });
    res.status(200).json({ success: true, ...result });
  } catch (err) {
    next(err);
  }
}

async function me(req, res) {
  res.status(200).json({
    success: true,
    user: req.user
  });
}

module.exports = {
  register,
  login,
  refresh,
  logout,
  me
};
