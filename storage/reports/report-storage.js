'use strict';

const path = require('path');

const REPORT_STORAGE_POLICY = Object.freeze({
  directory: path.resolve(__dirname),
  supportedFormats: ['pdf', 'json'],
  immutableReports: true
});

module.exports = {
  REPORT_STORAGE_POLICY
};
