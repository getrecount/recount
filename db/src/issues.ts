// What makes an alert an issue, and removing erased traces from issues and alert
// emails, whose labels can hold what a trace said.

import { createHash } from 'node:crypto';
import {
  and,
  asc,
  desc,
  eq,
  inArray,
  isNotNull,
  lte,
  ne,
  sql,
  type SQL
} from 'drizzle-orm';
import type { NodePgQueryResultHKT } from 'drizzle-orm/node-postgres';
import type { PgDatabase } from 'drizzle-orm/pg-core';

import { chunks } from './chunks';
import { alertEmails, issueRuns, issues, spans, traces } from './schema';
import type { EnvironmentPurgeTarget } from './environmentPurge';

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Db = PgDatabase<NodePgQueryResultHKT, any>;

type IssueRow = typeof issues.$inferSelect;

export type Occurrence = Pick<IssueRow, 'level' | 'label'> & {
  // Identifies the issue within its project, environment and workflow.
  key: string;
};

type SpanWithAlerts = { name: string; alerts: unknown };
type StoredAlert = { key?: string; label?: string; status?: string };

export function issueFingerprint(
  run: Pick<IssueRow, 'kind' | 'environment' | 'name'>,
  { level, key }: Pick<Occurrence, 'level' | 'key'>
): string {
  return createHash('sha256')
    .update(JSON.stringify([run.kind, run.environment, run.name, level, key]))
    .digest('hex');
}

export function spanOccurrences(spans: SpanWithAlerts[]): Occurrence[] {
  return spans.flatMap((span) =>
    ((span.alerts ?? []) as StoredAlert[]).flatMap((alert) => {
      if (alert.status !== 'warn' && alert.status !== 'error') {
        return [];
      }
      const label = alert.label || span.name;
      return [{ level: alert.status, label, key: alert.key || label }];
    })
  );
}

// Held while queueing a project's alert emails, and shared by traces being
// erased from them.
export const alertsLock = (projectId: string): SQL =>
  sql`hashtext(${`alerts:${projectId}`})`;

// Otherwise an email being queued now could quote a trace once it's gone.
const lockEmails = (tx: Db, projectId: string) =>
  tx.execute(
    sql`SELECT pg_advisory_xact_lock_shared(${alertsLock(projectId)})`
  );

// Call before deleting the trace, which cascades to its issue_runs, and before
// forgetTraceInRollups: ingest locks issues before days. An issue only this
// trace had goes with it, and its labels go from the rest and from emails.
export async function forgetTraceInIssues(
  tx: Db,
  projectId: string,
  traceId: string
): Promise<void> {
  await lockEmails(tx, projectId);
  // Before its issues, as purge does: if it's deleting the trace now, this waits
  // and finds nothing.
  const [trace] = await tx
    .select({ name: traces.name, environment: traces.environment })
    .from(traces)
    .where(and(eq(traces.id, traceId), eq(traces.project, projectId)))
    .for('update');
  if (!trace) {
    return;
  }
  // The order ingest locks them in, so neither deadlocks the other.
  const affected = await tx
    .select({
      id: issues.id,
      fingerprint: issues.fingerprint,
      label: issues.label,
      runCount: issues.runCount
    })
    .from(issues)
    .where(
      and(
        eq(issues.project, projectId),
        inArray(
          issues.id,
          tx
            .select({ id: issueRuns.issue })
            .from(issueRuns)
            .where(eq(issueRuns.trace, traceId))
        )
      )
    )
    .orderBy(asc(issues.fingerprint))
    .for('update');
  if (affected.length === 0) {
    return;
  }

  const gone = new Set(
    affected.filter((i) => i.runCount <= 1).map((i) => i.id)
  );
  for (const chunk of chunks([...gone])) {
    await tx.delete(issues).where(inArray(issues.id, chunk));
  }
  const left = affected.filter((i) => !gone.has(i.id));
  for (const chunk of chunks(left.map((i) => i.id))) {
    await tx
      .update(issues)
      .set({ runCount: sql`${issues.runCount} - 1` })
      .where(inArray(issues.id, chunk));
  }

  const labels = await relabel(tx, left, { ...trace, id: traceId });
  await eraseFromEmails(
    tx,
    projectId,
    sql`item->>'issueId' IN (
      SELECT jsonb_array_elements_text(${JSON.stringify([...gone, ...labels.keys()])}::jsonb)
    )`,
    ({ issueId, label }) => {
      if (gone.has(issueId)) {
        return null;
      }
      const change = labels.get(issueId);
      return change?.from.has(label) ? change.to : label;
    }
  );
}

type Relabelled = { from: Set<string>; to: string };

