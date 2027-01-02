import {
  and,
  count,
  desc,
  eq,
  getTableColumns,
  gt,
  inArray,
  isNull,
  or,
  sql
} from 'drizzle-orm';
import { issueRuns, issues, traces, users } from 'db';

import db from './database';
import { buildPaginationMeta } from '@/utils/buildSuccessResponse';

const PAGE_SIZE = 20;
const RUNS_SHOWN = 20;

export type IssueStatus = (typeof issues.$inferSelect)['status'];

const {
  project: _project,
  fingerprint: _fingerprint,
  actionBy: _actionBy,
  ...shown
} = getTableColumns(issues);

const fields = {
  ...shown,
  // Null once their account is gone.
  actionBy: {
    firstName: users.firstName,
    lastName: users.lastName,
    email: users.email
  }
};

export async function listIssues(
  projectId: string,
  { status, page }: { status: IssueStatus; page: number }
) {
  const where = and(eq(issues.project, projectId), eq(issues.status, status));
  const [rows, [{ total }]] = await Promise.all([
    db
      .select(fields)
      .from(issues)
      .leftJoin(users, eq(users.id, issues.actionBy))
      .where(where)
      .orderBy(desc(issues.lastSeen), desc(issues.id))
      .limit(PAGE_SIZE)
      .offset((page - 1) * PAGE_SIZE),
    db.select({ total: count() }).from(issues).where(where)
  ]);
  return { data: rows, meta: buildPaginationMeta(total, page, PAGE_SIZE) };
}

// With its latest runs whose traces are still kept.
export async function getIssue(projectId: string, issueId: string) {
  const [issue] = await db
    .select(fields)
    .from(issues)
    .leftJoin(users, eq(users.id, issues.actionBy))
    .where(and(eq(issues.project, projectId), eq(issues.id, issueId)));
  if (!issue) {
    return null;
  }
  const runs = await db
    .select({
      id: issueRuns.id,
      trace: issueRuns.trace,
      dateCreated: issueRuns.dateCreated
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
  return { ...issue, runs };
}

// Never touches the traces or anything reported from them: the error still
// happened. Returns the ids changed; any not in the project are ignored.
export async function setIssueStatus(
  projectId: string,
  issueIds: string[],
  change: { status: IssueStatus; note: string | null; userId: string }
): Promise<string[]> {
  const changed = await db.transaction(async (tx) => {
    const mine = and(
      eq(issues.project, projectId),
      inArray(issues.id, issueIds)
    );
    // The order ingest locks them in, so neither deadlocks the other.
    await tx
      .select({ id: issues.id })
      .from(issues)
      .where(mine)
      .orderBy(issues.fingerprint)
      .for('update');
    return tx
      .update(issues)
      .set({
        status: change.status,
        note: change.note,
        actionBy: change.userId,
        dateActioned: new Date(),
        dateReopened: null
      })
      .where(mine)
      .returning({ id: issues.id });
  });
  return changed.map((i) => i.id);
}
