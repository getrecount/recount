// Everything after loading is pure.

import { and, asc, between, eq, isNull, sql } from 'drizzle-orm';
import {
  liveDayQueries,
  projectExceptionLog,
  projectTraceSummaries,
  type Db
} from 'db';

import type { ExceptionRow, PeriodData, RollupRow } from './metrics';
import type { DateRange } from './periods';

type Reasons = ExceptionRow['reasons'];

// For a portal, only alerts from spans it sees. null when it sees neither the
// trace nor any of its alerts.
function asSeenBy(
  portal: string | null,
  row: { status: string; reasons: unknown; portalReasons: unknown }
): Pick<ExceptionRow, 'status' | 'reasons'> | null {
  if (portal === null) {
    return {
      status: row.status as ExceptionRow['status'],
      reasons: json<Reasons>(row.reasons)
    };
  }
  const reasons = json<Record<string, Reasons>>(row.portalReasons)[portal];
  if (!reasons?.length) {
    return null;
  }
  return {
    status: reasons.some((r) => r.status === 'error') ? 'error' : 'warn',
    reasons
  };
}

// portal null for the project; else the portal's own rollup rows.
export async function loadPeriodData(
  db: Db,
  projectId: string,
  range: DateRange,
  portal: string | null = null
): Promise<PeriodData> {
  const t = projectTraceSummaries;
  const e = projectExceptionLog;
  const [rollups, exceptions] = await Promise.all([
    db
      .select({
        date: t.date,
        environment: t.environment,
        name: t.name,
        totalTraces: t.totalTraces,
        errorTraces: t.errorTraces,
        warnTraces: t.warnTraces,
        durationSumMs: t.durationSumMs,
        durations: t.durations,
        errorReasons: t.errorReasons
      })
      .from(t)
      .where(
        and(
          eq(t.project, projectId),
          portal === null ? isNull(t.portal) : eq(t.portal, portal),
          between(t.date, range.start, range.end)
        )
      )
      .orderBy(asc(t.date), asc(t.name)),
    db
      .select({
        trace: e.trace,
        date: e.date,
        dateCreated: e.dateCreated,
        name: e.name,
        environment: e.environment,
        status: e.status,
        reasons: e.reasons,
        portalReasons: e.portalReasons
      })
      .from(e)
      .where(
        and(
          eq(e.project, projectId),
          between(e.date, range.start, range.end),
          portal === null ? undefined : sql`${e.portalReasons} ? ${portal}`
        )
      )
      .orderBy(asc(e.dateCreated), asc(e.trace))
  ]);

  return {
    rollups: rollups.map((row): RollupRow => ({
      ...row,
      errorReasons: row.errorReasons as Record<string, number>
    })),
    exceptions: exceptions.flatMap((row): ExceptionRow[] => {
      const seen = asSeenBy(portal, row);
      return seen
        ? [
            {
              trace: row.trace,
              date: row.date,
              dateCreated: row.dateCreated.toISOString(),
              name: row.name,
              environment: row.environment,
              ...seen
            }
          ]
        : [];
    })
  };
}

// Per report. Counted before reading any.
export const MAX_LIVE_TRACES = 2_000_000;

export class TooMuchLiveData extends Error {
  constructor(readonly traces: number) {
    super(`${traces} traces in days not yet summarised`);
  }
}

// Read-only with a statement timeout, so a report can't hold or write the
// database, and sees one consistent view.
export async function readForReport<T>(
  db: Db,
  read: (tx: Db) => Promise<T>
): Promise<T> {
  return db.transaction(
    async (tx) => {
      await tx.execute(sql`SET LOCAL statement_timeout = '20s'`);
      return read(tx as unknown as Db);
    },
    { isolationLevel: 'repeatable read', accessMode: 'read only' }
  );
}

export type LiveDay = { date: string; dayStart: Date; dayEnd: Date };

// Drivers differ in how raw execute() returns jsonb and timestamps.
function json<T>(value: unknown): T {
  return (typeof value === 'string' ? JSON.parse(value) : value) as T;
}

// Uses the same queries as the roll-up, so figures match what the rollups
// will hold. Throws TooMuchLiveData before reading anything.
export async function loadLiveDays(
  db: Db,
  projectId: string,
  days: LiveDay[],
  portal: string | null = null,
  maxTraces = MAX_LIVE_TRACES
): Promise<PeriodData> {
  const queries = days.map((day) => ({
    day,
    ...liveDayQueries({ project: projectId, ...day }, portal)
  }));
  let traces = 0;
  for (const q of queries) {
    const { rows } = await db.execute<{ n: number }>(q.traces);
    traces += Number(rows[0].n);
  }
  if (traces > maxTraces) {
    throw new TooMuchLiveData(traces);
  }

  const data: PeriodData = { rollups: [], exceptions: [] };
  for (const { day, summaries, exceptions } of queries) {
    const s = await db.execute<Record<string, unknown>>(summaries);
    for (const row of s.rows) {
      data.rollups.push({
        date: day.date,
        environment: row.environment as string | null,
        name: row.name as string,
        totalTraces: Number(row.totalTraces),
        errorTraces: Number(row.errorTraces),
        warnTraces: Number(row.warnTraces),
        durationSumMs: Number(row.durationSumMs),
        durations: (row.durations as (number | string)[]).map(Number),
        errorReasons: json<Record<string, number>>(row.errorReasons)
      });
    }
    const e = await db.execute<Record<string, unknown>>(exceptions);
    for (const row of e.rows) {
      const seen = asSeenBy(
        portal,
        row as { status: string; reasons: unknown; portalReasons: unknown }
      );
      if (!seen) {
        continue;
      }
      data.exceptions.push({
        trace: row.trace as string,
        date: day.date,
        dateCreated: new Date(row.dateCreated as string | Date).toISOString(),
        name: row.name as string,
        environment: row.environment as string | null,
        ...seen
      });
    }
  }
  return data;
}

const byDayAndName = (x: RollupRow, y: RollupRow) =>
  x.date !== y.date ? (x.date < y.date ? -1 : 1) : x.name < y.name ? -1 : 1;
const byTime = (x: ExceptionRow, y: ExceptionRow) =>
  x.dateCreated !== y.dateCreated
    ? x.dateCreated < y.dateCreated
      ? -1
      : 1
    : x.trace < y.trace
      ? -1
      : 1;

// In loadPeriodData's row order.
export function mergePeriodData(a: PeriodData, b: PeriodData): PeriodData {
  if (b.rollups.length === 0 && b.exceptions.length === 0) {
    return a;
  }
  return {
    rollups: [...a.rollups, ...b.rollups].sort(byDayAndName),
    exceptions: [...a.exceptions, ...b.exceptions].sort(byTime)
  };
}
