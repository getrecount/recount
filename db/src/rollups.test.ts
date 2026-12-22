// A day read live must give exactly the rows its roll-up writes.

import assert from 'node:assert/strict';
import path from 'node:path';
import { afterAll, beforeAll, describe, it } from 'vitest';
import { PGlite } from '@electric-sql/pglite';
import { and, asc, eq, isNull, sql } from 'drizzle-orm';
import { drizzle } from 'drizzle-orm/pglite';
import { migrate } from 'drizzle-orm/pglite/migrator';

import {
  fillSummaryColumns,
  findDaysToFill,
  findDueDays,
  forgetTraceInRollups,
  isFinal,
  liveDayQueries,
  markPortalChange,
  portalRebuildPending,
  rollupProjectDay,
  traceDaysFinal
} from './rollups';
import { createPortal } from './testFixtures';
import {
  portalProjects,
  projectExceptionLog,
  projectSummaryDays,
  projectTraceSummaries,
  projects,
  reportTemplateVersions,
  reportTemplates,
  reports,
  spans,
  teams,
  traces,
  users
} from './schema';

let client: PGlite;
let db: ReturnType<typeof drizzle>;
let team: string;
let project: string;

type RollupDb = Parameters<typeof rollupProjectDay>[0];

const DAY = {
  date: '2026-09-30',
  dayStart: new Date('2026-09-30T00:00:00Z'),
  dayEnd: new Date('2026-10-01T00:00:00Z')
};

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
  [{ id: team }] = await db
    .insert(teams)
    .values({ slug: 'team', name: 'Team', owner: user.id })
    .returning({ id: teams.id });
  [{ id: project }] = await db
    .insert(projects)
    .values({ slug: 'project', name: 'Project', team })
    .returning({ id: projects.id });

  const trace = async (
    values: Partial<typeof traces.$inferInsert> & { dateCreated: Date },
    alerts: { status: string; label?: string }[][] = []
  ) => {
    const [{ id }] = await db
      .insert(traces)
      .values({
        project,
        name: 'invoice-extract',
        environment: 'production',
        dateExpires: new Date('2027-01-01T00:00:00Z'),
        ...values
      })
      .returning({ id: traces.id });
    for (const [order, spanAlerts] of alerts.entries()) {
      await db.insert(spans).values({
        trace: id,
        type: 'message',
        name: `step-${order}`,
        alerts: spanAlerts,
        order
      });
    }
  };
  await trace(
    { durationMs: 100, dateCreated: new Date('2026-09-30T01:00:00Z') },
    [[{ status: 'error', label: 'Timeout' }], [{ status: 'warn' }]]
  );
  await trace(
    { durationMs: 300, dateCreated: new Date('2026-09-30T12:00:00Z') },
    [[{ status: 'warn', label: '' }]]
  );
  await trace({
    name: 'sync',
    environment: null,
    durationMs: null,
    dateCreated: new Date('2026-09-30T23:59:59Z')
  });
  // The next day: in neither.
  await trace({
    durationMs: 50,
    dateCreated: new Date('2026-10-01T00:00:00Z')
  });
});

afterAll(async () => {
  await client.close();
});

