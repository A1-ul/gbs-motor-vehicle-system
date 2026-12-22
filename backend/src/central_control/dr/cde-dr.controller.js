'use strict';

const drService = require('./cde-backup-dr.service');
const deployService = require('./cde-deployments.service');

async function vaultStatus(req, res, next) {
  try {
    res.json({ success: true, vault: drService.getOffsiteVaultStatus() });
  } catch (err) {
    next(err);
  }
}

async function getPolicy(req, res, next) {
  try {
    const data = await drService.getDrPolicy(req.params.systemId);
    res.json({ success: true, ...data });
  } catch (err) {
    next(err);
  }
}

async function updatePolicy(req, res, next) {
  try {
    const data = await drService.upsertDrPolicy(req.centralDev, req.params.systemId, req.body, { ipAddress: req.ip });
    res.json({ success: true, ...data });
  } catch (err) {
    next(err);
  }
}

async function listBackups(req, res, next) {
  try {
    const backups = await drService.listBackups({ systemId: req.query.systemId || null });
    res.json({ success: true, total: backups.length, backups });
  } catch (err) {
    next(err);
  }
}

async function registerBackup(req, res, next) {
  try {
    const data = await drService.registerEncryptedBackup(req.centralDev, req.body, { ipAddress: req.ip });
    res.status(201).json({ success: true, ...data });
  } catch (err) {
    next(err);
  }
}

async function verifyBackup(req, res, next) {
  try {
    const data = await drService.verifyBackupIntegrity(req.centralDev, req.params.backupId, req.body, { ipAddress: req.ip });
    res.json({ success: true, ...data });
  } catch (err) {
    next(err);
  }
}

async function listDrills(req, res, next) {
  try {
    const drills = await drService.listRestoreDrills({ systemId: req.query.systemId || null });
    res.json({ success: true, total: drills.length, drills });
  } catch (err) {
    next(err);
  }
}

async function runDrill(req, res, next) {
  try {
    const data = await drService.executeRestoreDrill(req.centralDev, req.body, { ipAddress: req.ip });
    res.status(201).json({ success: true, ...data });
  } catch (err) {
    next(err);
  }
}

async function listReleases(req, res, next) {
  try {
    const releases = await deployService.listControlledReleases({
      systemId: req.query.systemId || null,
      targetEnvironment: req.query.targetEnvironment || null
    });
    res.json({ success: true, total: releases.length, releases });
  } catch (err) {
    next(err);
  }
}

async function createRelease(req, res, next) {
  try {
    const data = await deployService.createControlledRelease(req.centralDev, req.body, { ipAddress: req.ip });
    res.status(201).json({ success: true, ...data });
  } catch (err) {
    next(err);
  }
}

async function approveRelease(req, res, next) {
  try {
    const data = await deployService.approveControlledRelease(req.centralDev, req.params.releaseId, { ipAddress: req.ip });
    res.json({ success: true, ...data });
  } catch (err) {
    next(err);
  }
}

async function markDeployed(req, res, next) {
  try {
    const data = await deployService.markReleaseDeployed(req.centralDev, req.params.releaseId, req.body, { ipAddress: req.ip });
    res.json({ success: true, ...data });
  } catch (err) {
    next(err);
  }
}

async function rollbackRelease(req, res, next) {
  try {
    const data = await deployService.rollbackControlledRelease(req.centralDev, req.params.releaseId, req.body, { ipAddress: req.ip });
    res.json({ success: true, ...data });
  } catch (err) {
    next(err);
  }
}

module.exports = {
  vaultStatus,
  getPolicy,
  updatePolicy,
  listBackups,
  registerBackup,
  verifyBackup,
  listDrills,
  runDrill,
  listReleases,
  createRelease,
  approveRelease,
  markDeployed,
  rollbackRelease
};
