// The reports table is the worker's queue, so that only one report generates at
// a time per lane.
//
// Exports have their own lane, so large exports never hold up scheduled
// summaries and vice versa. A claim pushes nextAttemptAt out by a lease, so a
// worker that dies mid-render leaves the report due again once it lapses.

import { and, asc, eq, gte, isNull, lt, lte, or, sql } from 'drizzle-orm';

import { reports, type Db } from 'db';
import { withAdvisoryLock, type PoolLike } from 'platform/postgres';
import { queueDeliveries, queueExportDeliveries } from './deliveries';
import { ReportNotReady, generateReport, type GenerateDeps } from './generate';
import { queueScheduledReports } from './schedule';

export type Lane = 'summaries' | 'exports';

const LANE_KIND = { summaries: 'summary', exports: 'export' } as const;

export const MAX_ATTEMPTS = 3;

// Longer than any generation, so a report is never claimed twice.
export const LEASE_MS = 10 * 60_000;

// For transient failures: reports are only queued once their days are rolled up.
const RETRY_DELAYS_MS = [5 * 60_000, 15 * 60_000];

// So the report under way can finish.
export const STOP_WITH_MS_LEFT = 4 * 60_000;

const GAVE_UP = 'Report generation failed after repeated attempts';

const WORKER_LOCKS: Record<Lane, string> = {
  summaries: 'report-worker',
  exports: 'report-worker-exports'
};

// Returns 'busy' without running fn if another worker holds the lane.
export function withWorkerLock<T>(
  pool: PoolLike,
  fn: () => Promise<T>,
  lane: Lane = 'summaries'
): Promise<T | 'busy'> {
  return withAdvisoryLock(pool, WORKER_LOCKS[lane], fn);
}

// SKIP LOCKED keeps overlapping workers from claiming the same report.
export async function claimNextReport(
  db: Db,
  now: Date = new Date(),
  lane: Lane = 'summaries'
): Promise<{ id: string; attempts: number } | null> {
  const due = and(
    eq(reports.status, 'pending'),
    eq(reports.kind, LANE_KIND[lane]),
    or(isNull(reports.nextAttemptAt), lte(reports.nextAttemptAt, now))
  );

  // Every attempt used and the last never reported back: it crashed.
  await db
    .update(reports)
    .set({
      status: 'failed',
      errorMessage: sql`coalesce(${reports.errorMessage}, ${GAVE_UP})`
    })
    .where(and(due, gte(reports.attempts, MAX_ATTEMPTS)));

  const next = db
    .select({ id: reports.id })
    .from(reports)
    .where(and(due, lt(reports.attempts, MAX_ATTEMPTS)))
    .orderBy(asc(reports.dateCreated))
    .limit(1)
    .for('update', { skipLocked: true });

  const [claimed] = await db
    .update(reports)
    .set({
      attempts: sql`${reports.attempts} + 1`,
      nextAttemptAt: new Date(now.getTime() + LEASE_MS)
    })
    .where(sql`${reports.id} = (${next})`)
    .returning({ id: reports.id, attempts: reports.attempts });
  return claimed ?? null;
}

// generateReport has already recorded the error.
export async function recordFailedAttempt(
  db: Db,
  claimed: { id: string; attempts: number },
  now: Date = new Date()
) {
  const pending = and(
    eq(reports.id, claimed.id),
    eq(reports.status, 'pending')
  );
  if (claimed.attempts >= MAX_ATTEMPTS) {
    await db
      .update(reports)
      .set({
        status: 'failed',
        errorMessage: sql`coalesce(${reports.errorMessage}, ${GAVE_UP})`
      })
      .where(pending);
    return;
  }
  const delay = RETRY_DELAYS_MS[claimed.attempts - 1];
  await db
    .update(reports)
    .set({ nextAttemptAt: new Date(now.getTime() + delay) })
    .where(pending);
}

// A failing report is left to its retries and never stops the others.
export async function runDueReports(
  deps: GenerateDeps,
  timeLeftMs: () => number,
  lane: Lane = 'summaries'
): Promise<{ complete: number; failed: number; retrying: number }> {
  const now = deps.now ?? (() => new Date());
  const counts = { complete: 0, failed: 0, retrying: 0 };
  while (timeLeftMs() >= STOP_WITH_MS_LEFT) {
    const claimed = await claimNextReport(deps.db, now(), lane);
    if (!claimed) {
      break;
    }
    try {
      const result = await generateReport(deps, claimed.id);
      if (result === 'complete') {
        counts.complete++;
      }
      if (result === 'failed') {
        counts.failed++;
      }
    } catch (err) {
      // Expected while days are rolled up; a line, not a stack trace.
      if (err instanceof ReportNotReady) {
        console.log(`Report ${claimed.id} not ready: ${err.message}`);
      } else {
        console.error(
          `Report ${claimed.id} attempt ${claimed.attempts} failed`,
          err
        );
      }
      await recordFailedAttempt(deps.db, claimed, now());
      if (claimed.attempts >= MAX_ATTEMPTS) {
        counts.failed++;
      } else {
        counts.retrying++;
      }
    }
  }
  return counts;
}

// Each step is safe to repeat, so a run cut short is finished by the next.
export async function runWorker(
  deps: GenerateDeps,
  timeLeftMs: () => number,
  lane: Lane = 'summaries'
): Promise<{
  scheduled: number;
  complete: number;
  failed: number;
  retrying: number;
  emails: number;
}> {
  const now = deps.now ?? (() => new Date());
  // One step failing doesn't stop the others.
  const step = async (name: string, fn: () => Promise<number>) => {
    try {
      return await fn();
    } catch (err) {
      console.error(`Report worker couldn't ${name}`, err);
      return 0;
    }
  };
  if (lane === 'exports') {
    const counts = await runDueReports(deps, timeLeftMs, 'exports');
    const emails = await step('queue export emails', () =>
      queueExportDeliveries(deps, now())
    );
    return { scheduled: 0, ...counts, emails };
  }
  const scheduled = await step('queue scheduled reports', () =>
    queueScheduledReports(deps.db, now())
  );
  const counts = await runDueReports(deps, timeLeftMs, 'summaries');
  const emails = await step('queue report emails', () =>
    queueDeliveries(deps, now())
  );
  return { scheduled, ...counts, emails };
}
