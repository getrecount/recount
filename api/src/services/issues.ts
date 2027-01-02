import {
  and,
  asc,
  count,
  desc,
  eq,
  getTableColumns,
  gt,
  inArray,
  isNotNull,
  isNull,
  or,
  sql
} from 'drizzle-orm';
import {
  issueEvents,
  issueFingerprint,
  issueRuns,
  issues,
  spanOccurrences,
  spans,
  traces,
  users
} from 'db';

import db from './database';
import { buildPaginationMeta } from '@/utils/buildSuccessResponse';

const PAGE_SIZE = 20;
const RUNS_SHOWN = 20;
const EVENTS_SHOWN = 100;
export const DAYS_SHOWN = 30;
// A run can raise the same alert on very many spans, each with many checks.
const ALERTS_SHOWN = 3;
const CHECKS_SHOWN = 10;

export type IssueStatus = (typeof issues.$inferSelect)['status'];

const {
  project: _project,
  fingerprint: _fingerprint,
  ...fields
} = getTableColumns(issues);

export async function listIssues(
  projectId: string,
  { status, page }: { status: IssueStatus; page: number }
) {
  const where = and(eq(issues.project, projectId), eq(issues.status, status));
  const [rows, [{ total }]] = await Promise.all([
    db
      .select(fields)
      .from(issues)
      .where(where)
      .orderBy(desc(issues.lastSeen), desc(issues.id))
      .limit(PAGE_SIZE)
      .offset((page - 1) * PAGE_SIZE),
    db.select({ total: count() }).from(issues).where(where)
  ]);
  return { data: rows, meta: buildPaginationMeta(total, page, PAGE_SIZE) };
}

export async function getIssue(
  projectId: string,
  issueId: string,
  // `userId` is whoever's looking, to mark their own comments.
  { timezone, userId }: { timezone: string; userId: string }
) {
  const [found] = await db
    .select({ ...fields, fingerprint: issues.fingerprint })
    .from(issues)
    .where(and(eq(issues.project, projectId), eq(issues.id, issueId)));
  if (!found) {
    return null;
  }
  const { fingerprint, ...issue } = found;
  const runs = await db
    .select({
      id: issueRuns.id,
      trace: issueRuns.trace,
      dateCreated: issueRuns.dateCreated,
      durationMs: traces.durationMs,
      metadata: traces.metadata
    })
    .from(issueRuns)
    .leftJoin(traces, eq(traces.id, issueRuns.trace))
    .where(
      and(
        eq(issueRuns.issue, issueId),
        // Expired traces can't be opened, though purge may not have run yet.
        or(isNull(issueRuns.trace), gt(traces.dateExpires, sql`now()`))
      )
    )
    .orderBy(desc(issueRuns.dateCreated), desc(issueRuns.id))
    .limit(RUNS_SHOWN);
  const [raised, days, events] = await Promise.all([
    alertsByTrace(
      { ...issue, fingerprint },
      runs.flatMap((r) => r.trace ?? [])
    ),
    dailyRuns(issueId, timezone),
    latestEvents(issueId, userId)
  ]);
  return {
    ...issue,
    dailyRuns: days,
    events,
    runs: runs.map((run) => {
      const alerts = raised.get(run.trace ?? '') ?? [];
      return {
        ...run,
        alerts: alerts.slice(0, ALERTS_SHOWN),
        alertCount: alerts.length
      };
    })
  };
}

type RaisedAlert = {
  spanId: string;
  spanName: string;
  label: string;
  // The first few, of `checkCount`.
  checks: { target?: string; value?: number }[];
  checkCount: number;
};

// Where each trace raised this issue's alert, and with what values.
async function alertsByTrace(
  issue: Pick<
    typeof issues.$inferSelect,
    'kind' | 'environment' | 'name' | 'fingerprint'
  >,
  traceIds: string[]
): Promise<Map<string, RaisedAlert[]>> {
  const rows = await db
    .select({
      id: spans.id,
      trace: spans.trace,
      name: spans.name,
      alerts: spans.alerts
    })
    .from(spans)
    .where(and(inArray(spans.trace, traceIds), isNotNull(spans.alerts)))
    .orderBy(asc(spans.order));
  const byTrace = new Map<string, RaisedAlert[]>();
  for (const { id, trace, name, alerts } of rows) {
    for (const alert of alerts as Partial<Pick<RaisedAlert, 'checks'>>[]) {
      const [occurrence] = spanOccurrences([{ name, alerts: [alert] }]);
      if (
        !occurrence ||
        issueFingerprint(issue, occurrence) !== issue.fingerprint
      ) {
        continue;
      }
      const checks = alert.checks ?? [];
      const list = byTrace.get(trace) ?? [];
      list.push({
        spanId: id,
        spanName: name,
        label: occurrence.label,
        checks: checks.slice(0, CHECKS_SHOWN),
        checkCount: checks.length
      });
      byTrace.set(trace, list);
    }
  }
  return byTrace;
}

