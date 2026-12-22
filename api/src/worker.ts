import { JOBS_CHANNEL, runJobs, schedulerKind } from 'platform/jobs';
import { NotificationListener } from 'platform/postgres';
import { QUEUE_CHANNEL } from 'platform/queue';

import { scheduledJobs } from './jobs';
import db, { pool } from './services/database';
import { createIngestHandlers } from './services/ingestConsumer';
import { getIngestQueue } from './services/ingestQueue';
import logger from './services/logger';
import { reportWorkerLambdas } from './services/reportWorker';
import { s3 } from './services/s3';

// Background work for deployments without Lambdas; run as many as you like.
// Consumes the ingest queue and, with SCHEDULER=worker, runs scheduled jobs.
// Stops on SIGTERM/SIGINT once in-flight work is done.

async function consumeIngestQueue(signal: AbortSignal) {
  const listener = new NotificationListener(pool, QUEUE_CHANNEL, logger);
  listener.start();
  try {
    logger.info('Consuming the ingest queue');
    const ingestQueue = await getIngestQueue();
    await ingestQueue.consume(createIngestHandlers(db), {
      signal,
      wakeup: listener
    });
  } finally {
    await listener.stop();
  }
}

async function runScheduledJobs(signal: AbortSignal) {
  if (schedulerKind(reportWorkerLambdas) !== 'worker') {
    logger.info('Scheduled jobs run as Lambdas (SCHEDULER=lambda), not here');
    return;
  }
  const bucket = process.env.ASSETS_BUCKET;
  if (!bucket) {
    throw new Error('ASSETS_BUCKET not set');
  }
  const jobs = scheduledJobs({
    s3,
    bucket,
    appUrl: process.env.DASHBOARD_URL ?? 'http://localhost:5173'
  });
  const listener = new NotificationListener(pool, JOBS_CHANNEL, logger);
  listener.start();
  try {
    logger.info(`Running jobs: ${jobs.map((job) => job.name).join(', ')}`);
    await runJobs(jobs, { pool, wakeup: listener, signal, log: logger });
  } finally {
    await listener.stop();
  }
}

const controller = new AbortController();
for (const event of ['SIGTERM', 'SIGINT'] as const) {
  process.once(event, () => {
    logger.info(`${event}: stopping once the work under way is done`);
    controller.abort();
  });
}

// Either stopping stops the other, so the worker never runs half-working.
const results = await Promise.allSettled(
  [consumeIngestQueue, runScheduledJobs].map((part) =>
    part(controller.signal).catch((err: unknown) => {
      logger.error(`Worker stopped: ${part.name} failed`, { err });
      controller.abort();
      throw err;
    })
  )
);
await pool.end();
process.exit(results.some((r) => r.status === 'rejected') ? 1 : 0);
