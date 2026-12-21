'use strict';

const mediaService = require('./media.service');

async function uploadMedia(req, res, next) {
  try {
    const asset = await mediaService.storePersistentMedia({
      tenantId: req.tenantId,
      userId: req.user.id,
      roleCode: req.user.roleCode,
      machineId: req.body.machineId || null,
      file: req.file,
      mediaKind: req.body.mediaKind || null,
      caption: req.body.caption || null
    });
    return res.status(201).json({ success: true, asset });
  } catch (err) {
    return next(err);
  }
}

async function listMedia(req, res, next) {
  try {
    const assets = await mediaService.listTenantMedia(req.tenantId, {
      machineId: req.query.machineId || null,
      mediaKind: req.query.mediaKind || null
    });
    return res.status(200).json({ success: true, assets });
  } catch (err) {
    return next(err);
  }
}

async function downloadMedia(req, res, next) {
  try {
    const asset = await mediaService.getTenantMediaBinary(req.tenantId, req.params.mediaId);
    res.setHeader('Content-Type', asset.mime_type);
    res.setHeader('Content-Length', String(asset.binary_payload.length));
    res.setHeader('X-Content-SHA256', asset.sha256_checksum);
    res.setHeader('X-Storage-Backend', asset.storage_backend);
    res.setHeader('Content-Disposition', `inline; filename="${asset.original_filename.replace(/"/g, '')}"`);
    return res.status(200).send(asset.binary_payload);
  } catch (err) {
    return next(err);
  }
}

module.exports = {
  uploadMedia,
  listMedia,
  downloadMedia
};
