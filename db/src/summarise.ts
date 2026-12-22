import { Pool } from 'pg';
import { drizzle } from 'drizzle-orm/node-postgres';
import type { NodePgDatabase } from 'drizzle-orm/node-postgres';
import type { S3Client } from '@aws-sdk/client-s3';
import { createS3Client } from 'platform/s3';

import {
  fillSummaryColumns,
  findDaysToFill,
  findDueDays,
  rollupProjectDay
} from './rollups';
import { archiveDay, findDaysToArchive } from './archive';
import { runRecordRebuilds } from './records';

// Stop starting new days with this much time left; the next hourly run picks up
// the rest.
const STOP_WITH_MS_LEFT = 90_000;

// Rebuilds re-read span bodies on the database the API shares, so they get a
// few minutes a run rather than the whole invocation.
const REBUILD_BUDGET_MS = 6 * 60_000;
const REBUILD_REST_RATIO = 1;

// Stops at whichever comes first: the budget spent, or the invocation running
// short.
export function budgeted(
  timeLeftMs: () => number,
  budgetMs: number,
  stopWithMsLeft: number,
  now: () => number = Date.now
): () => number {
  const ends = now() + budgetMs;
  return () => Math.min(timeLeftMs(), ends - now() + stopWithMsLeft);
}

// A day not final this long after it ends is stuck: its reports wait on it.
const STALE_AFTER_MS = 24 * 60 * 60 * 1000;

// Embedded metric format: on AWS, CloudWatch turns the log line into a metric,
// with no need to reach its API. Elsewhere it's a line in the log.
function logMetrics(metrics: { StaleDays: number; ArchiveFailures: number }) {
  console.log(
    JSON.stringify({
      _aws: {
        Timestamp: Date.now(),
        CloudWatchMetrics: [
          {
            Namespace: 'Recount/Summarise',
            Dimensions: [[]],
            Metrics: [
              { Name: 'StaleDays', Unit: 'Count' },
              { Name: 'ArchiveFailures', Unit: 'Count' }
            ]
          }
        ]
      },
      ...metrics
    })
  );
}

export type ArchiveDeps = {
  s3: Pick<S3Client, 'send'>;
  bucket: string;
};

// Rolls up due days, then archives, re-extracts changed record sets, and fills
// summary columns on old days. Idempotent: a slow or failed run leaves days for
// the next.
export async function runSummarise(
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  db: NodePgDatabase<any>,
  timeLeftMs: () => number,
  archive: ArchiveDeps | null = null
) {
  const started = Date.now();
  const due = await findDueDays(db);
  let rolled = 0;
  let failed = 0;
  // Portal-only rebuilds don't count: those days are already final.
  let stale = 0;

  const isStale = (day: (typeof due)[number]) =>
    !day.portalsOnly && started - day.dayEnd.getTime() > STALE_AFTER_MS;
  for (const [i, day] of due.entries()) {
    if (timeLeftMs() < STOP_WITH_MS_LEFT) {
      stale += due.slice(i).filter(isStale).length;
      break;
    }
    try {
      await rollupProjectDay(db, day);
      rolled++;
    } catch (err) {
      failed++;
      if (isStale(day)) {
        stale++;
      }
      console.error(`Roll-up failed for ${day.project} ${day.date}`, err);
    }
  }

  const left = due.length - rolled - failed;
  console.log(
    `Rolled up ${rolled} of ${due.length} due project-days` +
      (failed ? `, ${failed} failed` : '') +
      (left ? `, ${left} left for the next run` : '')
  );

  // Without a bucket (local development) nothing is archived, and purge waits
  // out MAX_ROLLUP_WAIT instead.
  let archiveFailures = 0;
  if (archive) {
    let archivedTraces = 0;
    let archivedDays = 0;
    for (const day of await findDaysToArchive(db)) {
      if (timeLeftMs() < STOP_WITH_MS_LEFT) {
        break;
      }
      try {
        archivedTraces += await archiveDay(db, archive.s3, archive.bucket, {
          project: day.project,
          date: day.date,
          dayStart: new Date(day.dayStart),
          dayEnd: new Date(day.dayEnd)
        });
        archivedDays++;
      } catch (err) {
        archiveFailures++;
        console.error(`Archive failed for ${day.project} ${day.date}`, err);
      }
    }
    if (archivedDays > 0) {
      console.log(
        `Archived ${archivedTraces} traces from ${archivedDays} days`
      );
    }
  }

  try {
    const rebuilt = await runRecordRebuilds(
      db,
      budgeted(timeLeftMs, REBUILD_BUDGET_MS, STOP_WITH_MS_LEFT),
      STOP_WITH_MS_LEFT,
      { restRatio: REBUILD_REST_RATIO }
    );
    if (rebuilt > 0) {
      console.log(`Re-extracted records for ${rebuilt} project-days`);
    }
  } catch (err) {
    console.error('Record rebuild failed', err);
  }

  // Done here, not in a migration, because it reads every span of each day and
  // would hold up a deploy. Last, so it never delays the work above.
  let filled = 0;
  try {
    for (const day of await findDaysToFill(db)) {
      if (timeLeftMs() < STOP_WITH_MS_LEFT) {
        break;
      }
      try {
        if (await fillSummaryColumns(db, day)) {
          filled++;
        }
      } catch (err) {
        console.error(`Fill failed for ${day.project} ${day.date}`, err);
      }
    }
  } catch (err) {
    console.error('Finding days to fill failed', err);
  }
  if (filled > 0) {
    console.log(`Filled summary columns for ${filled} project-days`);
  }

  logMetrics({ StaleDays: stale, ArchiveFailures: archiveFailures });
}

// Hourly; the 15-minute timeout keeps runs from overlapping.
export const handler = async (
  _event: unknown,
  context: { getRemainingTimeInMillis(): number }
) => {
  const pool = new Pool({
    connectionString: process.env.DATABASE_URL!,
    ssl: { rejectUnauthorized: false }
  });
  try {
    const bucket = process.env.ASSETS_BUCKET;
    await runSummarise(
      drizzle(pool),
      () => context.getRemainingTimeInMillis(),
      bucket ? { s3: createS3Client(), bucket } : null
    );
  } finally {
    await pool.end();
  }
};