describe('liveDayQueries', () => {
  it('reads the rows the roll-up writes', async () => {
    const queries = liveDayQueries({ project, ...DAY });
    const { rows: counted } = await db.execute<{ n: number }>(queries.traces);
    assert.equal(Number(counted[0].n), 3);
    const live = await db.execute<Record<string, unknown>>(queries.summaries);
    const liveExceptions = await db.execute<Record<string, unknown>>(
      queries.exceptions
    );

    await rollupProjectDay(db as unknown as RollupDb, {
      ...DAY,
      project,
      timezone: 'UTC'
    });
    const rolled = await db
      .select()
      .from(projectTraceSummaries)
      .where(eq(projectTraceSummaries.project, project))
      .orderBy(asc(projectTraceSummaries.name));
    const logged = await db
      .select()
      .from(projectExceptionLog)
      .where(eq(projectExceptionLog.project, project))
      .orderBy(asc(projectExceptionLog.dateCreated));

    const summary = (r: Record<string, unknown>) => ({
      name: r.name,
      environment: r.environment,
      totalTraces: Number(r.totalTraces),
      errorTraces: Number(r.errorTraces),
      warnTraces: Number(r.warnTraces),
      durationSumMs: Number(r.durationSumMs),
      durations: r.durations,
      errorReasons: r.errorReasons,
      spanCount: Number(r.spanCount),
      lastSeen: new Date(r.lastSeen as string | Date).toISOString(),
      warnReasons: r.warnReasons,
      lastStatus: r.lastStatus
    });
    assert.deepEqual(
      [...live.rows]
        .sort((a, b) => String(a.name).localeCompare(String(b.name)))
        .map(summary),
      rolled.map(summary)
    );
    assert.deepEqual(rolled.map(summary), [
      {
        name: 'invoice-extract',
        environment: 'production',
        totalTraces: 2,
        errorTraces: 1,
        warnTraces: 1,
        durationSumMs: 400,
        durations: [100, 300],
        errorReasons: { Timeout: 1 },
        spanCount: 3,
        lastSeen: '2026-09-30T12:00:00.000Z',
        // An alert without a label is reported by its span's name.
        warnReasons: { 'step-0': 1, 'step-1': 1 },
        // The 12:00 run, after the 01:00 error, only warned.
        lastStatus: 'warn'
      },
      {
        name: 'sync',
        environment: null,
        totalTraces: 1,
        errorTraces: 0,
        warnTraces: 0,
        durationSumMs: 0,
        durations: [],
        errorReasons: {},
        spanCount: 0,
        lastSeen: '2026-09-30T23:59:59.000Z',
        warnReasons: {},
        lastStatus: 'ok'
      }
    ]);

    const exception = (r: Record<string, unknown>) => ({
      trace: r.trace,
      date: DAY.date,
      dateCreated: new Date(r.dateCreated as string).toISOString(),
      status: r.status,
      reasons: r.reasons
    });
    assert.deepEqual(
      [...liveExceptions.rows]
        .map(exception)
        .sort((a, b) => a.dateCreated.localeCompare(b.dateCreated)),
      logged.map(exception)
    );
    assert.deepEqual(
      logged.map((r) => [r.status, r.reasons]),
      [
        [
          'error',
          [
            { status: 'error', reason: 'Timeout' },
            { status: 'warn', reason: 'step-1' }
          ]
        ],
        ['warn', [{ status: 'warn', reason: 'step-0' }]]
      ]
    );
  });
});

