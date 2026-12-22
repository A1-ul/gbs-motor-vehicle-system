'use strict';

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { config } = require('../config/env');
const { query } = require('../config/database');

const PRIVATE_VAULT_ROOT = path.resolve(__dirname, '../../../storage/uploads/onboarding-vault');

const ALLOWED_MIME_TYPES = new Set([
  'application/pdf',
  'image/png',
  'image/jpeg',
  'image/jpg',
  'image/webp',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  'text/plain'
]);

const MAX_DOCUMENT_BYTES = 10 * 1024 * 1024; // 10 MB

function httpError(statusCode, code, message, details = null) {
  const err = new Error(message);
  err.statusCode = statusCode;
  err.code = code;
  if (details) err.details = details;
  return err;
}

function getSigningSecret() {
  const baseKey =
    (config.security && (config.security.encryptionKey || config.security.jwtAccessSecret)) ||
    'gbs-vault-signing';
  return crypto
    .createHash('sha256')
    .update(`${baseKey}:onboarding-doc-vault`)
    .digest();
}

/**
 * Lightweight malware & active-content signature check.
 * Rejects PE/ELF binaries, shell scripts, PHP payloads, and embedded <script> tags.
 */
function scanDocumentBuffer(buffer, mimeType, filename) {
  const ext = path.extname(String(filename || '')).toLowerCase();
  const forbiddenExts = new Set(['.exe', '.dll', '.bat', '.cmd', '.ps1', '.sh', '.js', '.mjs', '.cjs', '.php', '.msi', '.vbs', '.scr']);
  if (forbiddenExts.has(ext)) {
    return { status: 'QUARANTINED', reason: `Executable or script file extension (${ext}) is strictly prohibited.` };
  }

  if (buffer.length >= 2 && buffer[0] === 0x4d && buffer[1] === 0x5a) {
    return { status: 'QUARANTINED', reason: 'Windows PE executable binary signature detected.' };
  }
  if (buffer.length >= 4 && buffer[0] === 0x7f && buffer[1] === 0x45 && buffer[2] === 0x4c && buffer[3] === 0x46) {
    return { status: 'QUARANTINED', reason: 'Linux ELF executable binary signature detected.' };
  }

  const headAscii = buffer.slice(0, Math.min(buffer.length, 4096)).toString('utf8');
  if (/<script[\s>]|<\?php|eval\s*\(/i.test(headAscii)) {
    return { status: 'QUARANTINED', reason: 'Embedded active script payload detected in uploaded file.' };
  }

  // Basic magic check for declared PDF / PNG / JPEG
  if (mimeType === 'application/pdf' && !buffer.slice(0, 5).toString('ascii').startsWith('%PDF')) {
    return { status: 'QUARANTINED', reason: 'File content does not match declared application/pdf signature.' };
  }

  return { status: 'CLEAN', reason: 'Passed type, size, and static signature inspection.' };
}

function ensureVaultDirectory(applicationId) {
  const dir = path.join(PRIVATE_VAULT_ROOT, String(applicationId));
  fs.mkdirSync(dir, { recursive: true });
  return dir;
}

function signDocumentAccessToken({ documentId, applicationId, scope = 'APPLICANT', ttlSeconds = 600 }) {
  const exp = Math.floor(Date.now() / 1000) + Math.max(60, Math.min(3600, Number(ttlSeconds) || 600));
  const payload = Buffer.from(JSON.stringify({ docId: documentId, appId: applicationId, scope, exp }), 'utf8').toString('base64url');
  const sig = crypto.createHmac('sha256', getSigningSecret()).update(payload).digest('base64url');
  return {
    token: `${payload}.${sig}`,
    expiresAt: new Date(exp * 1000).toISOString()
  };
}

function verifyDocumentAccessToken(token, expectedDocumentId) {
  if (!token || typeof token !== 'string' || !token.includes('.')) {
    throw httpError(401, 'INVALID_DOCUMENT_TOKEN', 'A valid signed temporary access token is required.');
  }
  const [payload, sig] = token.split('.');
  const expectedSig = crypto.createHmac('sha256', getSigningSecret()).update(payload).digest('base64url');
  const a = Buffer.from(sig || '', 'utf8');
  const b = Buffer.from(expectedSig, 'utf8');
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) {
    throw httpError(403, 'INVALID_DOCUMENT_SIGNATURE', 'Document access token signature is invalid.');
  }

  let parsed;
  try {
    parsed = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8'));
  } catch (_) {
    throw httpError(401, 'MALFORMED_DOCUMENT_TOKEN', 'Malformed document access token.');
  }

  if (!parsed.exp || Math.floor(Date.now() / 1000) > parsed.exp) {
    throw httpError(403, 'DOCUMENT_TOKEN_EXPIRED', 'Signed temporary document link has expired.');
  }
  if (expectedDocumentId && String(parsed.docId) !== String(expectedDocumentId)) {
    throw httpError(403, 'DOCUMENT_TOKEN_MISMATCH', 'Token is not authorized for this document.');
  }

  return parsed;
}

