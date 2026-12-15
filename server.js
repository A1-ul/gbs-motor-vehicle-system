'use strict';

const { startServer } = require('./backend/src/startup');

async function main() {
  try {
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

module.exports = { main };
