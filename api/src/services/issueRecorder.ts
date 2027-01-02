// Turns alerts into issues as traces are stored. Kept free of ./database, since
// the ingest Lambda passes its own connection.

import { and, asc, eq, inArray, sql } from 'drizzle-orm';
import {
  alertRules,
  chunks,
  issueEvents,
  issueFingerprint,
  issueRuns,
  issues,
  type Occurrence
} from 'db';

import type { DbInstance } from './ingest';

type Tx = Parameters<Parameters<DbInstance['transaction']>[0]>[0];
type IssueRow = typeof issues.$inferSelect;
type Reason = NonNullable<(typeof issueRuns.$inferSelect)['reason']>;

// An open issue this long without a run is news when it happens again.
const QUIET_MS = 7 * 24 * 60 * 60_000;

type Run = {
  projectId: string;
  kind: IssueRow['kind'];
  // Null for a rejected trace.
  traceId: string | null;
  environment: string | null;
  name: string;
  seenAt: Date;
};

function reasonFor(issue: IssueRow, seenAt: Date): Reason | null {
  if (issue.status === 'resolved') {
    // A run from before it was resolved, stored late, doesn't reopen it.
    return issue.dateActioned && seenAt <= issue.dateActioned
      ? null
      : 'reopened';
  }
  return seenAt.getTime() - issue.lastSeen.getTime() >= QUIET_MS
    ? 'returned'
    : null;
}

// Run in the transaction that stores the trace, which makes it happen once
// however often the message is delivered.
export async function recordIssues(
  tx: Tx,
  run: Run,
  occurrences: Occurrence[]
): Promise<void> {
  const { projectId, seenAt } = run;
  // Several spans can raise the same alert; the issue counts runs.
  const found = new Map<string, Occurrence>();
  for (const occurrence of occurrences) {
    const key = issueFingerprint(run, occurrence);
    if (!found.has(key)) {
      found.set(key, occurrence);
    }
  }
  if (found.size === 0) {
    return;
  }
  // Everything that locks issues does so in this order, to avoid deadlocks. So
  // every insert comes before the first lock, however many chunks there are.
  const fingerprints = [...found.keys()].sort();

  const created: Pick<IssueRow, 'id' | 'fingerprint'>[] = [];
  for (const chunk of chunks(fingerprints)) {
    created.push(
      ...(await tx
        .insert(issues)
        .values(
          chunk.map((key) => ({
            project: projectId,
            fingerprint: key,
            kind: run.kind,
            environment: run.environment,
            name: run.name,
            level: found.get(key)!.level,
            label: found.get(key)!.label,
            firstSeen: seenAt,
            lastSeen: seenAt
          }))
        )
        .onConflictDoNothing()
        .returning({ id: issues.id, fingerprint: issues.fingerprint }))
    );
  }
  const isNew = new Set(created.map((i) => i.fingerprint));
  const known = fingerprints.filter((key) => !isNew.has(key));
  const existing: IssueRow[] = [];
  for (const chunk of chunks(known)) {
    existing.push(
      ...(await tx
        .select()
        .from(issues)
        .where(
          and(eq(issues.project, projectId), inArray(issues.fingerprint, chunk))
        )
        .orderBy(asc(issues.fingerprint))
        .for('update'))
    );
  }

  const reasons = new Map<string, Reason | null>(
    existing.map((issue) => [issue.id, reasonFor(issue, seenAt)])
  );
  const ids = existing.map((i) => i.id);
  for (const chunk of chunks(ids)) {
    await tx
      .update(issues)
      .set({
        runCount: sql`${issues.runCount} + 1`,
        firstSeen: sql`least(${issues.firstSeen}, ${seenAt.toISOString()}::timestamptz)`,
        lastSeen: sql`greatest(${issues.lastSeen}, ${seenAt.toISOString()}::timestamptz)`
      })
      .where(inArray(issues.id, chunk));
  }
  const reopened = ids.filter((id) => reasons.get(id) === 'reopened');
  for (const chunk of chunks(reopened)) {
    await tx
      .update(issues)
      .set({ status: 'open', dateReopened: seenAt })
      .where(inArray(issues.id, chunk));
    await tx.insert(issueEvents).values(
      chunk.map((issue) => ({
        issue,
        type: 'recurred' as const,
        dateCreated: seenAt
      }))
    );
  }
  for (const issue of existing) {
    const { label } = found.get(issue.fingerprint)!;
    if (label !== issue.label && seenAt >= issue.lastSeen) {
      await tx.update(issues).set({ label }).where(eq(issues.id, issue.id));
    }
  }

  // Without rules there's no one to email, and a rule added later shouldn't
  // send what happened before it.
  const [rule] = await tx
    .select({ id: alertRules.id })
    .from(alertRules)
    .where(eq(alertRules.project, projectId))
    .limit(1);
  const base = {
    trace: run.traceId,
    dateCreated: seenAt
  };
  const runs = [
    ...created.map((issue) => ({
      ...base,
      issue: issue.id,
      reason: 'new' as const,
      pending: !!rule
    })),
    ...existing.map((issue) => ({
      ...base,
      issue: issue.id,
      reason: reasons.get(issue.id),
      pending: !!rule && issue.status !== 'muted'
    }))
  ];
  for (const chunk of chunks(runs)) {
    await tx.insert(issueRuns).values(chunk);
  }
}

// One issue per workflow, whatever was wrong with each trace: the ingest
// failures page has the details.
export function recordRejectedTrace(
  tx: Tx,
  projectId: string,
  traceName: string | null,
  seenAt: Date
): Promise<void> {
  return recordIssues(
    tx,
    {
      projectId,
      kind: 'ingest',
      traceId: null,
      environment: null,
      // As sent, so it may break the limits that got the trace rejected.
      name: traceName?.slice(0, 500) || 'Unnamed trace',
      seenAt
    },
    [{ level: 'error', key: 'rejected', label: 'Traces are being rejected' }]
  );
}
