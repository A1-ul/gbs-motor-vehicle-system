'use strict';

const crypto = require('crypto');

const MAX_PROFILE_IMAGE_BYTES = 5 * 1024 * 1024; // 5 MB

const FORBIDDEN_PREFIXES = [
  Buffer.from('<svg', 'utf8'),
  Buffer.from('<?xml', 'utf8'),
  Buffer.from('<!doc', 'utf8'),
  Buffer.from('<html', 'utf8'),
  Buffer.from('<script', 'utf8'),
  Buffer.from('<?php', 'utf8'),
  Buffer.from('#!', 'utf8'),
  Buffer.from('MZ', 'utf8'), // PE/EXE
  Buffer.from([0x7f, 0x45, 0x4c, 0x46]) // ELF
];

function createInvalidImageError(message) {
  const err = new Error(message);
  err.statusCode = 400;
  err.status = 400;
  err.code = 'LOGIN_BG_INVALID_IMAGE';
  return err;
}

/**
 * Inspects actual binary magic bytes (never trusts filename extensions or client MIME claims).
 * Supports strictly JPEG, PNG, and WebP.
 */
function detectMimeFromMagicBytes(buf) {
  if (!Buffer.isBuffer(buf) || buf.length < 12) {
    return null;
  }

  // Reject any embedded script/SVG/executable headers immediately
  const headText = buf.subarray(0, Math.min(256, buf.length)).toString('utf8').trimStart().toLowerCase();
  if (
    headText.startsWith('<svg') ||
    headText.startsWith('<?xml') ||
    headText.startsWith('<html') ||
    headText.startsWith('<!doctype') ||
    headText.startsWith('<script') ||
    headText.startsWith('<?php')
  ) {
    return null;
  }
  for (const sig of FORBIDDEN_PREFIXES) {
    if (buf.length >= sig.length && buf.subarray(0, sig.length).equals(sig)) {
      return null;
    }
  }

  // JPEG: FF D8 FF
  if (buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) {
    return 'image/jpeg';
  }

  // PNG: 89 50 4E 47 0D 0A 1A 0A
  if (
    buf[0] === 0x89 &&
    buf[1] === 0x50 &&
    buf[2] === 0x4e &&
    buf[3] === 0x47 &&
    buf[4] === 0x0d &&
    buf[5] === 0x0a &&
    buf[6] === 0x1a &&
    buf[7] === 0x0a
  ) {
    return 'image/png';
  }

  // WebP: RIFF....WEBP
  if (
    buf[0] === 0x52 &&
    buf[1] === 0x49 &&
    buf[2] === 0x46 &&
    buf[3] === 0x46 &&
    buf[8] === 0x57 &&
    buf[9] === 0x45 &&
    buf[10] === 0x42 &&
    buf[11] === 0x50
  ) {
    return 'image/webp';
  }

  return null;
}

/**
 * Parses and validates either a base64 Data URL or raw Buffer.
 */
function parseAndValidateProfileImage(input) {
  let rawBuffer = null;

  if (Buffer.isBuffer(input)) {
    rawBuffer = input;
  } else if (typeof input === 'string') {
    const trimmed = input.trim();
    if (!trimmed) {
      throw createInvalidImageError('No image payload provided.');
    }
    const match = /^data:([a-z0-9.+/-]+);base64,([A-Za-z0-9+/=\s]+)$/i.exec(trimmed);
    if (!match) {
      throw createInvalidImageError('Image must be a valid base64 JPEG, PNG, or WebP upload.');
    }
    const base64Clean = match[2].replace(/\s+/g, '');
    if (base64Clean.length > Math.ceil((MAX_PROFILE_IMAGE_BYTES * 4) / 3) + 64) {
      throw createInvalidImageError('Uploaded photograph exceeds the 5 MB maximum file size.');
    }
    rawBuffer = Buffer.from(base64Clean, 'base64');
  } else {
    throw createInvalidImageError('Unsupported image payload format.');
  }

  if (!rawBuffer || rawBuffer.length === 0) {
    throw createInvalidImageError('Uploaded photograph is empty.');
  }
  if (rawBuffer.length > MAX_PROFILE_IMAGE_BYTES) {
    throw createInvalidImageError('Uploaded photograph exceeds the 5 MB maximum file size.');
  }

  const detectedMime = detectMimeFromMagicBytes(rawBuffer);
  if (!detectedMime) {
    throw createInvalidImageError(
      'Invalid or unsafe file content detected. Only authentic JPEG, PNG, or WebP photographs are accepted.'
    );
  }

  // Guard against polyglot script tags appended inside small/medium uploads
  const tailScan = rawBuffer.toString('latin1').toLowerCase();
  if (tailScan.includes('<script') || tailScan.includes('<?php')) {
    throw createInvalidImageError('Uploaded file contains forbidden executable or script markers.');
  }

  const sha256Hash = crypto.createHash('sha256').update(rawBuffer).digest('hex');

  return {
    buffer: rawBuffer,
    mimeType: detectedMime,
    byteSize: rawBuffer.length,
    sha256Hash
  };
}

module.exports = {
  MAX_PROFILE_IMAGE_BYTES,
  detectMimeFromMagicBytes,
  parseAndValidateProfileImage
};
