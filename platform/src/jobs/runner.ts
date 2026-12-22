import type { Logger } from '../log';
import { withAdvisoryLock } from '../postgres/lock';
import type { PoolLike } from '../postgres/types';
import type { Wakeup } from '../wait';
import { nextRunAt, type Schedule } from './schedule';

export type JobContext = {
  // Jobs stop starting new work as this runs low, as near a Lambda timeout.
  // Zero once the worker is stopping.
  remainingMs(): number;
  signal: AbortSignal;
};

export type Job = {
  // Also the key a JobTrigger nudges it by.
  name: string;
  schedule: Schedule;
  // The Lambda's timeout. Not enforced; jobs keep to it through remainingMs.
  budgetMs: number;
  // One run at a time across all workers, via a lock. Off for jobs that lock
  // themselves.
  exclusive?: boolean;
  run(context: JobContext): Promise<void>;
};

export type RunJobsOptions = {
  pool: PoolLike;
  wakeup: Wakeup;
  signal: AbortSignal;
  log?: Logger;
};

// Runs each job on its schedule and whenever nudged, until signal aborts, then
// waits for runs under way. The single-process stand-in for EventBridge and
// Lambda.
export async function runJobs(
  jobs: Job[],
  options: RunJobsOptions
): Promise<void> {
  await Promise.all(jobs.map((job) => runJob(job, options)));
}

async function runJob(
  job: Job,
  { pool, wakeup, signal, log = console }: RunJobsOptions
): Promise<void> {
  let next = nextRunAt(job.schedule, new Date());
  for (;;) {
    const waited = await wakeup.wait(
      job.name,
      Math.max(0, next.getTime() - Date.now()),
      signal
    );
    if (waited === 'aborted') {
      return;
    }

    const started = new Date();
    const run = () =>
      job.run({
        remainingMs: () =>
          signal.aborted ? 0 : started.getTime() + job.budgetMs - Date.now(),
        signal
      });
    try {
      const result =
        job.exclusive === false
          ? await run()
          : await withAdvisoryLock(pool, `job:${job.name}`, run);
      if (result === 'busy') {
        log.info(`Job ${job.name} is running in another worker; skipped`);
      }
    } catch (err) {
      log.error(`Job ${job.name} failed`, { err });
    }
    next = nextRunAt(job.schedule, started);
  }
}
