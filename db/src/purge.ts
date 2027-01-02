import { Pool } from 'pg';
import { drizzle } from 'drizzle-orm/node-postgres';
import type { NodePgDatabase } from 'drizzle-orm/node-postgres';
import type { PgDatabase } from 'drizzle-orm/pg-core';
import { and, eq, inArray, isNotNull, isNull, lt, or, sql } from 'drizzle-orm';
import type { S3Client } from '@aws-sdk/client-s3';
import { createS3Client } from 'platform/s3';

import {
  alertEmails,
  ingestFailures,
  issueRuns,
  issues,
  projectExceptionLog,
  projectSummaryDays,
  projectTraceSummaries,
  projects,
  reportFiles,
  reports,
  sandboxTraces,
  traces
} from './schema';
import {
  col,
  columnList,
  traceDays,
  traceDaysArchived,
  traceDaysFinal
} from './rollups';
import {
  dropRecordPartitionsBefore,
  purgeDeletedRecordSets,
  purgeExpiredRecords
} from './records';
import { purgeExpiredArchive, rewriteErasedBundles } from './archive';
import { removeMarkedReports, runPendingDeletions } from './deletions';
import { deleteObjects } from './objects';

// Expired traces wait until their days are final (and archived, if the project
// keeps records) so reports never lose them, unless summarise has been stuck
// this long.
const MAX_ROLLUP_WAIT = '3 days';

// Longest reportable period (12 months) plus its comparison period, plus a
// month's slack.
const ROLLUP_RETENTION = '25 months';

// Sent alert emails, and runs of rejected traces (the rest go with their trace).
const ALERT_RETENTION = '30 days';

// date_expires is a zoneless UTC timestamp, so compare to UTC now rather than
// the session's TimeZone.
const nowUtc = sql`(now() AT TIME ZONE 'UTC')`;

// The Lambda stops at 5 minutes; a phase's last batch may run past this.
const RUN_BUDGET_MS = 4 * 60_000;

// Two files per report; S3 deletes at most 1,000 keys a request.
const REPORT_BATCH = 500;

// Expired reports lose their files but keep rows and hashes, so the verify page
// can still vouch for a file. A failed S3 delete keeps the paths for the next
// run. Returns how many lost their snapshot or PDF.
export async function purgeExpiredReports(
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  db: PgDatabase<any, any, any>,
  s3: Pick<S3Client, 'send'>,
  bucket: string,
  until?: Date
): Promise<number> {
  try {
    return await purgeExpiredSnapshots(db, s3, bucket, until);
  } finally {
    await purgeExpiredReportFiles(db, s3, bucket, until);
  }
}

async function purgeExpiredSnapshots(
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  db: PgDatabase<any, any, any>,
  s3: Pick<S3Client, 'send'>,
  bucket: string,
  until?: Date
): Promise<number> {
  let purged = 0;
  while (!until || new Date() < until) {
    const expired = await db
      .select({
        id: reports.id,
        snapshotPath: reports.snapshotPath,
        pdfPath: reports.pdfPath
      })
      .from(reports)
      .where(
        and(
          lt(reports.dateExpires, new Date()),
          or(isNotNull(reports.snapshotPath), isNotNull(reports.pdfPath))
        )
      )
      .limit(REPORT_BATCH);
    if (expired.length === 0) {
      return purged;
    }

    const keys = expired.flatMap((r) =>
      [r.snapshotPath, r.pdfPath].filter((key): key is string => !!key)
    );
    const failed = await deleteObjects(s3, bucket, keys);
    const done = expired
      .filter(
        (r) => ![r.snapshotPath, r.pdfPath].some((k) => k && failed.has(k))
      )
      .map((r) => r.id);
    if (done.length > 0) {
      await db
        .update(reports)
        .set({ snapshotPath: null, pdfPath: null })
        .where(inArray(reports.id, done));
    }
    purged += done.length;
    // A short batch was the last; one where nothing could be deleted would only
    // come back the same.
    if (expired.length < REPORT_BATCH || done.length === 0) {
      return purged;
    }
  }
  return purged;
}

