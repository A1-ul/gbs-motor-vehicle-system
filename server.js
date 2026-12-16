'use strict';

const { startServer } = require('./backend/src/startup');
const { migrateUp, seedReferenceCatalogs } = require('./scripts/run-migrations');
const { ensurePermanentDeveloperAccount } = require('./scripts/init-developer');

async function bootstrapDatabaseOnBoot() {
  if (process.env.RUN_MIGRATIONS_ON_BOOT === 'false') {
    return;
  }
  await migrateUp({ silent: false });
  await seedReferenceCatalogs({ silent: true });

  if (process.env.DEVELOPER_INITIAL_PASSWORD && process.env.DEVELOPER_INITIAL_PASSWORD.length >= 10) {
    await ensurePermanentDeveloperAccount({ silent: true });
  }
}

async function main() {
  try {
    await bootstrapDatabaseOnBoot();
    const instance = await startServer();

    const handleSignal = async (signal) => {
      console.log(`\nReceived ${signal}. Closing GBS UIMDES server cleanly...`);
      await instance.shutdown();
      process.exit(0);
    };

    process.on('SIGINT', () => handleSignal('SIGINT'));
    process.on('SIGTERM', () => handleSignal('SIGTERM'));
  } catch (err) {
    console.error('Fatal boot error:', err.message);
    process.exit(1);
  }
}

if (require.main === module) {
  main();
}

module.exports = { main, bootstrapDatabaseOnBoot };
