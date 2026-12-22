// A window read from rollups must match the same window read live, for the
// project and a portal.

import assert from 'node:assert/strict';
import path from 'node:path';
import { afterAll, beforeAll, describe, it } from 'vitest';
import { PGlite } from '@electric-sql/pglite';
import { and, eq, sql } from 'drizzle-orm';
import { drizzle } from 'drizzle-orm/pglite';
import { migrate } from 'drizzle-orm/pglite/migrator';

import { isFinal, rollupProjectDay } from './rollups';
import { createPortal } from './testFixtures';
import {
  projectSummaryDays,
  projects,
  spans,
  teams,
  traces,
  users
} from './schema';
import {
  readSummaryDays,
  readSummaryGroupCounts,
  readSummaryGroups,
  type SummaryScope
} from './summaryReads';
import type { Db } from './index';

let client: PGlite;
let db: ReturnType<typeof drizzle>;
let reads: Db;
let project: string;
let portal: string;

type RollupDb = Parameters<typeof rollupProjectDay>[0];

const WINDOW = { from: '2026-09-28', to: '2026-09-30', timezone: 'UTC' };

const roll = (date: string) =>
  rollupProjectDay(db as unknown as RollupDb, {
    project,
    date,
    timezone: 'UTC',
    dayStart: new Date(`${date}T00:00:00Z`),
    dayEnd: new Date(
      new Date(`${date}T00:00:00Z`).getTime() + 24 * 60 * 60 * 1000
    )
  });

async function addTrace(
  values: {
    name?: string;
    environment?: string | null;
    metadata?: Record<string, unknown>;
    durationMs?: number;
    dateCreated: string;
  },
  spanRows: Partial<typeof spans.$inferInsert>[] = []
) {
  const [{ id }] = await db
    .insert(traces)
    .values({
      project,
      name: 'invoice-extract',
      environment: 'production',
      ...values,
      dateCreated: new Date(values.dateCreated),
      dateExpires: new Date('2027-01-01T00:00:00Z')
    })
    .returning({ id: traces.id });
  for (const [order, span] of spanRows.entries()) {
    await db.insert(spans).values({
      trace: id,
      type: 'message',
      name: `step-${order}`,
      order,
      ...span
    });
  }
}

async function readAll(scope: SummaryScope) {
  return {
    days: await readSummaryDays(reads, scope, WINDOW),
    groups: await readSummaryGroups(reads, scope, WINDOW, 200),
    counts: await readSummaryGroupCounts(reads, scope, WINDOW, 200)
  };
}

beforeAll(async () => {
  client = new PGlite();
  db = drizzle(client);
  reads = db as unknown as Db;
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
  const [{ id: team }] = await db
    .insert(teams)
    .values({ slug: 'team', name: 'Team', owner: user.id })
    .returning({ id: teams.id });
  // Created partway through the window's first day.
  [{ id: project }] = await db
    .insert(projects)
    .values({
      slug: 'project',
      name: 'Project',
      team,
      timezone: 'UTC',
      dateCreated: new Date('2026-09-28T06:00:00Z')
    })
    .returning({ id: projects.id });
  portal = await createPortal(db, {
    project,
    team,
    slug: 'acme',
    metadataFilter: { customer: 'acme' }
  });

  const acme = { customer: 'acme' };
  // 28th: an error on a private span (acme sees only the public warning).
  await addTrace(
    { metadata: acme, durationMs: 100, dateCreated: '2026-09-28T09:00:00Z' },
    [
      { alerts: [{ status: 'error', label: 'Timeout' }] },
      { alerts: [{ status: 'warn', label: 'Slow' }], public: true }
    ]
  );
  await addTrace(
    {
      metadata: { customer: 'globex' },
      durationMs: 200,
      dateCreated: '2026-09-28T10:00:00Z'
    },
    [{ alerts: [{ status: 'error', label: 'Crash' }], public: true }]
  );
  // 29th: two more Timeouts, one in staging.
  await addTrace(
    { metadata: acme, durationMs: 300, dateCreated: '2026-09-29T08:00:00Z' },
    [{ alerts: [{ status: 'error', label: 'Timeout' }], public: true }]
  );
  await addTrace(
    {
      environment: 'staging',
      metadata: acme,
      durationMs: 400,
      dateCreated: '2026-09-29T09:00:00Z'
    },
    [{ alerts: [{ status: 'error', label: 'Timeout' }], public: true }]
  );
  // 30th: a clean run, and one of another workflow with no environment.
  await addTrace(
    { metadata: acme, durationMs: 500, dateCreated: '2026-09-30T07:00:00Z' },
    [{ public: true }, {}]
  );
  await addTrace({
    name: 'sync',
    environment: null,
    metadata: acme,
    dateCreated: '2026-09-30T08:00:00Z'
  });
});

