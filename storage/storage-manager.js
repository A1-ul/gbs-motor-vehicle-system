'use strict';

const fs = require('fs');
const path = require('path');

const ROOT_STORAGE = path.resolve(__dirname);

const DIRECTORIES = {
  uploads: path.join(ROOT_STORAGE, 'uploads'),
  backups: path.join(ROOT_STORAGE, 'backups'),
  reports: path.join(ROOT_STORAGE, 'reports'),
  logs: path.join(ROOT_STORAGE, 'logs')
};

function verifyStorageSubsystems() {
  const results = {};
  let allWritable = true;

  for (const [name, dirPath] of Object.entries(DIRECTORIES)) {
    try {
      if (!fs.existsSync(dirPath)) {
        fs.mkdirSync(dirPath, { recursive: true });
      }
      fs.accessSync(dirPath, fs.constants.R_OK | fs.constants.W_OK);
      results[name] = { path: dirPath, status: 'WRITABLE' };
    } catch (err) {
      allWritable = false;
      results[name] = { path: dirPath, status: 'ERROR', error: err.message };
    }
  }

  return {
    status: allWritable ? 'READY' : 'DEGRADED',
    allWritable,
    directories: results
  };
}

module.exports = {
  DIRECTORIES,
  verifyStorageSubsystems
};
