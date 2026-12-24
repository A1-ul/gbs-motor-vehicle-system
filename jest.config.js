'use strict';

module.exports = {
  testEnvironment: 'node',
  roots: ['<rootDir>/backend/src/tests'],
  testMatch: ['**/*.test.js'],
  verbose: true,
  testTimeout: 45000,
  clearMocks: true,
  restoreMocks: true
};
