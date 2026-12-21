'use strict';

const Redis = require('ioredis');
const { config } = require('./env');

let redisClient = null;

function getRedisClient() {
  if (!config.redis.url) {
    return null;
  }
  if (!redisClient) {
    redisClient = new Redis(config.redis.url, {
      maxRetriesPerRequest: null,
      enableReadyCheck: true,
      lazyConnect: true,
      connectTimeout: 4000,
      retryStrategy(times) {
        if (times > 3) {
          return null;
        }
        return Math.min(times * 200, 1000);
      }
    });
    redisClient.on('error', () => {
      // Handled gracefully by explicit health/startup checks
    });
  }
  return redisClient;
}

async function verifyRedisConnection() {
  if (!config.redis.url) {
    return {
      status: 'UNCONFIGURED',
      bullmqReady: false,
      queueBackend: 'POSTGRESQL_DURABLE_QUEUE',
      note: 'REDIS_URL not provided; PostgreSQL durable job queue active.'
    };
  }

  const startedAt = Date.now();
  const client = getRedisClient();
  try {
    if (client.status === 'wait' || client.status === 'end') {
      await client.connect();
    }
    const pong = await client.ping();
    let redisVersion = 'unknown';
    let redisMajor = 0;
    try {
      const info = await client.info('server');
      const match = info.match(/redis_version:([^\r\n]+)/);
      if (match) {
        redisVersion = match[1].trim();
        redisMajor = Number.parseInt(redisVersion.split('.')[0], 10) || 0;
      }
    } catch (_) {
      // Non-fatal if INFO is restricted on managed Redis
    }

    const bullmqReady = pong === 'PONG' && redisMajor >= 5;
    const queueBackend = bullmqReady
      ? 'BULLMQ_REDIS'
      : 'POSTGRESQL_DURABLE_QUEUE_FALLBACK';

    return {
      status: pong === 'PONG' ? 'CONNECTED' : 'DEGRADED',
      version: redisVersion,
      latencyMs: Date.now() - startedAt,
      bullmqReady,
      queueBackend,
      ...(pong === 'PONG' && !bullmqReady
        ? { note: `Redis ${redisVersion} connected for caching/realtime; BullMQ v5 requires Redis >= 5.0, so durable PostgreSQL job queue fallback will activate automatically.` }
        : {})
    };
  } catch (err) {
    return {
      status: 'DISCONNECTED',
      bullmqReady: false,
      error: err.message,
      latencyMs: Date.now() - startedAt
    };
  }
}

async function closeRedis() {
  if (redisClient) {
    try {
      await redisClient.quit();
    } catch (_) {
      redisClient.disconnect();
    }
    redisClient = null;
  }
}

module.exports = {
  getRedisClient,
  verifyRedisConnection,
  closeRedis
};