export async function purgeExpiredReportFiles(
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  db: PgDatabase<any, any, any>,
  s3: Pick<S3Client, 'send'>,
  bucket: string,
  until?: Date
): Promise<number> {
  let purged = 0;
  while (!until || new Date() < until) {
    const files = await db
      .select({ id: reportFiles.id, path: reportFiles.path })
      .from(reportFiles)
      .innerJoin(reports, eq(reports.id, reportFiles.report))
      .where(
        and(isNotNull(reportFiles.path), lt(reports.dateExpires, new Date()))
      )
      .limit(1000);
    if (files.length === 0) {
      return purged;
    }
    const failed = await deleteObjects(
      s3,
      bucket,
      files.map((f) => f.path!)
    );
    const done = files.filter((f) => !failed.has(f.path!)).map((f) => f.id);
    if (done.length > 0) {
      await db
        .update(reportFiles)
        .set({ path: null })
        .where(inArray(reportFiles.id, done));
    }
    purged += done.length;
    if (files.length < 1000 || done.length === 0) {
      return purged;
    }
  }
  return purged;
}

export async function purgeOldIssues(
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  db: PgDatabase<any, any, any>
): Promise<number> {
  const alertCutoff = sql`now() - ${ALERT_RETENTION}::interval`;
  await db.delete(alertEmails).where(lt(alertEmails.dateCreated, alertCutoff));
  await db
    .delete(issueRuns)
    .where(
      and(isNull(issueRuns.trace), lt(issueRuns.dateCreated, alertCutoff))
    );
  const deleted = await db
    .delete(issues)
    .where(lt(issues.lastSeen, sql`now() - ${ROLLUP_RETENTION}::interval`))
    .returning({ id: issues.id });
  return deleted.length;
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
export async function runPurge(db: NodePgDatabase<any>) {
  const now = new Date();
  // Phases with a share of the budget stop sooner so they can't starve later
  // ones.
  const deadline = new Date(now.getTime() + RUN_BUDGET_MS);
  const within = (ms: number) =>
    new Date(Math.min(Date.now() + ms, deadline.getTime()));
  const [deletedTraces, deletedSandbox, deletedFailures] = await Promise.all([
    // Marked purged, so a later re-roll knows it can't rebuild their totals.
    db.execute<{ n: number }>(sql`
      WITH deleted AS (
        DELETE FROM ${traces}
        USING ${projects}
        WHERE ${projects.id} = ${traces.project}
          AND ${traces.dateExpires} < ${nowUtc}
          AND (
            ${traces.dateExpires} < ${nowUtc} - ${MAX_ROLLUP_WAIT}::interval
            OR (
              ${traceDaysFinal(sql`${traces.project}`, sql`${traces.dateCreated}`, sql`${projects.timezone}`)}
              AND ${traceDaysArchived(sql`${traces.project}`, sql`${traces.dateCreated}`, sql`${projects.timezone}`)}
            )
          )
        RETURNING
          ${traces.project} AS project,
          ${traces.dateCreated} AS created_at,
          ${projects.timezone} AS timezone
      ),
      marked AS (
        INSERT INTO ${projectSummaryDays} (${columnList(
          projectSummaryDays.project,
          projectSummaryDays.date,
          projectSummaryDays.purgedAt
        )})
        SELECT DISTINCT deleted.project, days.date, now()
        FROM deleted
        CROSS JOIN LATERAL (
          ${traceDays(sql`deleted.project`, sql`deleted.created_at`, sql`deleted.timezone`)}
        ) days
        ON CONFLICT (${columnList(projectSummaryDays.project, projectSummaryDays.date)})
          DO UPDATE SET ${col(projectSummaryDays.purgedAt)} = now()
      )
      SELECT count(*)::int AS n FROM deleted
    `),
    db
      .delete(sandboxTraces)
      .where(lt(sandboxTraces.dateExpires, now))
      .returning({ id: sandboxTraces.id }),
    db
      .delete(ingestFailures)
      .where(lt(ingestFailures.dateExpires, now))
      .returning({ id: ingestFailures.id })
  ]);

  const rollupCutoff = sql`(now() - ${ROLLUP_RETENTION}::interval)::date`;
  // Whole months past the longest retention are dropped as partitions first,
  // far cheaper than deleting rows.
  const { rows: cutoff } = await db.execute<{ date: string }>(sql`
    SELECT to_char((now() - ${ROLLUP_RETENTION}::interval)::date, 'YYYY-MM-DD') AS date
  `);
  const droppedPartitions = await dropRecordPartitionsBefore(
    db,
    cutoff[0].date
  );
  const deletedRecords = await purgeExpiredRecords(db, within(60_000));
  const deletedSets = await purgeDeletedRecordSets(db, within(60_000));
  const [deletedSummaries, deletedExceptions] = await Promise.all([
    db
      .delete(projectTraceSummaries)
      .where(lt(projectTraceSummaries.date, rollupCutoff)),
    db
      .delete(projectExceptionLog)
      .where(lt(projectExceptionLog.date, rollupCutoff)),
    db
      .delete(projectSummaryDays)
      .where(lt(projectSummaryDays.date, rollupCutoff))
  ]);

  const deletedIssues = await purgeOldIssues(db);

  // Separate so an S3 problem can't stop the database purge, or vice versa.
  // Errors are thrown once everything else has run, so the run still fails.
  const problems: string[] = [];
  let expiredReports = 0;
  let expiredArchive = 0;
  let rewrittenBundles = 0;
  let deletedPaths = 0;
  const bucket = process.env.ASSETS_BUCKET;
  if (bucket) {
    const s3 = createS3Client();
    // Erasures first: they're owed.
    try {
      rewrittenBundles = await rewriteErasedBundles(db, s3, bucket, deadline);
    } catch (err) {
      problems.push(`Couldn't rewrite archive bundles: ${err}`);
    }
    try {
      await removeMarkedReports(db);
      deletedPaths = await runPendingDeletions(db, s3, bucket, within(90_000));
    } catch (err) {
      problems.push(`Couldn't finish pending deletions: ${err}`);
    }
    try {
      expiredReports = await purgeExpiredReports(db, s3, bucket, deadline);
    } catch (err) {
      problems.push(`Couldn't purge expired reports: ${err}`);
    }
    try {
      expiredArchive = await purgeExpiredArchive(db, new Date(), deadline);
    } catch (err) {
      problems.push(`Couldn't purge the trace archive: ${err}`);
    }
  }
  if (new Date() >= deadline) {
    problems.push('Ran out of time; the rest waits for the next run');
  }

  console.log(
    `Purged ${deletedTraces.rows[0]?.n ?? 0} traces, ${deletedSandbox.length} sandbox traces, ` +
      `${deletedFailures.length} ingest failures, ${deletedSummaries.rowCount ?? 0} trace summaries, ` +
      `${deletedExceptions.rowCount ?? 0} exception-log rows, ${deletedIssues} issues, ${deletedRecords} records, ` +
      `${droppedPartitions.length} record partitions, ${deletedSets.records} records of ` +
      `${deletedSets.sets} deleted record sets, files of ${expiredReports} expired reports, ` +
      `${expiredArchive} archived traces, ${rewrittenBundles} archive bundles rewritten, ` +
      `${deletedPaths} pending deletions finished`
  );
  if (problems.length > 0) {
    throw new Error(problems.join('; '));
  }
}

export const handler = async () => {
  const pool = new Pool({
    connectionString: process.env.DATABASE_URL!,
    ssl: { rejectUnauthorized: false }
  });
  try {
    await runPurge(drizzle(pool));
  } finally {
    await pool.end();
  }
};
