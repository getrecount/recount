// Deleting stored files along with the rows that lead to them. Paths are saved
// to pending_deletions in the same transaction as the delete, so files are
// still removed if storage is down, or the request dies, once the rows are gone.

import {
  DeleteObjectsCommand,
  ListObjectsV2Command,
  type S3Client
} from '@aws-sdk/client-s3';
import { and, asc, eq, isNotNull, lt, sql, type SQL } from 'drizzle-orm';
import type { PgDatabase } from 'drizzle-orm/pg-core';

import { pendingDeletions, reports, reportScheduleSkips } from './schema';

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Db = PgDatabase<any, any, any>;
type S3 = Pick<S3Client, 'send'>;

// A report being generated, or a day being archived, when its project was
// deleted can still write files. Longer than either can run.
const SETTLED = sql`now() - interval '1 hour'`;

// A report's snapshot, PDF and anything a failed attempt left behind, or all of
// a project's.
export function reportPrefix(projectId: string, reportId?: string): string {
  return reportId
    ? `reports/${projectId}/${reportId}/`
    : `reports/${projectId}/`;
}

// Each path is a folder (ending in /) or a whole key. Call in the transaction
// that deletes what leads to them.
export async function queueFileDeletions(
  tx: Db,
  paths: string[]
): Promise<void> {
  if (paths.length > 0) {
    await tx
      .insert(pendingDeletions)
      .values(paths.map((path) => ({ path })))
      .onConflictDoNothing();
  }
}

// Deletes reports with their hashes, queues their files and returns the files'
// paths. A scheduled one leaves its period behind, or it would be sent again.
export async function removeReports(tx: Db, where: SQL): Promise<string[]> {
  const removed = await tx.delete(reports).where(where).returning({
    id: reports.id,
    project: reports.project,
    template: reports.template,
    portal: reports.portal,
    periodStart: reports.periodStart,
    scheduled: reports.scheduled
  });
  const skips = removed.flatMap(
    ({ scheduled, template, portal, periodStart }) =>
      scheduled && template ? [{ template, portal, periodStart }] : []
  );
  if (skips.length > 0) {
    await tx.insert(reportScheduleSkips).values(skips);
  }
  const paths = removed.map((r) => reportPrefix(r.project, r.id));
  await queueFileDeletions(tx, paths);
  return paths;
}

// Deletes everything under a path. Throws if anything couldn't be deleted.
// Returns false if it ran out of time.
export async function deletePath(
  s3: S3,
  bucket: string,
  path: string,
  until?: Date
): Promise<boolean> {
  let token: string | undefined;
  let failed: string | undefined;
  do {
    if (until && new Date() >= until) {
      return false;
    }
    const page = await s3.send(
      new ListObjectsV2Command({
        Bucket: bucket,
        Prefix: path,
        ContinuationToken: token
      })
    );
    const keys = (page.Contents ?? []).flatMap((o) => (o.Key ? [o.Key] : []));
    if (keys.length > 0) {
      const result = await s3.send(
        new DeleteObjectsCommand({
          Bucket: bucket,
          Delete: { Objects: keys.map((Key) => ({ Key })), Quiet: true }
        })
      );
      for (const error of result.Errors ?? []) {
        failed ??= `${error.Key}: ${error.Code} ${error.Message}`;
      }
    }
    token = page.IsTruncated ? page.NextContinuationToken : undefined;
  } while (token);
  if (failed) {
    throw new Error(`Couldn't delete ${failed}`);
  }
  return true;
}

// Every path is tried on every run, and forgotten after a pass that succeeds
// once it's settled. Returns how many are done with; throws, after trying the
// rest, if any failed.
export async function runPendingDeletions(
  db: Db,
  s3: S3,
  bucket: string,
  until?: Date
): Promise<number> {
  const pending = await db
    .select({ id: pendingDeletions.id })
    .from(pendingDeletions)
    .orderBy(asc(pendingDeletions.dateCreated));
  let done = 0;
  const problems: string[] = [];
  for (const { id } of pending) {
    if (until && new Date() >= until) {
      break;
    }
    try {
      await db.transaction(async (tx) => {
        // Locked, so a logo being uploaded again (uploadBrandingAsset) either
        // cancels this first or waits and replaces the file.
        const [row] = await tx
          .select({ path: pendingDeletions.path })
          .from(pendingDeletions)
          .where(eq(pendingDeletions.id, id))
          .for('update');
        if (!row || !(await deletePath(s3, bucket, row.path, until))) {
          return;
        }
        const forgotten = await tx
          .delete(pendingDeletions)
          .where(
            and(
              eq(pendingDeletions.id, id),
              lt(pendingDeletions.dateCreated, SETTLED)
            )
          )
          .returning({ id: pendingDeletions.id });
        done += forgotten.length;
      });
    } catch (err) {
      problems.push(String(err));
    }
  }
  if (problems.length > 0) {
    throw new Error(
      `${problems.length} path(s) not deleted, e.g. ${problems[0]}`
    );
  }
  return done;
}

// Reports used to be kept, marked deleted, so they could still be verified.
export async function removeMarkedReports(db: Db): Promise<void> {
  await db.transaction((tx) =>
    removeReports(tx, isNotNull(reports.dateDeleted))
  );
}
