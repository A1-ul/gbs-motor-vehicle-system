'use strict';

const { buildDataAuditReport } = require('../backend/src/monitoring/data-audit.service');
const { closePool } = require('../backend/src/config/database');

async function main() {
  try {
    const report = await buildDataAuditReport();
    console.log(JSON.stringify(report, null, 2));
    await closePool();
    process.exit(0);
  } catch (err) {
    console.error('Production data audit failed:', err.message);
    await closePool();
    process.exit(1);
  }
}

if (require.main === module) {
  main();
}

module.exports = { main };
