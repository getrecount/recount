// Purging an environment: deletes every trace it received up to the cutoff,
// and everything made from them. Issued report files are never edited.
//
// Done in batches over as many runs as it takes; each step is idempotent:
//
// 1. The traces (spans cascade) and sandbox traces.
// 2. The environment's rollups, with all the project's days locked. This is
//    a barrier: any roll-up that read the deleted traces has finished, and
//    later ones can't see them.
// 3. Records, archived copies and exception-log rows, in bulk, and issues.
// 4. A check for traces received by the cutoff but written since step 1
//    (an ingest backlog); if any, the next run goes round again.
//
// Rollups are per environment, so removing its rows leaves exactly the
// others', and later re-rolls stay full rather than additive.

import { and, eq, lte, sql, type SQL } from 'drizzle-orm';
import type { NodePgQueryResultHKT } from 'drizzle-orm/node-postgres';
import type { PgDatabase } from 'drizzle-orm/pg-core';

import {
  projectExceptionLog,
  projectSummaryDays,
  projectTraceSummaries,
  projects,
  sandboxTraces,
  traceArchive,
  traces
} from './schema';
import { col } from './rollups';
import { purgeEnvironmentIssues } from './issues';
import { deleteEnvironmentRecords } from './records';

// Accepts both a plain connection and a transaction.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Db = PgDatabase<NodePgQueryResultHKT, any>;

export type EnvironmentPurgeTarget = {
  project: string;
  environment: string;
  cutoff: Date;
};

export type EnvironmentPurgeProgress = {
  // Live and sandbox traces, and records, deleted by this run.
  traces: number;
  records: number;
  done: boolean;
};

export type EnvironmentPurgeBatches = {
  // Spans cascade with each trace, which can be hundreds.
  traces: number;
  rows: number;
};

const BATCHES: EnvironmentPurgeBatches = { traces: 500, rows: 10_000 };

// Carries what was deleted before the failure: that's gone for good, so it
// still counts.
export class EnvironmentPurgeError extends Error {
  constructor(
    readonly progress: EnvironmentPurgeProgress,
    options: { cause: unknown }
  ) {
    const cause = options.cause;
    super(cause instanceof Error ? cause.message : String(cause), options);
    this.name = 'EnvironmentPurgeError';
  }
}

// A run that stops short is resumed by the next.
export async function runEnvironmentPurge(
  db: Db,
  target: EnvironmentPurgeTarget,
  until: Date,
  batches: EnvironmentPurgeBatches = BATCHES
): Promise<EnvironmentPurgeProgress> {
  const progress: EnvironmentPurgeProgress = {
    traces: 0,
    records: 0,
    done: false
  };
  try {
    progress.done = await purge(db, target, until, batches, progress);
  } catch (err) {
    throw new EnvironmentPurgeError({ ...progress }, { cause: err });
  }
  return progress;
}

// Returns whether all steps are done.
async function purge(
  db: Db,
  target: EnvironmentPurgeTarget,
  until: Date,
  batches: EnvironmentPurgeBatches,
  progress: EnvironmentPurgeProgress
): Promise<boolean> {
  if (!(await deleteTraces(db, target, until, batches.traces, progress))) {
    return false;
  }
  progress.traces += await deleteSandboxTraces(db, target);

  await deleteRollups(db, target);

  const records = await deleteEnvironmentRecords(
    db,
    target,
    until,
    batches.rows,
    (deleted) => {
      progress.records += deleted;
    }
  );
  if (!records.done) {
    return false;
  }
  if (!(await eraseArchivedTraces(db, target, until, batches.rows))) {
    return false;
  }
  if (!(await deleteExceptionLog(db, target, until, batches.rows))) {
    return false;
  }
  await purgeEnvironmentIssues(db, target);
  return !(await hasTracesLeft(db, target));
}

type TraceBatch = {
  at: string | null;
  id: string | null;
  n: number;
  batched: number;
};

