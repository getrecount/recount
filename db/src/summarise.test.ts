// runSummarise's StaleDays metric, against PGlite.

import assert from 'node:assert/strict';
import path from 'node:path';
import { afterAll, beforeAll, describe, it, vi } from 'vitest';
import { PGlite } from '@electric-sql/pglite';
import { and, desc, eq, sql } from 'drizzle-orm';
import { drizzle } from 'drizzle-orm/pglite';
import { migrate } from 'drizzle-orm/pglite/migrator';

import { findDaysToFill, findDueDays } from './rollups';
import { createPortal } from './testFixtures';
import {
  portalProjects,
  projectSummaryDays,
  projectTraceSummaries,
  projects,
  teams,
  users
} from './schema';
import { budgeted, runSummarise } from './summarise';

// A portal's team is its project's.
const teamOf = (project: string) =>
  sql<string>`(select team from projects where id = ${project})`;

// A zone where it's about noon now, so there are always three days to roll up,
// two ended over a day ago. Named in the suite title so a failure shows the
// zone.
const offset = 12 - new Date().getUTCHours();
const timezone = `Etc/GMT${offset > 0 ? '-' : '+'}${Math.abs(offset)}`;

let client: PGlite;
let db: ReturnType<typeof drizzle>;
let project: string;

beforeAll(async () => {
  client = new PGlite();
  db = drizzle(client);
  await migrate(db, {
    migrationsFolder: path.join(import.meta.dirname, '../drizzle')
  });
  const [user] = await db
    .insert(users)
    .values({
      firstName: 'Ada',
      lastName: 'Lovelace',
      email: 'ada@example.com'
    })
    .returning({ id: users.id });
  const [team] = await db
    .insert(teams)
    .values({ slug: 'team', name: 'Team', owner: user.id })
    .returning({ id: teams.id });
  // Local midnight three days back.
  const created = new Date();
  created.setUTCMinutes(0, 0, 0);
  created.setTime(created.getTime() - 84 * 3_600_000);
  [{ id: project }] = await db
    .insert(projects)
    .values({
      slug: 'project',
      name: 'Project',
      team: team.id,
      timezone,
      dateCreated: created
    })
    .returning({ id: projects.id });
});

afterAll(async () => {
  await client.close();
});

async function staleDaysLogged(timeLeftMs: number): Promise<number[]> {
  const log = vi.spyOn(console, 'log').mockImplementation(() => {});
  try {
    await runSummarise(
      db as unknown as Parameters<typeof runSummarise>[0],
      () => timeLeftMs
    );
    return log.mock.calls.flatMap((call) => {
      const line = String(call[0]);
      return line.startsWith('{')
        ? [(JSON.parse(line) as { StaleDays: number }).StaleDays]
        : [];
    });
  } finally {
    log.mockRestore();
  }
}

describe(`runSummarise (project in ${timezone})`, () => {
  it('logs the days left over a day after they ended', async () => {
    // Out of time before starting: every due day is left.
    assert.deepEqual(await staleDaysLogged(0), [2]);
  });

  it('logs none once they are rolled up', async () => {
    assert.deepEqual(await staleDaysLogged(Infinity), [0]);
  });

  it('rolls days only due for a portal rebuild last, and never calls them stale', async () => {
    // A portal changed after every day was rolled up, then the newest day
    // written to late.
    await createPortal(db, {
      project,
      team: teamOf(project),
      slug: 'acme',
      rollupsRebuildAt: new Date(Date.now() + 60_000),
      rollupsRebuildFrom: '2000-01-01'
    });
    const [newest] = await db
      .select({ date: projectSummaryDays.date })
      .from(projectSummaryDays)
      .where(eq(projectSummaryDays.project, project))
      .orderBy(desc(projectSummaryDays.date))
      .limit(1);
    await db
      .update(projectSummaryDays)
      .set({ lateWriteAt: new Date(Date.now() + 60_000) })
      .where(
        and(
          eq(projectSummaryDays.project, project),
          eq(projectSummaryDays.date, newest.date)
        )
      );

    const due = await findDueDays(
      db as unknown as Parameters<typeof findDueDays>[0]
    );
    // The late-written day first, then the portal-only days, oldest first.
    assert.equal(due[0].date, newest.date);
    assert.deepEqual(
      due.map((d) => d.portalsOnly),
      [false, true, true]
    );
    assert.ok(due[1].date < due[2].date);

    // All three are left, but the two older ones are only due for the portal,
    // so aren't stale.
    assert.deepEqual(await staleDaysLogged(0), [0]);
  });

  it('fills summary columns on days rolled up before they were kept, once', async () => {
    // Nothing left due: the portal's rebuild and the late write above done.
    await db
      .update(portalProjects)
      .set({ rollupsRebuildAt: null })
      .where(eq(portalProjects.project, project));
    await db
      .update(projectSummaryDays)
      .set({ lateWriteAt: null })
      .where(eq(projectSummaryDays.project, project));
    // A row from before the columns were kept, for a run no longer there.
    const [oldest] = await db
      .select({ date: projectSummaryDays.date })
      .from(projectSummaryDays)
      .where(eq(projectSummaryDays.project, project))
      .orderBy(projectSummaryDays.date)
      .limit(1);
    await db.insert(projectTraceSummaries).values({
      project,
      date: oldest.date,
      name: 'gone',
      totalTraces: 1,
      errorTraces: 0,
      warnTraces: 0,
      durationSumMs: 0,
      durations: [],
      errorReasons: {}
    });
    const toFill = () =>
      findDaysToFill(db as unknown as Parameters<typeof findDaysToFill>[0]);
    assert.deepEqual(
      (await toFill()).map((d) => d.date),
      [oldest.date]
    );

    await staleDaysLogged(Infinity);
    assert.deepEqual(await toFill(), []);
    const [row] = await db
      .select({
        spanCount: projectTraceSummaries.spanCount,
        warnReasons: projectTraceSummaries.warnReasons
      })
      .from(projectTraceSummaries)
      .where(eq(projectTraceSummaries.project, project));
    assert.deepEqual(row, { spanCount: 0, warnReasons: {} });
  });
});

describe('budgeted', () => {
  it('stops a step when its budget is spent', () => {
    let now = 0;
    const timeLeft = budgeted(
      () => 600_000,
      6 * 60_000,
      90_000,
      () => now
    );
    assert.equal(timeLeft(), 6 * 60_000 + 90_000);
    now = 6 * 60_000;
    assert.equal(timeLeft(), 90_000, 'down to where the step stops');
  });

  it("stops it sooner when the invocation's time runs short", () => {
    const timeLeft = budgeted(
      () => 100_000,
      6 * 60_000,
      90_000,
      () => 0
    );
    assert.equal(timeLeft(), 100_000);
  });
});