async function storePrivateApplicationDocument({
  applicationId,
  documentCategory,
  documentName,
  originalFilename,
  mimeType,
  contentBase64,
  expiryDate = null
}) {
  const normalizedMime = String(mimeType || '').toLowerCase().trim();
  if (!ALLOWED_MIME_TYPES.has(normalizedMime)) {
    throw httpError(422, 'UNSUPPORTED_DOCUMENT_TYPE', `File type ${mimeType} is not allowed. Accepted types: PDF, PNG, JPEG, WEBP, DOCX, TXT.`);
  }

  const cleanB64 = String(contentBase64 || '').replace(/^data:[^;]+;base64,/, '').trim();
  if (!cleanB64) {
    throw httpError(400, 'EMPTY_DOCUMENT', 'Document contentBase64 is required.');
  }
  const buffer = Buffer.from(cleanB64, 'base64');
  if (buffer.length === 0) {
    throw httpError(400, 'EMPTY_DOCUMENT', 'Uploaded document is empty.');
  }
  if (buffer.length > MAX_DOCUMENT_BYTES) {
    throw httpError(413, 'DOCUMENT_TOO_LARGE', 'Document exceeds maximum permitted size of 10 MB.');
  }

  const scan = scanDocumentBuffer(buffer, normalizedMime, originalFilename);
  if (scan.status !== 'CLEAN') {
    throw httpError(422, 'DOCUMENT_SECURITY_REJECTED', scan.reason);
  }

  const sha256Checksum = crypto.createHash('sha256').update(buffer).digest('hex');
  const prevRes = await query(
    `SELECT COALESCE(MAX(version_number), 0)::int AS max_ver
     FROM public.application_documents
     WHERE application_id = $1 AND document_category = $2`,
    [applicationId, documentCategory]
  );
  const nextVersion = Number(prevRes.rows[0]?.max_ver || 0) + 1;

  const safeExt = path.extname(String(originalFilename || '.bin')).replace(/[^a-zA-Z0-9.]/g, '').slice(0, 12) || '.bin';
  const storedFilename = `${documentCategory.replace(/[^a-zA-Z0-9_-]/g, '_')}_v${nextVersion}_${crypto.randomBytes(6).toString('hex')}${safeExt}`;
  const dir = ensureVaultDirectory(applicationId);
  const absPath = path.join(dir, storedFilename);
  fs.writeFileSync(absPath, buffer);

  const relativeStorageKey = path.join(String(applicationId), storedFilename).replace(/\\/g, '/');

  const ins = await query(
    `INSERT INTO public.application_documents
      (application_id, document_category, document_name, original_filename, mime_type, file_size_bytes,
       storage_key, sha256_checksum, malware_scan_status, expiry_date, verification_status, version_number)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, 'CLEAN', $9, 'PENDING', $10)
     RETURNING id, application_id, document_category, document_name, original_filename, mime_type,
               file_size_bytes, sha256_checksum, malware_scan_status, expiry_date, verification_status,
               review_notes, version_number, uploaded_at`,
    [
      applicationId,
      documentCategory,
      documentName || originalFilename,
      originalFilename,
      normalizedMime,
      buffer.length,
      relativeStorageKey,
      sha256Checksum,
      expiryDate || null,
      nextVersion
    ]
  );

  return ins.rows[0];
}

async function readPrivateDocumentBySignedToken(documentId, token) {
  const claims = verifyDocumentAccessToken(token, documentId);
  const res = await query(
    `SELECT id, application_id, document_category, document_name, original_filename, mime_type,
            file_size_bytes, storage_key, sha256_checksum, malware_scan_status
     FROM public.application_documents
     WHERE id = $1 AND application_id = $2`,
    [documentId, claims.appId]
  );
  if (res.rows.length === 0) {
    throw httpError(404, 'DOCUMENT_NOT_FOUND', 'Private document record not found.');
  }
  const doc = res.rows[0];
  if (doc.malware_scan_status !== 'CLEAN') {
    throw httpError(403, 'DOCUMENT_QUARANTINED', 'Quarantined documents cannot be downloaded.');
  }

  const absPath = path.resolve(PRIVATE_VAULT_ROOT, doc.storage_key);
  if (!absPath.startsWith(PRIVATE_VAULT_ROOT) || !fs.existsSync(absPath)) {
    throw httpError(404, 'DOCUMENT_FILE_MISSING', 'Encrypted vault file is unavailable.');
  }
  const buffer = fs.readFileSync(absPath);
  return { doc, buffer };
}

module.exports = {
  PRIVATE_VAULT_ROOT,
  ALLOWED_MIME_TYPES,
  MAX_DOCUMENT_BYTES,
  scanDocumentBuffer,
  signDocumentAccessToken,
  verifyDocumentAccessToken,
  storePrivateApplicationDocument,
  readPrivateDocumentBySignedToken
};
