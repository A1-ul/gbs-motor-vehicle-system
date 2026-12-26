'use strict';

require('dotenv').config();

const { runLiveHttpMatrixProbe, formatHttpMatrixTable } = require('../backend/src/monitoring/http-matrix.service');
const { closePool } = require('../backend/src/config/database');
const { closeDemoPool } = require('../backend/src/config/demo-database');
const { closeRedis } = require('../backend/src/config/redis');

async function main() {
  try {
    const report = await runLiveHttpMatrixProbe({ useCache: false });
    console.log(formatHttpMatrixTable(report));
    await closeDemoPool().catch(() => {});
    await closePool().catch(() => {});
    await closeRedis().catch(() => {});
    process.exit(report.allPassed ? 0 : 1);
  } catch (err) {
    console.error('[HTTP MATRIX VERIFIER ERROR]', err);
    await closeDemoPool().catch(() => {});
    await closePool().catch(() => {});
    await closeRedis().catch(() => {});
    process.exit(1);
  }
}

if (require.main === module) {
  main();
}

module.exports = { main };
