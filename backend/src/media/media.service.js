'use strict';

const crypto = require('crypto');
const { query } = require('../config/database');
const { config } = require('../config/env');
const { recordAuditLog } = require('../audit/audit.service');

const ALLOWED_MIME_PREFIXES = ['image/', 'audio/', 'video/', 'application/pdf'];

function httpError(statusCode, code, message) {
  const err = new Error(message);
  err.statusCode = statusCode;
  err.code = code;
  return err;
}

function inferMediaKind(mimeType = '', explicitKind = null) {
  if (explicitKind && ['PHOTO', 'VIDEO', 'AUDIO', 'DOCUMENT'].includes(explicitKind)) {
    return explicitKind;
  }
  const m = String(mimeType).toLowerCase();
  if (m.startsWith('image/')) return 'PHOTO';
  if (m.startsWith('video/')) return 'VIDEO';
  if (m.startsWith('audio/')) return 'AUDIO';
  return 'DOCUMENT';
}

function validateUploadedFile(file) {
  if (!file || !file.buffer || file.buffer.length === 0) {
    throw httpError(400, 'MEDIA_FILE_REQUIRED', 'A non-empty photo, video, audio, or PDF file is required.');
  }
  const mime = String(file.mimetype || 'application/octet-stream').toLowerCase();
  const allowed = ALLOWED_MIME_PREFIXES.some((prefix) => mime.startsWith(prefix));
  if (!allowed) {
    throw httpError(415, 'UNSUPPORTED_MEDIA_TYPE', `Unsupported media MIME type: ${mime}. Allowed: image/*, audio/*, video/*, application/pdf.`);
  }
  if (file.buffer.length > 25 * 1024 * 1024) {
    throw httpError(413, 'MEDIA_FILE_TOO_LARGE', 'Media file exceeds maximum 25 MB upload limit.');
  }
}

async function storePersistentMedia({
  tenantId,
  userId,
  roleCode,
  machineId = null,
  file,
  mediaKind = null,
  caption = null
}) {
  validateUploadedFile(file);

  if (machineId) {
    const mRes = await query('SELECT id FROM registered_machines WHERE id = $1 AND tenant_id = $2', [machineId, tenantId]);
    if (mRes.rows.length === 0) {
      throw httpError(404, 'MACHINE_NOT_FOUND', 'Machine not found in this organization.');
    }
  }

  // Exact binary SHA-256 (never coerce Buffer to UTF-8 string!)
  const sha256Checksum = crypto.createHash('sha256').update(file.buffer).digest('hex');
  const resolvedKind = inferMediaKind(file.mimetype, mediaKind);
  const storageBackend = config.integrations.mediaStorage.backend;

  const ins = await query(
    `INSERT INTO media_assets
      (tenant_id, machine_id, uploaded_by_user_id, media_kind, original_filename, mime_type,
       size_bytes, sha256_checksum, storage_backend, binary_payload, caption)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)
     RETURNING id, tenant_id, machine_id, uploaded_by_user_id, media_kind, original_filename,
               mime_type, size_bytes, sha256_checksum, storage_backend, caption,
               record_source, app_environment, created_at`,
    [
      tenantId,
      machineId,
      userId,
      resolvedKind,
      file.originalname || `upload-${Date.now()}`,
      file.mimetype || 'application/octet-stream',
      file.buffer.length,
      sha256Checksum,
      storageBackend,
      file.buffer,
      caption
    ]
  );

  await recordAuditLog({
    tenantId,
    actorType: 'USER',
    actorId: userId,
    actorRole: roleCode,
    action: 'PERSISTENT_MEDIA_UPLOADED',
    entityType: 'media_assets',
    entityId: ins.rows[0].id,
    afterState: {
      mediaKind: resolvedKind,
      filename: ins.rows[0].original_filename,
      sizeBytes: ins.rows[0].size_bytes,
      sha256Checksum,
      storageBackend
    }
  });

  return ins.rows[0];
}

async function listTenantMedia(tenantId, { machineId = null, mediaKind = null } = {}) {
  const params = [tenantId];
  const clauses = ['ma.tenant_id = $1'];
  if (machineId) {
    params.push(machineId);
    clauses.push(`ma.machine_id = $${params.length}`);
  }
  if (mediaKind) {
    params.push(mediaKind);
    clauses.push(`ma.media_kind = $${params.length}`);
  }

  const res = await query(
    `SELECT ma.id, ma.tenant_id, ma.machine_id, ma.uploaded_by_user_id, ma.media_kind,
            ma.original_filename, ma.mime_type, ma.size_bytes, ma.sha256_checksum,
            ma.storage_backend, ma.caption, ma.record_source, ma.app_environment, ma.created_at,
            u.full_name AS uploader_name, rm.vin_or_serial
     FROM media_assets ma
     JOIN users u ON u.id = ma.uploaded_by_user_id
     LEFT JOIN registered_machines rm ON rm.id = ma.machine_id
     WHERE ${clauses.join(' AND ')}
     ORDER BY ma.created_at DESC
     LIMIT 100`,
    params
  );
  return res.rows;
}

async function getTenantMediaBinary(tenantId, mediaId) {
  const res = await query(
    `SELECT id, original_filename, mime_type, size_bytes, sha256_checksum, storage_backend, binary_payload, media_kind, created_at
     FROM media_assets
     WHERE id = $1 AND tenant_id = $2`,
    [mediaId, tenantId]
  );
  if (res.rows.length === 0) {
    throw httpError(404, 'MEDIA_ASSET_NOT_FOUND', 'Media asset not found in this organization.');
  }
  const row = res.rows[0];
  if (!row.binary_payload) {
    throw httpError(404, 'MEDIA_PAYLOAD_MISSING', 'Persistent binary payload is not available for this asset.');
  }
  return row;
}

module.exports = {
  storePersistentMedia,
  listTenantMedia,
  getTenantMediaBinary,
  inferMediaKind
};
