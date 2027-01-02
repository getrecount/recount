// Decides who is emailed about the runs issueRecorder marked pending, and
// queues one email each. The first goes out straight away; anything in the next
// GAP_MS waits and goes together, so an outage doesn't send hundreds.

import { and, count, eq, inArray, max, sql } from 'drizzle-orm';
import {
  alertEmails,
  alertRules,
  alertsLock,
  chunks,
  issueRuns,
  issues,
  projects,
  teams
} from 'db';

import db from './database';
import { createOutbox, startSending } from './emailOutbox';
import logger from './logger';
import { sendAlertEmail } from './email';
import { recipientsByRule } from './alertRules';
import { teamEmails } from './teamRecipients';

const NAME = 'Alert email';

export const GAP_MS = 15 * 60_000;
// The rest are counted, and listed on the Issues page.
export const MAX_ITEMS = 10;

type Issue = typeof issues.$inferSelect;
type Rule = typeof alertRules.$inferSelect;
type Reason = (typeof issueRuns.$inferSelect)['reason'];

export type AlertItem = Pick<
  Issue,
  'kind' | 'level' | 'label' | 'name' | 'environment'
> & {
  issueId: string;
  // Null when it was already ongoing.
  reason: Reason;
  // Since the last email.
  runs: number;
};

// Everything the email needs, so nothing is read back to send it.
export type AlertPayload = {
  teamSlug: string;
  projectSlug: string;
  projectName: string;
  items: AlertItem[];
  // All of them, listed or not.
  total: number;
};

export function ruleMatches(
  rule: Pick<Rule, 'level' | 'environments' | 'workflows' | 'frequency'>,
  issue: Pick<Issue, 'kind' | 'level' | 'environment' | 'name' | 'status'>,
  reason: Reason
): boolean {
  if (issue.status === 'muted') {
    return false;
  }
  if (rule.level === 'error' && issue.level !== 'error') {
    return false;
  }
  // A rejected trace's environment isn't known, so every rule gets it.
  if (
    issue.kind === 'alert' &&
    rule.environments &&
    (issue.environment === null ||
      !rule.environments.includes(issue.environment))
  ) {
    return false;
  }
  if (rule.workflows && !rule.workflows.includes(issue.name)) {
    return false;
  }
  // Someone resolving it before the email went out has already seen it.
  return (
    rule.frequency === 'every' || (reason !== null && issue.status === 'open')
  );
}