afterAll(async () => {
  await client.close();
});

describe('reading summaries', () => {
  const projectScope = (): SummaryScope => ({ project, portal: null });
  const portalScope = (): SummaryScope => ({ project, portal });
  let liveProject: Awaited<ReturnType<typeof readAll>>;
  let livePortal: Awaited<ReturnType<typeof readAll>>;

  beforeAll(async () => {
    // Nothing rolled up yet: every day is read live.
    liveProject = await readAll(projectScope());
    livePortal = await readAll(portalScope());
    await roll('2026-09-28');
    await roll('2026-09-29');
  });

  it('reads rolled-up days as it reads them live', async () => {
    assert.deepEqual(await readAll(projectScope()), liveProject);
    assert.deepEqual(await readAll(portalScope()), livePortal);
  });

  it('counts each day', () => {
    assert.deepEqual(liveProject.days, [
      {
        date: '2026-09-28',
        total: 2,
        errorCount: 2,
        warnCount: 0,
        totalSpans: 3,
        p50DurationMs: 150,
        p95DurationMs: 195
      },
      {
        date: '2026-09-29',
        total: 2,
        errorCount: 2,
        warnCount: 0,
        totalSpans: 2,
        p50DurationMs: 350,
        p95DurationMs: 395
      },
      {
        date: '2026-09-30',
        total: 2,
        errorCount: 0,
        warnCount: 0,
        totalSpans: 2,
        p50DurationMs: 500,
        p95DurationMs: 500
      }
    ]);
  });

  it("applies a portal's filter and span visibility", () => {
    assert.deepEqual(
      livePortal.days?.map((d) => [
        d.date,
        d.total,
        d.errorCount,
        d.warnCount,
        d.totalSpans
      ]),
      [
        ['2026-09-28', 1, 0, 1, 1],
        ['2026-09-29', 2, 2, 0, 2],
        ['2026-09-30', 2, 0, 0, 1]
      ]
    );
  });

  it('groups by workflow and environment, latest first', () => {
    assert.deepEqual(liveProject.groups, [
      {
        name: 'sync',
        environment: null,
        total: 1,
        errorCount: 0,
        warnCount: 0,
        topReason: null,
        p50DurationMs: null,
        p95DurationMs: null,
        lastSeen: new Date('2026-09-30T08:00:00Z'),
        lastStatus: 'ok'
      },
      {
        name: 'invoice-extract',
        environment: 'production',
        total: 4,
        errorCount: 3,
        warnCount: 0,
        // Timeout and Crash once each by now; Timeout sorts first.
        topReason: 'Timeout',
        p50DurationMs: 250,
        p95DurationMs: 470,
        lastSeen: new Date('2026-09-30T07:00:00Z'),
        // Its errors were earlier; its latest run, the 30th's, was clean.
        lastStatus: 'ok'
      },
      {
        name: 'invoice-extract',
        environment: 'staging',
        total: 1,
        errorCount: 1,
        warnCount: 0,
        topReason: 'Timeout',
        p50DurationMs: 400,
        p95DurationMs: 400,
        lastSeen: new Date('2026-09-29T09:00:00Z'),
        lastStatus: 'error'
      }
    ]);
    assert.deepEqual(
      liveProject.counts,
      liveProject.groups?.map(
        ({ name, environment, total, errorCount, warnCount }) => ({
          name,
          environment,
          total,
          errorCount,
          warnCount
        })
      )
    );
  });

  it('gives an error reason over a warn reason, and a warn reason without one', async () => {
    const production = (groups: typeof livePortal.groups) =>
      groups?.find(
        (g) => g.name === 'invoice-extract' && g.environment === 'production'
      );
    // Acme saw the Slow warning on the 28th and a Timeout on the 29th.
    const both = production(livePortal.groups);
    assert.deepEqual(
      [both?.errorCount, both?.warnCount, both?.topReason],
      [1, 1, 'Timeout']
    );
    const warnOnly = production(
      await readSummaryGroups(
        reads,
        portalScope(),
        { ...WINDOW, to: '2026-09-28' },
        200
      )
    );
    assert.deepEqual(
      [warnOnly?.errorCount, warnOnly?.warnCount, warnOnly?.topReason],
      [0, 1, 'Slow']
    );
  });

  it('narrows to an environment or one group', async () => {
    const staging = await readSummaryDays(
      reads,
      { ...projectScope(), environment: 'staging' },
      WINDOW
    );
    assert.deepEqual(
      staging?.map((d) => [d.date, d.total]),
      [['2026-09-29', 1]]
    );
    const sync = await readSummaryGroups(
      reads,
      { ...projectScope(), group: { name: 'sync', environment: null } },
      WINDOW,
      200
    );
    assert.deepEqual(
      sync?.map((g) => [g.name, g.total]),
      [['sync', 1]]
    );
  });

  it('caps the groups', async () => {
    const groups = await readSummaryGroups(reads, projectScope(), WINDOW, 1);
    assert.deepEqual(
      groups?.map((g) => g.name),
      ['sync']
    );
  });

  it('reads a day written to since its roll-up live', async () => {
    await addTrace({ durationMs: 50, dateCreated: '2026-09-29T23:00:00Z' });
    await db
      .update(projectSummaryDays)
      // After its roll-up, before the next.
      .set({ lateWriteAt: sql`now()` })
      .where(
        and(
          eq(projectSummaryDays.project, project),
          eq(projectSummaryDays.date, '2026-09-29')
        )
      );
    const days = await readSummaryDays(reads, projectScope(), WINDOW);
    assert.equal(days?.find((d) => d.date === '2026-09-29')?.total, 3);
    // Rolled up again, it reads the same from its rows.
    await roll('2026-09-29');
    const [rolled] = await db
      .select({ final: isFinal })
      .from(projectSummaryDays)
      .where(
        and(
          eq(projectSummaryDays.project, project),
          eq(projectSummaryDays.date, '2026-09-29')
        )
      );
    assert.equal(rolled.final, true);
    assert.deepEqual(
      await readSummaryDays(reads, projectScope(), WINDOW),
      days
    );
  });

  it('gives up on a window whose days were rolled up in another timezone', async () => {
    const elsewhere = { ...WINDOW, timezone: 'Australia/Sydney' };
    assert.equal(await readSummaryDays(reads, projectScope(), elsewhere), null);
    assert.equal(
      await readSummaryGroups(reads, projectScope(), elsewhere, 200),
      null
    );
  });

  it("reads nothing for days that haven't started", async () => {
    const future = { from: '2999-01-01', to: '2999-12-31', timezone: 'UTC' };
    assert.deepEqual(await readSummaryDays(reads, projectScope(), future), []);
  });

  it('gives up on a window with more than a week of days not rolled up', async () => {
    // The 28th and 29th are rolled up; from the 30th on, none are.
    const week = { ...WINDOW, to: '2026-10-06' };
    assert.notEqual(await readSummaryDays(reads, projectScope(), week), null);
    const longer = { ...WINDOW, to: '2026-10-07' };
    assert.equal(await readSummaryDays(reads, projectScope(), longer), null);
  });

  it('reads nothing for days before the project existed', async () => {
    const before = { from: '2026-09-01', to: '2026-09-27', timezone: 'UTC' };
    assert.deepEqual(await readSummaryDays(reads, projectScope(), before), []);
    assert.deepEqual(
      await readSummaryGroups(reads, projectScope(), before, 200),
      []
    );
  });
});