// Takes the trace's labels off issues that carry on without it. Returns, by
// issue, the labels it gave and what to say instead.
async function relabel(
  tx: Db,
  left: Pick<IssueRow, 'id' | 'fingerprint' | 'label'>[],
  trace: { id: string; name: string; environment: string | null }
): Promise<Map<string, Relabelled>> {
  const given = new Map<string, { key: string; labels: Set<string> }>();
  for (const occurrence of await occurrencesOf(tx, trace.id)) {
    const { key, label } = occurrence;
    // Without a key the label is what its runs share, so it isn't this trace's.
    if (key !== label) {
      const fingerprint = issueFingerprint(
        { kind: 'alert', ...trace },
        occurrence
      );
      const entry = given.get(fingerprint) ?? { key, labels: new Set() };
      entry.labels.add(label);
      given.set(fingerprint, entry);
    }
  }
  const changes = new Map<string, Relabelled>();
  for (const issue of left) {
    const entry = given.get(issue.fingerprint);
    if (!entry) {
      continue;
    }
    let to = issue.label;
    if (entry.labels.has(to)) {
      to = (await latestLabel(tx, issue, trace)) ?? entry.key;
      await tx.update(issues).set({ label: to }).where(eq(issues.id, issue.id));
    }
    changes.set(issue.id, { from: entry.labels, to });
  }
  return changes;
}

async function occurrencesOf(tx: Db, traceId: string): Promise<Occurrence[]> {
  return spanOccurrences(
    await tx
      .select({ name: spans.name, alerts: spans.alerts })
      .from(spans)
      .where(and(eq(spans.trace, traceId), isNotNull(spans.alerts)))
      .orderBy(asc(spans.order))
  );
}

// From the issue's most recent other run, if any still has its trace.
async function latestLabel(
  tx: Db,
  issue: Pick<IssueRow, 'id' | 'fingerprint'>,
  erased: { id: string; name: string; environment: string | null }
): Promise<string | undefined> {
  const [latest] = await tx
    .select({ trace: issueRuns.trace })
    .from(issueRuns)
    .where(
      and(
        eq(issueRuns.issue, issue.id),
        isNotNull(issueRuns.trace),
        ne(issueRuns.trace, erased.id)
      )
    )
    .orderBy(desc(issueRuns.dateCreated), desc(issueRuns.id))
    .limit(1);
  if (!latest) {
    return undefined;
  }
  // An issue's runs all have its workflow and environment.
  return (await occurrencesOf(tx, latest.trace!)).find(
    (o) =>
      issueFingerprint({ kind: 'alert', ...erased }, o) === issue.fingerprint
  )?.label;
}

type EmailItem = { issueId: string; label: string; environment: string | null };

// Rewrites emails with an item that matches, sent or not. `labelFor` gives each
// item's label, or null to take it out; an email left with none is deleted.
async function eraseFromEmails(
  tx: Db,
  projectId: string,
  matches: SQL,
  labelFor: (item: EmailItem) => string | null
): Promise<void> {
  const quoting = await tx
    .select({ id: alertEmails.id, payload: alertEmails.payload })
    .from(alertEmails)
    .where(
      and(
        eq(alertEmails.project, projectId),
        sql`EXISTS (
          SELECT 1 FROM jsonb_array_elements(${alertEmails.payload}->'items') item
          WHERE ${matches}
        )`
      )
    )
    .orderBy(asc(alertEmails.id));
  for (const { id, payload } of quoting) {
    const { items, total, ...rest } = payload as {
      items: EmailItem[];
      total: number;
    };
    const kept = items.flatMap((item) => {
      const label = labelFor(item);
      return label === null ? [] : [{ ...item, label }];
    });
    if (kept.length === 0) {
      await tx.delete(alertEmails).where(eq(alertEmails.id, id));
      continue;
    }
    await tx
      .update(alertEmails)
      .set({
        payload: {
          ...rest,
          items: kept,
          total: total - (items.length - kept.length)
        }
      })
      .where(eq(alertEmails.id, id));
  }
}

// Once the environment's traces up to the cutoff are gone. Issues also seen
// since keep only what's left.
export async function purgeEnvironmentIssues(
  db: Db,
  target: EnvironmentPurgeTarget
): Promise<void> {
  const inEnvironment = and(
    eq(issues.project, target.project),
    eq(issues.environment, target.environment)
  );
  await db.transaction(async (tx) => {
    await lockEmails(tx, target.project);
    // The order ingest locks them in, so neither deadlocks the other.
    await tx
      .select({ id: issues.id })
      .from(issues)
      .where(inEnvironment)
      .orderBy(asc(issues.fingerprint))
      .for('update');
    await tx
      .delete(issues)
      .where(and(inEnvironment, lte(issues.lastSeen, target.cutoff)));
    await tx
      .update(issues)
      .set({
        runCount: sql`greatest(1, (SELECT count(*)::int FROM ${issueRuns} WHERE ${issueRuns.issue} = ${issues.id}))`,
        firstSeen: sql`coalesce((SELECT min(${issueRuns.dateCreated}) FROM ${issueRuns} WHERE ${issueRuns.issue} = ${issues.id}), ${issues.lastSeen})`
      })
      .where(and(inEnvironment, lte(issues.firstSeen, target.cutoff)));
    // Whenever they were queued: that can be after the cutoff. An issue still
    // here was last seen since, so its label is from then.
    const left = new Map(
      (
        await tx
          .select({ id: issues.id, label: issues.label })
          .from(issues)
          .where(inEnvironment)
      ).map((i) => [i.id, i.label])
    );
    await eraseFromEmails(
      tx,
      target.project,
      sql`item->>'environment' = ${target.environment}`,
      ({ issueId, environment, label }) =>
        environment === target.environment ? (left.get(issueId) ?? null) : label
    );
  });
}