describe('fillSummaryColumns', () => {
  const extras = async () =>
    db
      .select({
        name: projectTraceSummaries.name,
        spanCount: projectTraceSummaries.spanCount,
        lastSeen: projectTraceSummaries.lastSeen,
        warnReasons: projectTraceSummaries.warnReasons,
        lastStatus: projectTraceSummaries.lastStatus
      })
      .from(projectTraceSummaries)
      .where(eq(projectTraceSummaries.project, project))
      .orderBy(asc(projectTraceSummaries.name));
  const day = () => ({ ...DAY, project, timezone: 'UTC' });

  it('fills a day rolled up before they were kept, as its roll-up would', async () => {
    // Rolled up by the test above.
    const rolled = await extras();
    await db
      .update(projectTraceSummaries)
      .set({
        spanCount: null,
        lastSeen: null,
        warnReasons: null,
        lastStatus: null
      })
      .where(eq(projectTraceSummaries.project, project));

    assert.equal(
      await fillSummaryColumns(db as unknown as RollupDb, day()),
      true
    );
    assert.deepEqual(await extras(), rolled);
  });

  it('fills a day rolled up before last statuses alone were kept', async () => {
    const rolled = await extras();
    await db
      .update(projectTraceSummaries)
      .set({ lastStatus: null })
      .where(eq(projectTraceSummaries.project, project));

    assert.equal(
      await fillSummaryColumns(db as unknown as RollupDb, day()),
      true
    );
    assert.deepEqual(await extras(), rolled);
  });

  it('finds recent days missing any of the columns, and no others', async () => {
    // findDaysToFill only looks back FILL_LOOKBACK_DAYS, so the test day is
    // moved to yesterday and back.
    const moveTo = (from: string, to: string) =>
      Promise.all([
        db
          .update(projectSummaryDays)
          .set({ date: to })
          .where(
            and(
              eq(projectSummaryDays.project, project),
              eq(projectSummaryDays.date, from)
            )
          ),
        db
          .update(projectTraceSummaries)
          .set({ date: to })
          .where(
            and(
              eq(projectTraceSummaries.project, project),
              eq(projectTraceSummaries.date, from)
            )
          )
      ]);
    const found = async () =>
      (await findDaysToFill(db as unknown as RollupDb)).some(
        (d) => d.project === project
      );
    const yesterday = new Date(Date.now() - 86_400_000)
      .toISOString()
      .slice(0, 10);
    await moveTo(DAY.date, yesterday);
    try {
      assert.equal(await found(), false);
      for (const missing of [{ spanCount: null }, { lastStatus: null }]) {
        await db
          .update(projectTraceSummaries)
          .set(missing)
          .where(eq(projectTraceSummaries.project, project));
        assert.equal(await found(), true, JSON.stringify(missing));
        await fillSummaryColumns(db as unknown as RollupDb, {
          ...day(),
          date: yesterday
        });
        assert.equal(await found(), false, JSON.stringify(missing));
      }
    } finally {
      await moveTo(yesterday, DAY.date);
    }
  });

  it('leaves a day with purged traces alone', async () => {
    const where = and(
      eq(projectSummaryDays.project, project),
      eq(projectSummaryDays.date, DAY.date)
    );
    await db
      .update(projectSummaryDays)
      .set({ purgedAt: new Date() })
      .where(where);
    try {
      assert.equal(
        await fillSummaryColumns(db as unknown as RollupDb, day()),
        false
      );
    } finally {
      await db.update(projectSummaryDays).set({ purgedAt: null }).where(where);
    }
  });

  it('leaves them empty when a deleted trace is taken off an unfilled row', async () => {
    await db
      .update(projectTraceSummaries)
      .set({
        spanCount: null,
        lastSeen: null,
        warnReasons: null,
        lastStatus: null
      })
      .where(eq(projectTraceSummaries.project, project));
    // The 12:00 warn-only run.
    const [run] = await db
      .select({ id: traces.id })
      .from(traces)
      .where(
        and(
          eq(traces.project, project),
          eq(traces.dateCreated, new Date('2026-09-30T12:00:00Z'))
        )
      );
    await db.transaction((tx) =>
      forgetTraceInRollups(tx as unknown as RollupDb, project, run.id)
    );
    const [invoice] = await db
      .select({
        totalTraces: projectTraceSummaries.totalTraces,
        spanCount: projectTraceSummaries.spanCount,
        warnReasons: projectTraceSummaries.warnReasons
      })
      .from(projectTraceSummaries)
      .where(
        and(
          eq(projectTraceSummaries.project, project),
          eq(projectTraceSummaries.name, 'invoice-extract')
        )
      );
    assert.deepEqual(invoice, {
      totalTraces: 1,
      spanCount: null,
      warnReasons: null
    });
  });
});

