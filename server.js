'use strict';

const { startServer } = require('./backend/src/startup');
const { migrateUp, seedReferenceCatalogs } = require('./scripts/run-migrations');
const { ensurePermanentDeveloperAccount } = require('./scripts/init-developer');
const { stampDatabaseEnvironment } = require('./backend/src/config/environment');
const { isSeparateDemoDatabaseConfigured, runWithDemoDatabase } = require('./backend/src/config/demo-database');

async function bootstrapDatabaseOnBoot() {
  const shouldMigrate = process.env.RUN_MIGRATIONS_ON_BOOT !== 'false';
  if (shouldMigrate) {
    await migrateUp({ silent: false });
  }

  try {
    await stampDatabaseEnvironment();
  } catch (err) {
    if (err.code !== '42P01') {
      throw err;
    }
  }

  if (shouldMigrate) {
    await seedReferenceCatalogs({ silent: true });

    if (process.env.DEVELOPER_INITIAL_PASSWORD && process.env.DEVELOPER_INITIAL_PASSWORD.length >= 10) {
      await ensurePermanentDeveloperAccount({ silent: true });
    }
  }

  // Bootstrap separate Demo PostgreSQL database (gbs_demo / gbs_uimdes_demo) when configured
  if (isSeparateDemoDatabaseConfigured()) {
    await runWithDemoDatabase(async () => {
      if (shouldMigrate) {
        await migrateUp({ silent: true });
      }
      try {
        await stampDatabaseEnvironment(undefined, { forceEnvironment: 'DEMO' });
      } catch (err) {
        if (err.code !== '42P01') {
          throw err;
        }
      }
      if (shouldMigrate) {
        await seedReferenceCatalogs({ silent: true });
      }
    });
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
