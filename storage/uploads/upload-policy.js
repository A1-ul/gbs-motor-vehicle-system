'use strict';

const path = require('path');

const UPLOAD_POLICY = Object.freeze({
  directory: path.resolve(__dirname),
  maxFileSizeBytes: 25 * 1024 * 1024, // 25 MB
  allowedMimeTypes: [
    'image/jpeg',
    'image/png',
    'image/webp',
    'application/pdf',
    'text/csv',
    'application/json',
    'application/vnd.ms-excel',
    'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    'application/sql',
    'text/plain'
  ],
  allowedExtensions: ['.jpg', '.jpeg', '.png', '.webp', '.pdf', '.csv', '.json', '.xls', '.xlsx', '.sql']
});

function isAllowedUpload(filename, mimeType) {
  const ext = path.extname(filename || '').toLowerCase();
  return UPLOAD_POLICY.allowedExtensions.includes(ext) && UPLOAD_POLICY.allowedMimeTypes.includes(mimeType);
}

module.exports = {
  UPLOAD_POLICY,
  isAllowedUpload
};