describe('portal rollups', () => {
  let portalProject: string;
  const portal = { acme: '', open: '', empty: '' };
  const trace = { acme: '', globex: '', untagged: '' };

  const summary = (r: Record<string, unknown>) => ({
    totalTraces: Number(r.totalTraces),
    errorTraces: Number(r.errorTraces),
    warnTraces: Number(r.warnTraces),
    durations: r.durations,
    errorReasons: r.errorReasons,
    spanCount: Number(r.spanCount),
    warnReasons: r.warnReasons
  });
  const rolledFor = async (p: string | null) =>
    (
      await db
        .select()
        .from(projectTraceSummaries)
        .where(
          and(
            eq(projectTraceSummaries.project, portalProject),
            p === null
              ? isNull(projectTraceSummaries.portal)
              : eq(projectTraceSummaries.portal, p)
          )
        )
    ).map(summary);

  beforeAll(async () => {
    [{ id: portalProject }] = await db
      .insert(projects)
      .values({ slug: 'portals', name: 'Portals', team })
      .returning({ id: projects.id });
    const addPortal = async (slug: string, metadataFilter: unknown) =>
      createPortal(db, { project: portalProject, team, slug, metadataFilter });
    portal.acme = await addPortal('acme', { customer: 'acme' });
    portal.open = await addPortal('open', null);
    portal.empty = await addPortal('empty', {});

    const addTrace = async (
      metadata: Record<string, unknown> | null,
      durationMs: number,
      spanRows: Partial<typeof spans.$inferInsert>[]
    ) => {
      const [{ id }] = await db
        .insert(traces)
        .values({
          project: portalProject,
          name: 'invoice-extract',
          environment: 'production',
          metadata,
          durationMs,
          dateCreated: new Date('2026-09-30T10:00:00Z'),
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
      return id;
    };
    // Its error is on a private span: acme sees only the warning.
    trace.acme = await addTrace({ customer: 'acme' }, 100, [
      { alerts: [{ status: 'error', label: 'Timeout' }] },
      { alerts: [{ status: 'warn', label: 'Slow' }], public: true }
    ]);
    trace.globex = await addTrace({ customer: 'globex' }, 200, [
      { alerts: [{ status: 'error', label: 'Crash' }], public: true }
    ]);
    // A private group span with a public child is visible.
    trace.untagged = await addTrace(null, 300, [
      { type: 'group', alerts: [{ status: 'error', label: 'Batch failed' }] },
      { parentOrder: 0, public: true }
    ]);

    await rollupProjectDay(db as unknown as RollupDb, {
      ...DAY,
      project: portalProject,
      timezone: 'UTC'
    });
  });

  it("writes each portal's rows with its filter and span visibility", async () => {
    assert.deepEqual(await rolledFor(null), [
      {
        totalTraces: 3,
        errorTraces: 3,
        warnTraces: 0,
        durations: [100, 200, 300],
        errorReasons: { 'Batch failed': 1, Crash: 1, Timeout: 1 },
        spanCount: 5,
        warnReasons: { Slow: 1 }
      }
    ]);
    assert.deepEqual(await rolledFor(portal.acme), [
      {
        totalTraces: 1,
        errorTraces: 0,
        warnTraces: 1,
        durations: [100],
        errorReasons: {},
        // Only its public span.
        spanCount: 1,
        warnReasons: { Slow: 1 }
      }
    ]);
    const unfiltered = {
      totalTraces: 3,
      errorTraces: 2,
      warnTraces: 1,
      durations: [100, 200, 300],
      errorReasons: { 'Batch failed': 1, Crash: 1 },
      // The private group span counts: it has a public child.
      spanCount: 4,
      warnReasons: { Slow: 1 }
    };
    assert.deepEqual(await rolledFor(portal.open), [unfiltered]);
    // An empty filter still sees traces with no metadata.
    assert.deepEqual(await rolledFor(portal.empty), [unfiltered]);
  });

  it("logs each portal's view of a trace's alerts", async () => {
    const rows = await db
      .select()
      .from(projectExceptionLog)
      .where(eq(projectExceptionLog.project, portalProject));
    const byTrace = new Map(rows.map((r) => [r.trace, r.portalReasons]));
    const slow = [{ status: 'warn', reason: 'Slow' }];
    const crash = [{ status: 'error', reason: 'Crash' }];
    const batch = [{ status: 'error', reason: 'Batch failed' }];
    assert.deepEqual(byTrace.get(trace.acme), {
      [portal.acme]: slow,
      [portal.open]: slow,
      [portal.empty]: slow
    });
    assert.deepEqual(byTrace.get(trace.globex), {
      [portal.open]: crash,
      [portal.empty]: crash
    });
    assert.deepEqual(byTrace.get(trace.untagged), {
      [portal.open]: batch,
      [portal.empty]: batch
    });
  });

  it("reads a portal's rows live as the roll-up writes them", async () => {
    for (const p of [portal.acme, portal.open, null]) {
      const queries = liveDayQueries({ project: portalProject, ...DAY }, p);
      const live = await db.execute<Record<string, unknown>>(queries.summaries);
      assert.deepEqual(live.rows.map(summary), await rolledFor(p));
      assert.ok(live.rows.every((r) => r.portal === p));
    }
    const live = await db.execute<Record<string, unknown>>(
      liveDayQueries({ project: portalProject, ...DAY }, portal.acme).exceptions
    );
    const acmeView = live.rows.find((r) => r.trace === trace.acme);
    assert.deepEqual(acmeView?.portalReasons, {
      [portal.acme]: [{ status: 'warn', reason: 'Slow' }]
    });
  });

  it("takes a deleted trace off the portals' rows that counted it", async () => {
    await db.transaction((tx) =>
      forgetTraceInRollups(tx as unknown as RollupDb, portalProject, trace.acme)
    );
    assert.deepEqual(await rolledFor(portal.acme), []);
    assert.deepEqual(await rolledFor(portal.open), [
      {
        totalTraces: 2,
        errorTraces: 2,
        warnTraces: 0,
        durations: [200, 300],
        errorReasons: { 'Batch failed': 1, Crash: 1 },
        spanCount: 3,
        warnReasons: {}
      }
    ]);
    assert.deepEqual(await rolledFor(null), [
      {
        totalTraces: 2,
        errorTraces: 2,
        warnTraces: 0,
        durations: [200, 300],
        errorReasons: { 'Batch failed': 1, Crash: 1 },
        spanCount: 3,
        warnReasons: {}
      }
    ]);
  });

  it("re-rolls a portal's days after it changes, leaving them final for the project", async () => {
    const dayState = async () => {
      const [row] = await db
        .select({
          final: isFinal,
          acmeStale: portalRebuildPending(portal.acme),
          openStale: portalRebuildPending(portal.open)
        })
        .from(projectSummaryDays)
        .where(eq(projectSummaryDays.project, portalProject));
      // Whether purge may delete the day's traces.
      const {
        rows: [{ purgeable }]
      } = await db.execute<{ purgeable: boolean }>(sql`
        SELECT ${traceDaysFinal(
          sql`${portalProject}::uuid`,
          sql`${'2026-09-30T10:00:00Z'}::timestamptz`,
          sql`'UTC'`
        )} AS purgeable
      `);
      return { ...row, purgeable };
    };
    const due = async () =>
      (
        await findDueDays(db as unknown as RollupDb, {
          since: DAY.date,
          project: portalProject
        })
      ).map((d) => d.date);
    assert.deepEqual(await dayState(), {
      final: true,
      acmeStale: false,
      openStale: false,
      purgeable: true
    });
    assert.deepEqual(await due(), []);

    await db
      .update(portalProjects)
      .set({ metadataFilter: { customer: 'globex' } })
      .where(eq(portalProjects.id, portal.acme));
    await db.execute(markPortalChange(portal.acme));
    // Still final for the project; purge waits for the rebuild.
    assert.deepEqual(await dayState(), {
      final: true,
      acmeStale: true,
      openStale: false,
      purgeable: false
    });
    assert.deepEqual(await due(), [DAY.date]);

    await rollupProjectDay(db as unknown as RollupDb, {
      ...DAY,
      project: portalProject,
      timezone: 'UTC'
    });
    assert.deepEqual(await dayState(), {
      final: true,
      acmeStale: false,
      openStale: false,
      purgeable: true
    });
    assert.deepEqual(await due(), []);
    // Rebuilt with the new filter (the acme trace was deleted above).
    assert.deepEqual(await rolledFor(portal.acme), [
      {
        totalTraces: 1,
        errorTraces: 1,
        warnTraces: 0,
        durations: [200],
        errorReasons: { Crash: 1 },
        spanCount: 1,
        warnReasons: {}
      }
    ]);
  });
});

describe('re-rolling a day', () => {
  let flagProject: string;
  let acme: string;
  const ids = {
    project: '',
    acme: '',
    otherDay: '',
    pending: '',
    nextDay: ''
  };
  const NEXT_DAY = {
    date: '2026-10-01',
    dayStart: new Date('2026-10-01T00:00:00Z'),
    dayEnd: new Date('2026-10-02T00:00:00Z')
  };

  const roll = (day = DAY) =>
    rollupProjectDay(db as unknown as RollupDb, {
      ...day,
      project: flagProject,
      timezone: 'UTC'
    });

  const addTrace = (customer: string, at = '2026-09-30T08:00:00Z') =>
    db.insert(traces).values({
      project: flagProject,
      name: 'invoice-extract',
      environment: 'production',
      metadata: { customer },
      durationMs: 100,
      dateCreated: new Date(at),
      dateExpires: new Date('2027-01-01T00:00:00Z')
    });

  async function flagged() {
    const rows = await db
      .select({ id: reports.id, changed: reports.dateFiguresChanged })
      .from(reports)
      .where(eq(reports.project, flagProject));
    const flaggedIds = new Set(
      rows.filter((r) => r.changed !== null).map((r) => r.id)
    );
    return Object.fromEntries(
      Object.entries(ids).map(([name, id]) => [name, flaggedIds.has(id)])
    );
  }

  beforeAll(async () => {
    [{ id: flagProject }] = await db
      .insert(projects)
      .values({ slug: 'flags', name: 'Flags', team })
      .returning({ id: projects.id });
    acme = await createPortal(db, {
      project: flagProject,
      team,
      // Unique in the team - the portals project above has an acme too.
      slug: 'acme-flags',
      metadataFilter: { customer: 'acme' }
    });
    const [template] = await db
      .insert(reportTemplates)
      .values({ project: flagProject, name: 'Daily' })
      .returning({ id: reportTemplates.id });
    await db
      .insert(reportTemplateVersions)
      .values({ template: template.id, version: 1, definition: {} });
    const report = async (
      period: { dayStart: Date; dayEnd: Date },
      opts: { portal?: string; status?: 'complete' | 'pending' } = {}
    ) =>
      (
        await db
          .insert(reports)
          .values({
            project: flagProject,
            template: template.id,
            templateVersion: 1,
            portal: opts.portal ?? null,
            status: opts.status ?? 'complete',
            scheduled: false,
            periodStart: period.dayStart,
            periodEnd: period.dayEnd,
            timezone: 'UTC',
            resolvedFilter: {},
            final: true
          })
          .returning({ id: reports.id })
      )[0].id;

    await addTrace('acme');
    await roll();
    ids.project = await report(DAY);
    ids.acme = await report(DAY, { portal: acme });
    ids.otherDay = await report({
      dayStart: new Date('2026-09-28T00:00:00Z'),
      dayEnd: new Date('2026-09-29T00:00:00Z')
    });
    ids.pending = await report(DAY, { status: 'pending' });
    ids.nextDay = await report(NEXT_DAY);
  });

  const none = {
    project: false,
    acme: false,
    otherDay: false,
    pending: false,
    nextDay: false
  };

  it("flags nothing when the day's figures didn't change", async () => {
    await roll();
    assert.deepEqual(await flagged(), none);
  });

  it('flags only the reports whose scope gained a run', async () => {
    // A run acme can't see: the project's figures change, acme's don't.
    await addTrace('globex');
    await roll();
    assert.deepEqual(await flagged(), { ...none, project: true });

    await addTrace('acme', '2026-09-30T09:00:00Z');
    await roll();
    assert.deepEqual(await flagged(), { ...none, project: true, acme: true });
  });

  it("doesn't flag reports over a day being rolled up for the first time", async () => {
    await addTrace('acme', '2026-10-01T08:00:00Z');
    await roll(NEXT_DAY);
    assert.equal((await flagged()).nextDay, false);
  });
});