export function createAlertDigests(deps: {
  db: typeof db;
  send: (email: {
    id: string;
    email: string;
    payload: AlertPayload;
  }) => Promise<void>;
}) {
  const outbox = createOutbox({
    db: deps.db,
    table: alertEmails,
    name: NAME,
    send: (row) => deps.send({ ...row, payload: row.payload as AlertPayload })
  });

  // Returns how many emails it queued.
  async function queueProject(projectId: string, now: Date): Promise<number> {
    return deps.db.transaction(async (tx) => {
      // Another API task may be doing this project.
      const { rows } = await tx.execute<{ locked: boolean }>(
        sql`SELECT pg_try_advisory_xact_lock(hashtext(${`alert-queue:${projectId}`})) AS locked`
      );
      if (!rows[0].locked) {
        return 0;
      }
      // Waits for traces being deleted, so it can't quote them.
      await tx.execute(
        sql`SELECT pg_advisory_xact_lock(${alertsLock(projectId)})`
      );
      const [last] = await tx
        .select({ at: max(alertEmails.dateCreated) })
        .from(alertEmails)
        .where(eq(alertEmails.project, projectId));
      if (last.at && now.getTime() - last.at.getTime() < GAP_MS) {
        return 0;
      }

      // Counted in the database: an outage can leave very many.
      const taken = tx.$with('taken').as(
        tx
          .update(issueRuns)
          .set({ pending: false })
          .where(
            and(
              eq(issueRuns.pending, true),
              inArray(
                issueRuns.issue,
                tx
                  .select({ id: issues.id })
                  .from(issues)
                  .where(eq(issues.project, projectId))
              )
            )
          )
          .returning({
            id: issueRuns.id,
            issue: issueRuns.issue,
            reason: issueRuns.reason
          })
      );
      const pending = await tx
        .with(taken)
        .select({
          issue: taken.issue,
          runs: count(),
          reason: sql<Reason>`(array_agg(${taken.reason} ORDER BY ${taken.id}) FILTER (WHERE ${taken.reason} IS NOT NULL))[1]`
        })
        .from(taken)
        .groupBy(taken.issue);
      if (pending.length === 0) {
        return 0;
      }

      const rules = await tx
        .select()
        .from(alertRules)
        .where(eq(alertRules.project, projectId));
      const recipients = await recipientsByRule(
        tx,
        rules.map((rule) => rule.id)
      );
      const found: Issue[] = [];
      for (const chunk of chunks(pending)) {
        found.push(
          ...(await tx
            .select()
            .from(issues)
            .where(
              inArray(
                issues.id,
                chunk.map((p) => p.issue)
              )
            ))
        );
      }
      // Errors first, then the most recent.
      found.sort(
        (a, b) =>
          Number(b.level === 'error') - Number(a.level === 'error') ||
          b.lastSeen.getTime() - a.lastSeen.getTime()
      );
      const news = new Map(pending.map((p) => [p.issue, p]));

      // One email each, however many rules someone is on.
      const byUser = new Map<string, AlertItem[]>();
      for (const issue of found) {
        const { reason, runs } = news.get(issue.id)!;
        const users = new Set(
          rules
            .filter((rule) => ruleMatches(rule, issue, reason))
            .flatMap((rule) => recipients.get(rule.id) ?? [])
        );
        for (const user of users) {
          const list = byUser.get(user) ?? [];
          list.push({
            issueId: issue.id,
            kind: issue.kind,
            level: issue.level,
            label: issue.label,
            name: issue.name,
            environment: issue.environment,
            reason,
            runs
          });
          byUser.set(user, list);
        }
      }
      if (byUser.size === 0) {
        return 0;
      }

      const [project] = await tx
        .select({
          slug: projects.slug,
          name: projects.name,
          team: teams.id,
          teamSlug: teams.slug
        })
        .from(projects)
        .innerJoin(teams, eq(teams.id, projects.team))
        .where(eq(projects.id, projectId));
      const emails = await teamEmails(tx, project.team, [...byUser.keys()]);
      const queued = [...emails].map(([user, email]) => {
        const list = byUser.get(user)!;
        const payload: AlertPayload = {
          teamSlug: project.teamSlug,
          projectSlug: project.slug,
          projectName: project.name,
          items: list.slice(0, MAX_ITEMS),
          total: list.length
        };
        return { project: projectId, user, email, payload, dateCreated: now };
      });
      if (queued.length > 0) {
        await tx.insert(alertEmails).values(queued);
      }
      return queued.length;
    });
  }

  async function queueDue(now: Date = new Date()): Promise<number> {
    const waiting = await deps.db
      .selectDistinct({ project: issues.project })
      .from(issueRuns)
      .innerJoin(issues, eq(issues.id, issueRuns.issue))
      .where(eq(issueRuns.pending, true));
    let queued = 0;
    for (const { project } of waiting) {
      // One project's trouble mustn't hold up the rest. Its runs stay pending.
      try {
        queued += await queueProject(project, now);
      } catch (err) {
        logger.error('Queueing alert emails failed', {
          projectId: project,
          err
        });
      }
    }
    return queued;
  }

  return { queueDue, sendDue: outbox.sendDue };
}

const { queueDue, sendDue } = createAlertDigests({ db, send: sendAlertEmail });

export const startAlertEmails = () =>
  startSending(NAME, async () => {
    await queueDue();
    return sendDue();
  });
