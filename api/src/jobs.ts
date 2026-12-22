import type { S3Client } from '@aws-sdk/client-s3';
import { runPurge } from 'db/purge';
import { runSummarise } from 'db/summarise';
import type { Job } from 'platform/jobs';
import { runWorker, s3Store, withWorkerLock, type Lane } from 'reports';

import db, { pool } from './services/database';
import logger from './services/logger';
import { REPORT_JOBS } from './services/reportWorker';

type JobDeps = {
  s3: S3Client;
  bucket: string;
  appUrl: string;
};

// The scheduled jobs, for SCHEDULER=worker. budgetMs is how long a run has
// before it should stop and leave the rest to the next.
export function scheduledJobs({ s3, bucket, appUrl }: JobDeps): Job[] {
  const reportJob = (lane: Lane): Job => ({
    name: REPORT_JOBS[lane],
    schedule: { every: 60_000 },
    budgetMs: 15 * 60_000,
    // withWorkerLock keeps each lane to one worker, Lambda or not.
    exclusive: false,
    async run({ remainingMs }) {
      const counts = await withWorkerLock(
        pool,
        () =>
          runWorker(
            { db, s3, store: s3Store(s3, bucket), bucket, appUrl },
            remainingMs,
            lane
          ),
        lane
      );
      if (counts !== 'busy' && Object.values(counts).some((n) => n > 0)) {
        logger.info(`Reports (${lane})`, counts);
      }
    }
  });

  return [
    {
      name: 'purge',
      schedule: { dailyAt: { hour: 7, minute: 30 } },
      budgetMs: 5 * 60_000,
      run: () => runPurge(db)
    },
    {
      name: 'summarise',
      schedule: { hourlyAt: { minute: 5 } },
      budgetMs: 15 * 60_000,
      run: ({ remainingMs }) => runSummarise(db, remainingMs, { s3, bucket })
    },
    reportJob('summaries'),
    reportJob('exports')
  ];
}