// Oldest first, each batch resuming after the last rather than rescanning
// deleted rows.
async function deleteTraces(
  db: Db,
  target: EnvironmentPurgeTarget,
  until: Date,
  batch: number,
  progress: EnvironmentPurgeProgress
): Promise<boolean> {
  let after: { at: string; id: string } | null = null;
  while (new Date() < until) {
    // The first condition alone lets the (project, date_created) index start
    // the scan there; the second breaks ties.
    const resume: SQL = after
      ? sql`AND ${traces.dateCreated} >= ${after.at}::timestamptz
          AND (${traces.dateCreated}, ${traces.id}) > (${after.at}::timestamptz, ${after.id}::uuid)`
      : sql``;
    const { rows } = await db.execute<TraceBatch>(sql`
      WITH batch AS (
        SELECT ${traces.id} AS id, ${traces.dateCreated} AS created
        FROM ${traces}
        WHERE ${traces.project} = ${target.project}
          AND ${traces.environment} = ${target.environment}
          AND ${traces.dateCreated} <= ${target.cutoff.toISOString()}::timestamptz
          ${resume}
        ORDER BY ${traces.dateCreated}, ${traces.id}
        LIMIT ${batch}
      ),
      deleted AS (
        DELETE FROM ${traces}
        WHERE ${traces.id} IN (SELECT id FROM batch)
        RETURNING ${traces.id}
      )
      SELECT
        (SELECT created::text FROM batch ORDER BY created DESC, id DESC LIMIT 1) AS at,
        (SELECT id::text FROM batch ORDER BY created DESC, id DESC LIMIT 1) AS id,
        (SELECT count(*)::int FROM deleted) AS n,
        (SELECT count(*)::int FROM batch) AS batched
    `);
    const [row] = rows;
    progress.traces += Number(row.n);
    if (Number(row.batched) < batch) {
      return true;
    }
    after = { at: row.at!, id: row.id! };
  }
  return false;
}

// Sandbox traces are capped per project, so one statement.
async function deleteSandboxTraces(
  db: Db,
  target: EnvironmentPurgeTarget
): Promise<number> {
  const deleted = await db
    .delete(sandboxTraces)
    .where(
      and(
        eq(sandboxTraces.project, target.project),
        eq(sandboxTraces.environment, target.environment),
        lte(sandboxTraces.dateCreated, target.cutoff)
      )
    )
    .returning({ id: sandboxTraces.id });
  return deleted.length;
}

// Erased copies are unreadable at once and cut from their S3 bundles by the
// next purge run. Skips copies of traces received after the cutoff; one whose
// trace is gone was purged or expired, so is erased either way.
async function eraseArchivedTraces(
  db: Db,
  target: EnvironmentPurgeTarget,
  until: Date,
  batch: number
): Promise<boolean> {
  const a = traceArchive;
  while (new Date() < until) {
    const erased = await db.execute<{ trace: string }>(sql`
      UPDATE ${a} SET ${col(a.dateErased)} = now()
      WHERE ${a.trace} IN (
        SELECT ${a.trace} FROM ${a}
        WHERE ${a.project} = ${target.project}
          AND ${a.environment} = ${target.environment}
          AND ${a.dateErased} IS NULL
          AND NOT EXISTS (
            SELECT 1 FROM ${traces}
            WHERE ${traces.id} = ${a.trace}
              AND ${traces.dateCreated} > ${target.cutoff.toISOString()}::timestamptz
          )
        LIMIT ${batch}
      )
      RETURNING ${a.trace}
    `);
    if (erased.rows.length < batch) {
      return true;
    }
  }
  return false;
}

async function deleteExceptionLog(
  db: Db,
  target: EnvironmentPurgeTarget,
  until: Date,
  batch: number
): Promise<boolean> {
  const e = projectExceptionLog;
  while (new Date() < until) {
    const deleted = await db.execute<{ trace: string }>(sql`
      DELETE FROM ${e}
      WHERE ${e.trace} IN (
        SELECT ${e.trace} FROM ${e}
        WHERE ${e.project} = ${target.project}
          AND ${e.environment} = ${target.environment}
          AND ${e.dateCreated} <= ${target.cutoff.toISOString()}::timestamptz
        LIMIT ${batch}
      )
      RETURNING ${e.trace}
    `);
    if (deleted.rows.length < batch) {
      return true;
    }
  }
  return false;
}

