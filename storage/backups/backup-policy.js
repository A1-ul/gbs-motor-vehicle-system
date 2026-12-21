'use strict';

const path = require('path');

const BACKUP_POLICY = Object.freeze({
  directory: path.resolve(__dirname),
  encryptionAlgorithm: 'aes-256-gcm',
  hashAlgorithm: 'sha256',
  retentionDays: 30,
  retainArchives: 7,
  maxCompressedBytes: 50 * 1024 * 1024,
  requireChecksumVerification: true,
  requireRestoreValidation: true
});

module.exports = {
  BACKUP_POLICY
};
