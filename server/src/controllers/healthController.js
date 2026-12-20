const prisma = require('../config/prisma');
const Redis = require('ioredis');
const { Queue } = require('bullmq');

const getHealthStatus = async (req, res) => {
  let healthStatus = 'ok';
  let redisClient = null;
  let testQueue = null;

  try {
    if (process.env.DATABASE_URL) {
      try {
        await prisma.$queryRaw`SELECT 1`;
      } catch (_) {
        healthStatus = 'degraded';
      }
    }

    if (process.env.REDIS_URL) {
      try {
        redisClient = new Redis(process.env.REDIS_URL, {
          maxRetriesPerRequest: 1,
          connectTimeout: 1500,
        });
        await redisClient.ping();
        testQueue = new Queue('health-check', { connection: redisClient });
        await testQueue.getJobCounts();
      } catch (_) {
        healthStatus = 'degraded';
      } finally {
        if (testQueue) {
          await testQueue.close().catch(() => {});
        }
        if (redisClient) {
          redisClient.disconnect();
        }
      }
    }

    return res.status(healthStatus === 'ok' ? 200 : 503).json({
      status: healthStatus,
      timestamp: new Date().toISOString(),
    });
  } catch (error) {
    console.error('[Health Check Error]', error.message);
    return res.status(503).json({
      status: 'degraded',
      timestamp: new Date().toISOString(),
    });
  }
};

module.exports = { getHealthStatus };
