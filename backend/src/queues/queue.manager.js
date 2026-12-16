'use strict';

const { query } = require('../config/database');
const { verifyRedisConnection } = require('../config/redis');

async function enqueueJob(queueName, jobType, payload = {}) {
  const res = await query(
    `INSERT INTO durable_job_queue (queue_name, job_type, payload, status)
     VALUES ($1, $2, $3, 'QUEUED')
     RETURNING *`,
    [queueName, jobType, JSON.stringify(payload)]
  );
  return res.rows[0];
}

async function claimNextJob(queueName) {
  const res = await query(
    `UPDATE durable_job_queue
     SET status = 'PROCESSING', attempts = attempts + 1, started_at = NOW()
     WHERE id = (
       SELECT id FROM durable_job_queue
       WHERE queue_name = $1 AND status = 'QUEUED' AND run_after <= NOW()
       ORDER BY created_at ASC
       FOR UPDATE SKIP LOCKED
       LIMIT 1
     )
     RETURNING *`,
    [queueName]
  );
  return res.rows[0] || null;
}

async function completeJob(jobId) {
  await query(
    `UPDATE durable_job_queue SET status = 'COMPLETED', completed_at = NOW() WHERE id = $1`,
    [jobId]
  );
}

async function failJob(jobId, errorMessage) {
  await query(
    `UPDATE durable_job_queue
     SET status = CASE WHEN attempts >= max_attempts THEN 'FAILED' ELSE 'QUEUED' END,
         last_error = $2,
         run_after = NOW() + INTERVAL '30 seconds'
     WHERE id = $1`,
    [jobId, String(errorMessage)]
  );
}

async function getQueueHealthSummary() {
  const [redis, counts] = await Promise.all([
    verifyRedisConnection(),
    query(
      `SELECT queue_name, status, COUNT(*)::int AS count
       FROM durable_job_queue
       GROUP BY queue_name, status
       ORDER BY queue_name, status`
    )
  ]);

  return {
    engine: redis.queueBackend || 'POSTGRESQL_DURABLE_QUEUE_FALLBACK',
    bullmqRedisReady: Boolean(redis.bullmqReady),
    redisStatus: redis.status,
    queues: counts.rows
  };
}

module.exports = {
  enqueueJob,
  claimNextJob,
  completeJob,
  failJob,
  getQueueHealthSummary
};
