'use strict';

const fs = require('fs');
const path = require('path');

const LOG_POLICY = Object.freeze({
  directory: path.resolve(__dirname),
  maxFileSizeBytes: 10 * 1024 * 1024, // 10 MB
  maxArchivedFiles: 14
});

function listLogFiles() {
  return fs
    .readdirSync(LOG_POLICY.directory)
    .filter((f) => f.endsWith('.log'))
    .map((file) => {
      const fullPath = path.join(LOG_POLICY.directory, file);
      const stat = fs.statSync(fullPath);
      return { file, sizeBytes: stat.size, modifiedAt: stat.mtime.toISOString() };
    });
}

module.exports = {
  LOG_POLICY,
  listLogFiles
};