// Runs a day in the project's timezone, oldest first. Runs go with their
// traces, so this can add up to less than runCount.
async function dailyRuns(
  issueId: string,
  timezone: string
): Promise<{ date: string; count: number }[]> {
  const today = sql`(now() AT TIME ZONE ${timezone})::date`;
  const { rows } = await db.execute<{ date: string; count: number }>(sql`
    SELECT to_char(day, 'YYYY-MM-DD') AS date, count(${issueRuns.id})::int AS count
    FROM generate_series((${today} - ${DAYS_SHOWN - 1}::int)::timestamp, ${today}::timestamp, '1 day') AS day
    LEFT JOIN ${issueRuns}
      ON ${issueRuns.issue} = ${issueId}
      AND ${issueRuns.dateCreated} >= day AT TIME ZONE ${timezone}
      AND ${issueRuns.dateCreated} < (day + interval '1 day') AT TIME ZONE ${timezone}
    GROUP BY day
    ORDER BY day
  `);
  return rows;
}

// Newest first. `mine` is whether `userId` can delete it, if a comment.
async function latestEvents(issueId: string, userId: string) {
  const rows = await db
    .select({
      id: issueEvents.id,
      type: issueEvents.type,
      body: issueEvents.body,
      dateCreated: issueEvents.dateCreated,
      authorId: issueEvents.author,
      author: {
        firstName: users.firstName,
        lastName: users.lastName,
        email: users.email
      }
    })
    .from(issueEvents)
    .leftJoin(users, eq(users.id, issueEvents.author))
    .where(eq(issueEvents.issue, issueId))
    .orderBy(desc(issueEvents.dateCreated), desc(issueEvents.id))
    .limit(EVENTS_SHOWN);
  return rows.map(({ authorId, ...event }) => ({
    ...event,
    mine: authorId === userId
  }));
}

// Never touches the traces or anything reported from them: the error still
// happened. Returns the issues found, including any already at that status,
// which are left as they were.
export async function setIssueStatus(
  projectId: string,
  issueIds: string[],
  { status, userId }: { status: IssueStatus; userId: string }
): Promise<string[]> {
  return db.transaction(async (tx) => {
    // The order ingest locks them in, so neither deadlocks the other.
    const found = await tx
      .select({ id: issues.id, status: issues.status })
      .from(issues)
      .where(and(eq(issues.project, projectId), inArray(issues.id, issueIds)))
      .orderBy(issues.fingerprint)
      .for('update');
    const changing = found.filter((i) => i.status !== status);
    if (changing.length > 0) {
      const now = new Date();
      await tx
        .update(issues)
        .set({ status, dateActioned: now, dateReopened: null })
        .where(
          inArray(
            issues.id,
            changing.map((i) => i.id)
          )
        );
      await tx.insert(issueEvents).values(
        changing.map((i) => ({
          issue: i.id,
          type:
            status !== 'open'
              ? status
              : i.status === 'muted'
                ? ('unmuted' as const)
                : ('reopened' as const),
          author: userId,
          dateCreated: now
        }))
      );
    }
    return found.map((i) => i.id);
  });
}

// False if there's no such issue.
export async function addComment(
  projectId: string,
  issueId: string,
  { body, userId }: { body: string; userId: string }
): Promise<boolean> {
  return db.transaction(async (tx) => {
    // Locked so it can't be deleted before the comment is stored.
    const [issue] = await tx
      .select({ id: issues.id })
      .from(issues)
      .where(and(eq(issues.project, projectId), eq(issues.id, issueId)))
      .for('key share');
    if (!issue) {
      return false;
    }
    await tx.insert(issueEvents).values({
      issue: issue.id,
      type: 'commented',
      author: userId,
      body,
      // The same clock as status changes, so they sort in the right order.
      dateCreated: new Date()
    });
    return true;
  });
}

// People can only delete their own. False if there's no such comment.
export async function deleteComment(
  projectId: string,
  issueId: string,
  commentId: number,
  userId: string
): Promise<boolean> {
  const deleted = await db
    .delete(issueEvents)
    .where(
      and(
        eq(issueEvents.id, commentId),
        eq(issueEvents.type, 'commented'),
        eq(issueEvents.author, userId),
        inArray(
          issueEvents.issue,
          db
            .select({ id: issues.id })
            .from(issues)
            .where(and(eq(issues.project, projectId), eq(issues.id, issueId)))
        )
      )
    )
    .returning({ id: issueEvents.id });
  return deleted.length > 0;
}
