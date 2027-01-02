// What purging leaves of issues, against PGlite.

import { afterAll, beforeAll, beforeEach, expect, test } from 'vitest';
import { eq } from 'drizzle-orm';

import { purgeEnvironmentIssues } from './issues';
import { purgeOldIssues } from './purge';
import { alertEmails, issueRuns, issues } from './schema';
import { insertTrace, testDatabase, type TestDb } from './testFixtures';

let close: () => Promise<void>;
let db: TestDb;
let project: string;
let user: string;

const DAY = 24 * 60 * 60_000;
const ago = (days: number) => new Date(Date.now() - days * DAY);

beforeAll(async () => {
  const t = await testDatabase();
  ({ db, project, user } = t);
  close = () => t.client.close();
});
afterAll(() => close());
beforeEach(async () => {
  await db.delete(issues);
  await db.delete(alertEmails);
});

async function issue(
  label: string,
  seen: Date[],
  { environment = 'staging' as string | null, traces = true } = {}
) {
  const sorted = [...seen].sort((a, b) => a.getTime() - b.getTime());
  const [{ id }] = await db
    .insert(issues)
    .values({
      project,
      fingerprint: label,
      environment,
      name: 'Workflow',
      level: 'error',
      label,
      runCount: seen.length,
      firstSeen: sorted[0],
      lastSeen: sorted.at(-1)!
    })
    .returning({ id: issues.id });
  for (const dateCreated of seen) {
    const trace = traces
      ? await insertTrace(db, { project, environment, dateCreated, spans: [] })
      : null;
    await db.insert(issueRuns).values({ issue: id, trace, dateCreated });
  }
  return id;
}

const emailed = async () =>
  (await db.select().from(alertEmails)).map((e) => {
    const { items, total } = e.payload as {
      items: { label: string }[];
      total: number;
    };
    return { labels: items.map((i) => i.label), total };
  });
const emailAbout = (
  items: { issueId: string; label: string; environment: string }[],
  dateCreated: Date
) =>
  db.insert(alertEmails).values({
    project,
    user,
    email: 'ada@example.com',
    payload: { items, total: items.length },
    dateCreated
  });
const purgeStaging = () =>
  purgeEnvironmentIssues(
    db as unknown as Parameters<typeof purgeEnvironmentIssues>[0],
    { project, environment: 'staging', cutoff: ago(2) }
  );

test('purging an environment removes its issues, keeping what came since', async () => {
  await issue('Old', [ago(3)]);
  const both = await issue('Both', [ago(3), ago(1)]);
  await issue('Elsewhere', [ago(3)], { environment: 'production' });
  // As the purge has by then.
  await db.delete(issueRuns).where(eq(issueRuns.issue, both)).returning();
  await db.insert(issueRuns).values({ issue: both, dateCreated: ago(1) });

  await purgeStaging();

  const left = await db.select().from(issues);
  expect(left.map((i) => i.label).sort()).toEqual(['Both', 'Elsewhere']);
  const kept = left.find((i) => i.label === 'Both')!;
  expect(kept.runCount).toBe(1);
  expect(kept.firstSeen.getTime()).toBeGreaterThan(ago(2).getTime());
});

test('drops issues, emails and rejected runs once they’re old', async () => {
  await issue('Ancient', [ago(800)]);
  const rejected = await issue('Rejected', [ago(40), ago(1)], {
    environment: null,
    traces: false
  });
  const item = { issueId: rejected, label: 'Rejected', environment: 'staging' };
  await emailAbout([item], ago(40));
  await emailAbout([item], ago(1));

  expect(await purgeOldIssues(db)).toBe(1);
  expect((await db.select().from(issues)).map((i) => i.id)).toEqual([rejected]);
  expect(await db.select().from(issueRuns)).toHaveLength(1);
  expect(await db.select().from(alertEmails)).toHaveLength(1);
});

test('purging an environment erases it from emails queued after the cutoff', async () => {
  const old = await issue('Ada is late', [ago(3)]);
  await emailAbout(
    [{ issueId: old, label: 'Ada is late', environment: 'staging' }],
    ago(1)
  );
  await purgeStaging();
  expect(await emailed()).toEqual([]);
});

test('purging an environment keeps the rest of an email', async () => {
  const old = await issue('Ada is late', [ago(3)]);
  const other = await issue('Live', [ago(3)], { environment: 'production' });
  await emailAbout(
    [
      { issueId: old, label: 'Ada is late', environment: 'staging' },
      { issueId: other, label: 'Live', environment: 'production' }
    ],
    ago(3)
  );
  await purgeStaging();
  expect(await emailed()).toEqual([{ labels: ['Live'], total: 1 }]);
});

test('purging an environment relabels emails about issues also seen since', async () => {
  const both = await issue('Bob is late', [ago(3), ago(1)]);
  await emailAbout(
    [{ issueId: both, label: 'Ada is late', environment: 'staging' }],
    ago(3)
  );
  await purgeStaging();
  expect(await emailed()).toEqual([{ labels: ['Bob is late'], total: 1 }]);
});