// Step 2: deletes the environment's rollup rows on each day starting by the
// cutoff (in the day's own timezone). Days that still hold later traces of the
// environment are flagged as written late so summarise re-rolls them. Holds
// every one of the project's days in date order, as forgetTraceInRollups does,
// and takes no trace locks: waiting on a trace while holding days could
// deadlock with a trace deletion.
async function deleteRollups(
  db: Db,
  target: EnvironmentPurgeTarget
): Promise<void> {
  const cutoff = sql`${target.cutoff.toISOString()}::timestamptz`;
  const s = projectTraceSummaries;
  const d = projectSummaryDays;
  const dayTimezone = sql`coalesce(
    (SELECT ${d.timezone} FROM ${d} WHERE ${d.project} = ${s.project} AND ${d.date} = ${s.date}),
    (SELECT ${projects.timezone} FROM ${projects} WHERE ${projects.id} = ${s.project})
  )`;
  await db.transaction(async (tx) => {
    await tx.execute(sql`
      SELECT 1 FROM ${d}
      WHERE ${d.project} = ${target.project}
      ORDER BY ${d.date}
      FOR UPDATE
    `);
    await tx.execute(sql`
      WITH deleted AS (
        DELETE FROM ${s}
        WHERE ${s.project} = ${target.project}
          AND ${s.environment} = ${target.environment}
          AND (${s.date}::timestamp AT TIME ZONE ${dayTimezone}) <= ${cutoff}
        RETURNING ${s.date} AS date
      )
      UPDATE ${d} SET ${col(d.lateWriteAt)} = clock_timestamp()
      WHERE ${d.project} = ${target.project}
        AND ${d.date} IN (SELECT date FROM deleted)
        AND ${d.dateRolled} IS NOT NULL
        AND ${d.timezone} IS NOT NULL
        AND EXISTS (
          SELECT 1 FROM ${traces}
          WHERE ${traces.project} = ${target.project}
            AND ${traces.environment} = ${target.environment}
            AND ${traces.dateCreated} >= ${d.date}::timestamp AT TIME ZONE ${d.timezone}
            AND ${traces.dateCreated} < (${d.date} + 1)::timestamp AT TIME ZONE ${d.timezone}
        )
    `);
  });
}

async function hasTracesLeft(
  db: Db,
  target: EnvironmentPurgeTarget
): Promise<boolean> {
  const { rows } = await db.execute<{ id: string }>(sql`
    SELECT ${traces.id} FROM ${traces}
    WHERE ${traces.project} = ${target.project}
      AND ${traces.environment} = ${target.environment}
      AND ${traces.dateCreated} <= ${target.cutoff.toISOString()}::timestamptz
    LIMIT 1
  `);
  return rows.length > 0;
}

// For the confirmation prompt. Counted up to `cap`; `capped` says when it
// stopped.
export async function countEnvironmentTraces(
  db: Db,
  project: string,
  environment: string,
  cap = 100_000
): Promise<{ traces: number; capped: boolean }> {
  const { rows } = await db.execute<{ n: number }>(sql`
    SELECT count(*)::int AS n FROM (
      SELECT 1 FROM ${traces}
      WHERE ${traces.project} = ${project}
        AND ${traces.environment} = ${environment}
      UNION ALL
      SELECT 1 FROM ${sandboxTraces}
      WHERE ${sandboxTraces.project} = ${project}
        AND ${sandboxTraces.environment} = ${environment}
      LIMIT ${cap + 1}
    ) found
  `);
  const n = Number(rows[0].n);
  return { traces: Math.min(n, cap), capped: n > cap };
}

// Rollups outlive traces and are written by the same roll-up as records and
// archives, so they cover those too.
export async function purgeableEnvironments(
  db: Db,
  project: string
): Promise<string[]> {
  const { rows } = await db.execute<{ environment: string }>(sql`
    SELECT DISTINCT environment FROM (
      SELECT ${traces.environment} AS environment FROM ${traces}
      WHERE ${traces.project} = ${project}
      UNION
      SELECT ${sandboxTraces.environment} FROM ${sandboxTraces}
      WHERE ${sandboxTraces.project} = ${project}
      UNION
      SELECT ${projectTraceSummaries.environment} FROM ${projectTraceSummaries}
      WHERE ${projectTraceSummaries.project} = ${project}
        AND ${projectTraceSummaries.portal} IS NULL
    ) found
    WHERE environment IS NOT NULL AND environment <> ''
    ORDER BY environment
  `);
  return rows.map((r) => r.environment);
}
