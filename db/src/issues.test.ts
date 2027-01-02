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

const email = (environment: string, dateCreated: Date) =>
  db.insert(alertEmails).values({
    project,
    user,
    email: 'ada@example.com',
    payload: { items: [{ label: 'Secret', environment }] },
    dateCreated
  });

test('purging an environment removes its issues, keeping what came since', async () => {
  await issue('Old', [ago(3)]);
  const both = await issue('Both', [ago(3), ago(1)]);
  await issue('Elsewhere', [ago(3)], { environment: 'production' });
  await email('staging', ago(3));
  await email('production', ago(3));
  // As the purge has by then.
  await db.delete(issueRuns).where(eq(issueRuns.issue, both)).returning();
  await db.insert(issueRuns).values({ issue: both, dateCreated: ago(1) });

  await purgeEnvironmentIssues(
    db as unknown as Parameters<typeof purgeEnvironmentIssues>[0],
    { project, environment: 'staging', cutoff: ago(2) }
  );

  const left = await db.select().from(issues);
  expect(left.map((i) => i.label).sort()).toEqual(['Both', 'Elsewhere']);
  const kept = left.find((i) => i.label === 'Both')!;
  expect(kept.runCount).toBe(1);
  expect(kept.firstSeen.getTime()).toBeGreaterThan(ago(2).getTime());
  expect(
    (await db.select().from(alertEmails)).map(
      (e) => (e.payload as { items: { environment: string }[] }).items[0]
    )
  ).toMatchObject([{ environment: 'production' }]);
});

test('drops issues, emails and rejected runs once they’re old', async () => {
  await issue('Ancient', [ago(800)]);
  const rejected = await issue('Rejected', [ago(40), ago(1)], {
    environment: null,
    traces: false
  });
  await email('staging', ago(40));
  await email('staging', ago(1));

  expect(await purgeOldIssues(db)).toBe(1);
  expect((await db.select().from(issues)).map((i) => i.id)).toEqual([rejected]);
  expect(await db.select().from(issueRuns)).toHaveLength(1);
  expect(await db.select().from(alertEmails)).toHaveLength(1);
});
