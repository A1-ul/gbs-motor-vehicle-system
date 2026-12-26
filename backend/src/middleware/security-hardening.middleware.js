'use strict';

const net = require('net');

const DANGEROUS_KEYS = new Set(['__proto__', 'constructor', 'prototype']);

/**
 * Recursively detects prototype pollution keys in parsed JSON payloads.
 * Uses Object.keys + own-property check so literal "__proto__" keys parsed by JSON.parse are caught.
 */
function hasPrototypePollutionKey(value, depth = 0) {
  if (!value || typeof value !== 'object' || depth > 12) return false;
  if (Array.isArray(value)) {
    return value.some((item) => hasPrototypePollutionKey(item, depth + 1));
  }
  const ownKeys = Object.getOwnPropertyNames(value);
  for (const key of ownKeys) {
    if (DANGEROUS_KEYS.has(key)) return true;
    if (hasPrototypePollutionKey(value[key], depth + 1)) return true;
  }
  return false;
}

/**
 * Middleware: sets strict Permissions-Policy (blocking covert third-party camera/mic/GPS)
 * and rejects prototype-pollution payloads with 400.
 */
function securityHardeningMiddleware(req, res, next) {
  res.setHeader(
    'Permissions-Policy',
    'camera=(self), microphone=(self), geolocation=(self), usb=(self), serial=(self), bluetooth=(self), payment=()'
  );

  if (req.rawBody && /"(__proto__|constructor|prototype)"\s*:/.test(req.rawBody)) {
    return res.status(400).json({
      success: false,
      error: {
        code: 'PROTOTYPE_POLLUTION_BLOCKED',
        message: 'Request payload contains forbidden object prototype keys.'
      }
    });
  }

  if (req.body && hasPrototypePollutionKey(req.body)) {
    return res.status(400).json({
      success: false,
      error: {
        code: 'PROTOTYPE_POLLUTION_BLOCKED',
        message: 'Request payload contains forbidden object prototype keys.'
      }
    });
  }

  return next();
}

/**
 * Checks whether an IPv4/IPv6 address belongs to private, loopback, link-local,
 * or cloud metadata ranges (SSRF protection).
 */
function isPrivateOrRestrictedHost(hostname) {
  const host = String(hostname || '').trim().toLowerCase().replace(/^\[|\]$/g, '');
  if (!host) return true;
  if (
    host === 'localhost' ||
    host === 'metadata.google.internal' ||
    host === 'metadata' ||
    host.endsWith('.local') ||
    host.endsWith('.internal')
  ) {
    return true;
  }

  const ipVersion = net.isIP(host);
  if (ipVersion === 4) {
    const parts = host.split('.').map(Number);
    if (parts[0] === 0 || parts[0] === 10 || parts[0] === 127) return true;
    if (parts[0] === 169 && parts[1] === 254) return true; // Cloud metadata / link-local
    if (parts[0] === 172 && parts[1] >= 16 && parts[1] <= 31) return true;
    if (parts[0] === 192 && parts[1] === 168) return true;
    if (parts[0] === 100 && parts[1] >= 64 && parts[1] <= 127) return true; // CGNAT
    return false;
  }

  if (ipVersion === 6) {
    if (host === '::1' || host === '::' || host.startsWith('fe80:') || host.startsWith('fc') || host.startsWith('fd')) {
      return true;
    }
    if (host.startsWith('::ffff:')) {
      return isPrivateOrRestrictedHost(host.slice(7));
    }
  }

  return false;
}

/**
 * Validates outbound webhook / external product URLs against SSRF attacks.
 */
function assertSafeOutboundUrl(rawUrl, { requireHttps = false } = {}) {
  let parsed;
  try {
    parsed = new URL(String(rawUrl || '').trim());
  } catch (_) {
    const err = new Error('Invalid outbound URL format.');
    err.statusCode = 400;
    err.code = 'INVALID_URL';
    throw err;
  }

  const allowedProtocols = requireHttps ? ['https:'] : ['https:', 'http:'];
  if (!allowedProtocols.includes(parsed.protocol)) {
    const err = new Error(`URL protocol ${parsed.protocol} is forbidden.`);
    err.statusCode = 400;
    err.code = 'SSRF_FORBIDDEN_PROTOCOL';
    throw err;
  }

  if (isPrivateOrRestrictedHost(parsed.hostname)) {
    const err = new Error(`Outbound requests to private, loopback, or metadata host (${parsed.hostname}) are blocked.`);
    err.statusCode = 403;
    err.code = 'SSRF_BLOCKED_PRIVATE_HOST';
    throw err;
  }

  return parsed.toString();
}

/**
 * Strips script/HTML injection vectors from plain-text fields.
 */
function sanitizePlainText(input) {
  return String(input || '')
    .replace(/<script[\s\S]*?>[\s\S]*?<\/script>/gi, '')
    .replace(/<\/?[^>]+(>|$)/g, '')
    .replace(/javascript:/gi, '')
    .trim();
}

/**
 * Blocks any public or unauthorized HTTP inspection of server/client source code,
 * environment secrets, git metadata, database SQL, or source map bundles.
 */
const CONFIDENTIAL_SOURCE_PATTERNS = [
  /^\/(\.git|\.env|backend|database|scripts|security|storage|node_modules)(\/|$)/i,
  /^\/frontend\/src(\/|$)/i,
  /^\/(server\.js|package\.json|package-lock\.json|render\.yaml|jest\.config\.js|vite\.config\.js|tailwind\.config\.js|\.gitignore|\.eslintrc.*)$/i,
  /\.map(\?.*)?$/i
];

function blockConfidentialSourceMiddleware(req, res, next) {
  let decodedPath = req.path || '/';
  try {
    decodedPath = decodeURIComponent(decodedPath);
  } catch (_) {
    // keep raw req.path when malformed encoding is supplied
  }
  const normalized = decodedPath.replace(/\\/g, '/');

  if (normalized.startsWith('/api/v1/dev-control/security/source-code')) {
    return next();
  }

  if (CONFIDENTIAL_SOURCE_PATTERNS.some((re) => re.test(normalized))) {
    return res.status(403).json({
      success: false,
      error: {
        code: 'SOURCE_CODE_CONFIDENTIAL',
        message: 'System source code is strictly confidential and protected. Access is restricted exclusively to the verified Platform Developer.'
      }
    });
  }

  return next();
}

module.exports = {
  hasPrototypePollutionKey,
  securityHardeningMiddleware,
  blockConfidentialSourceMiddleware,
  isPrivateOrRestrictedHost,
  assertSafeOutboundUrl,
  sanitizePlainText
};
