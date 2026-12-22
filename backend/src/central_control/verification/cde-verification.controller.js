'use strict';

const svc = require('./cde-verification.service');

async function biometricProviderStatus(_req, res) {
  res.status(200).json({ success: true, biometricProvider: svc.getBiometricProviderStatus() });
}

async function assessCamera(req, res, next) {
  try {
    const out = await svc.assessLiveCameraQuality(req.centralDev, req.body, { ipAddress: req.ip });
    res.status(out.accepted ? 200 : 422).json({ success: out.accepted, ...out });
  } catch (err) {
    next(err);
  }
}

async function cameraHistory(req, res, next) {
  try {
    const receipts = await svc.listCameraVerificationReceipts(req.centralDev.id);
    res.status(200).json({ success: true, receipts });
  } catch (err) {
    next(err);
  }
}

async function beginPasskeyRegister(req, res, next) {
  try {
    const options = await svc.beginPasskeyRegistration(req.centralDev, req.body || {});
    res.status(200).json({ success: true, options });
  } catch (err) {
    next(err);
  }
}

async function verifyPasskeyRegister(req, res, next) {
  try {
    const out = await svc.completePasskeyRegistration(req.centralDev, req.body, { ipAddress: req.ip });
    res.status(201).json({ success: true, ...out });
  } catch (err) {
    next(err);
  }
}

async function listPasskeys(req, res, next) {
  try {
    const credentials = await svc.listPasskeys(req.centralDev.id);
    res.status(200).json({ success: true, credentials });
  } catch (err) {
    next(err);
  }
}

async function revokePasskey(req, res, next) {
  try {
    const out = await svc.revokePasskey(req.centralDev.id, req.params.id);
    res.status(200).json({ success: true, ...out });
  } catch (err) {
    next(err);
  }
}

async function beginPasskeyAuth(req, res, next) {
  try {
    const options = await svc.beginPasskeyAssertion(req.centralDev);
    res.status(200).json({ success: true, options });
  } catch (err) {
    next(err);
  }
}

async function verifyPasskeyAuth(req, res, next) {
  try {
    const out = await svc.completePasskeyAssertion(req.centralDev, req.body, { ipAddress: req.ip });
    res.status(200).json({ success: true, ...out });
  } catch (err) {
    next(err);
  }
}

async function evaluateRisk(req, res, next) {
  try {
    const out = await svc.evaluateSessionRisk(req.centralDev, {
      operationCode: req.body?.operationCode,
      ipAddress: req.ip
    });
    res.status(200).json({ success: true, ...out });
  } catch (err) {
    next(err);
  }
}

async function verifyReauth(req, res, next) {
  try {
    const out = await svc.verifyStepUpReauth(req.centralDev, req.body, { ipAddress: req.ip });
    res.status(200).json({ success: true, ...out });
  } catch (err) {
    next(err);
  }
}

module.exports = {
  biometricProviderStatus,
  assessCamera,
  cameraHistory,
  beginPasskeyRegister,
  verifyPasskeyRegister,
  listPasskeys,
  revokePasskey,
  beginPasskeyAuth,
  verifyPasskeyAuth,
  evaluateRisk,
  verifyReauth
};
