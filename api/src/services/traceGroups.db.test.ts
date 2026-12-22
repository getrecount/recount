// The live queries, against PGlite. What the rollups hold is tested in
// db/src/summaryReads.test.ts; here they're stubbed, and can't answer unless a
// test says otherwise.
import { beforeEach, describe, expect, test, vi } from 'vitest';
import * as schema from 'db';
import type { SummaryGroup } from 'db';

const rollups = vi.hoisted(() => ({
  readSummaryDays: vi.fn(),
  readSummaryGroups: vi.fn(),
  readSummaryGroupCounts: vi.fn()
}));
vi.mock('db', async (importOriginal) => ({
  ...(await importOriginal<typeof import('db')>()),
  ...rollups
}));
vi.mock('./database', async () =>
  (await import('@/test/database')).mockDatabase()
);

const { default: db } = await import('./database');
const { insertTrace } = await import('db/testFixtures');
const { seedProject } = await import('@/test/seed');
const {
  getTraceDailyStats,
  getTraceGroupRuns,
  getTraceGroups,
  getTraceGroupSummary,
  previousWindow
} = await import('./traceGroups');

// 16-22 Sep, inclusive; the previous window is 9-15 Sep.
const window = { from: '2026-09-16', to: '2026-09-22', timezone: 'UTC' };
const IN_WINDOW = new Date('2026-09-20T12:00:00Z');
const BEFORE_WINDOW = new Date('2026-09-10T12:00:00Z');
const FUTURE = new Date('2099-01-01T00:00:00Z');

const NAME = 'Fraud screening';
const group = { name: NAME, environment: null };
const everyPortalTrace = { metadataFilter: null };

const warn = (label: string) => [{ status: 'warn', label }];
const error = (label: string) => [{ status: 'error', label }];

let project: string;

beforeEach(async () => {
  for (const read of Object.values(rollups)) {
    read.mockReset();
    read.mockResolvedValue(null);
  }
  project = (await seedProject()).id;
});

type Run = Partial<Parameters<typeof insertTrace>[1]> & {
  alerts?: unknown;
  hiddenAlerts?: unknown;
};

// One run, with an alert on a span portals see and one on a span they don't.
function addRun({ alerts, hiddenAlerts, ...run }: Run = {}) {
  return insertTrace(db as never, {
    project,
    name: NAME,
    environment: null,
    dateCreated: IN_WINDOW,
    spans: [
      { order: 0, name: 'Shown', alerts },
      { order: 1, name: 'Hidden', alerts: hiddenAlerts, public: false }
    ],
    ...run
  });
}

// Runs told apart only by their metadata.
async function addRuns(metadata: Record<string, string>[]) {
  await db.insert(schema.traces).values(
    metadata.map((m) => ({
      project,
      name: NAME,
      metadata: m,
      dateCreated: IN_WINDOW,
      dateExpires: FUTURE
    }))
  );
}

describe('getTraceGroups', () => {
  test('groups runs by name and environment, latest first', async () => {
    await addRun({ durationMs: 10, alerts: error('Blocked') });
    await addRun({ durationMs: 20, alerts: warn('Referred') });
    const lastSeen = new Date('2026-09-21T09:00:00Z');
    await addRun({ durationMs: 30, dateCreated: lastSeen });
    await addRun({ environment: 'production' });

    const groups = await getTraceGroups(project, window);

    expect(groups).toMatchObject([
      {
        name: NAME,
        environment: null,
        total: 3,
        errorCount: 1,
        warnCount: 1,
        p50DurationMs: 20,
        lastSeen,
        lastStatus: 'ok'
      },
      { name: NAME, environment: 'production', total: 1 }
    ]);
  });

  test('counts a run with both kinds of alert as an error, for its reason', async () => {
    await addRun({ alerts: [...warn('Referred'), ...error('Blocked')] });
    const [found] = await getTraceGroups(project, window);
    expect(found).toMatchObject({
      errorCount: 1,
      warnCount: 0,
      topReason: 'Blocked',
      lastStatus: 'error'
    });
  });

  test('takes in whole days in the timezone, both ends included', async () => {
    const timezone = 'Australia/Sydney';
    // Midnight there is 14:00 UTC the day before.
    for (const at of ['2026-09-15T13:59:59Z', '2026-09-22T14:00:00Z']) {
      await addRun({ name: 'outside', dateCreated: new Date(at) });
    }
    for (const at of ['2026-09-15T14:00:00Z', '2026-09-22T13:59:59Z']) {
      await addRun({ name: 'inside', dateCreated: new Date(at) });
    }
    const groups = await getTraceGroups(project, { ...window, timezone });
    expect(groups.map((g) => [g.name, g.total])).toEqual([['inside', 2]]);
  });

  test('sets each beside the same group in the window before', async () => {
    await addRun();
    await addRun({ dateCreated: BEFORE_WINDOW, alerts: warn('Referred') });
    await addRun({ dateCreated: BEFORE_WINDOW });
    await addRun({ environment: 'production' });

    const groups = await getTraceGroups(project, window);
    const trends = new Map(groups.map((g) => [g.environment, g.trend]));
    expect(trends.get(null)).toEqual({ total: 2, errorCount: 0, warnCount: 1 });
    expect(trends.get('production')).toEqual({
      total: 0,
      errorCount: 0,
      warnCount: 0
    });
  });

  test("leaves a portal's hidden alerts out, in both windows", async () => {
    await addRun({ hiddenAlerts: error('Internal') });
    await addRun({
      dateCreated: BEFORE_WINDOW,
      hiddenAlerts: error('Internal')
    });

    const [team] = await getTraceGroups(project, window);
    expect(team).toMatchObject({
      errorCount: 1,
      topReason: 'Internal',
      trend: { errorCount: 1 }
    });
    const [portal] = await getTraceGroups(project, {
      ...window,
      portalUser: everyPortalTrace
    });
    expect(portal).toMatchObject({
      total: 1,
      errorCount: 0,
      topReason: null,
      lastStatus: 'ok',
      trend: { total: 1, errorCount: 0 }
    });
  });

  test('returns at most 200 groups', async () => {
    await db.insert(schema.traces).values(
      Array.from({ length: 201 }, (_, i) => ({
        project,
        name: `Run ${i}`,
        dateCreated: IN_WINDOW,
        dateExpires: FUTURE
      }))
    );
    expect(await getTraceGroups(project, window)).toHaveLength(200);
  });
});

describe('getTraceDailyStats', () => {
  test("counts runs and spans by the timezone's days", async () => {
    await addRun({ alerts: error('Blocked') });
    // 21 Sep in Sydney.
    await addRun({ dateCreated: new Date('2026-09-20T15:00:00Z') });
    const stats = await getTraceDailyStats(project, {
      ...window,
      timezone: 'Australia/Sydney'
    });
    expect(stats).toMatchObject([
      { date: '2026-09-20', total: 1, errorCount: 1, totalSpans: 2 },
      { date: '2026-09-21', total: 1, errorCount: 0, totalSpans: 2 }
    ]);
  });

  test('counts only what a portal can see', async () => {
    await addRun({
      metadata: { customer: 'ACME' },
      hiddenAlerts: error('Internal')
    });
    await addRun({ metadata: { customer: 'Globex' } });
    const stats = await getTraceDailyStats(project, {
      ...window,
      portalUser: { metadataFilter: { customer: 'ACME' } }
    });
    expect(stats).toMatchObject([{ total: 1, errorCount: 0, totalSpans: 1 }]);
  });
});

// No traces are added in these unless they're meant to be read, so any numbers
// are the rollups'.
describe('reading from the rollups', () => {
  const rolled: SummaryGroup = {
    name: NAME,
    environment: 'production',
    total: 14,
    errorCount: 2,
    warnCount: 0,
    topReason: 'reading differs from bill',
    p50DurationMs: 20,
    p95DurationMs: 30,
    lastSeen: IN_WINDOW,
    lastStatus: 'error'
  };

  test('groups and trends come from them when they can answer', async () => {
    rollups.readSummaryGroups.mockResolvedValue([rolled]);
    rollups.readSummaryGroupCounts.mockResolvedValue([
      { ...rolled, total: 3, errorCount: 1 }
    ]);

    expect(
      await getTraceGroups(project, { ...window, environment: 'production' })
    ).toEqual([
      { ...rolled, trend: { total: 3, errorCount: 1, warnCount: 0 } }
    ]);
    const scope = {
      project,
      portal: null,
      environment: 'production',
      group: undefined
    };
    expect(rollups.readSummaryGroups).toHaveBeenCalledWith(
      db,
      scope,
      window,
      200
    );
    expect(rollups.readSummaryGroupCounts).toHaveBeenCalledWith(
      db,
      scope,
      { from: '2026-09-09', to: '2026-09-15', timezone: 'UTC' },
      200
    );
  });

  test("a portal member's come from their portal's own", async () => {
    rollups.readSummaryDays.mockResolvedValue([]);
    await getTraceDailyStats(project, {
      ...window,
      portalUser: { metadataFilter: { customer: 'ACME' }, portal: 'portal-1' }
    });
    expect(rollups.readSummaryDays).toHaveBeenCalledWith(
      db,
      expect.objectContaining({ project, portal: 'portal-1' }),
      window
    );
  });

  test('traces are read when a metadata filter narrows them', async () => {
    rollups.readSummaryGroups.mockResolvedValue([rolled]);
    await addRuns([{ customer: 'ACME' }, { customer: 'Globex' }]);
    const groups = await getTraceGroups(project, {
      ...window,
      filters: { values: { customer: ['ACME'] }, match: 'all' }
    });
    expect(groups.map((g) => g.total)).toEqual([1]);
  });

  test("traces are read for only the window they can't answer", async () => {
    rollups.readSummaryGroups.mockResolvedValue([rolled]);
    await addRun({ environment: 'production' });
    await addRun({ environment: 'production', dateCreated: BEFORE_WINDOW });
    expect(await getTraceGroups(project, window)).toEqual([
      { ...rolled, trend: { total: 1, errorCount: 0, warnCount: 0 } }
    ]);
  });

  test("a group's daily breakdown comes from the same place as its row", async () => {
    const day = {
      date: '2026-09-22',
      total: 14,
      errorCount: 2,
      warnCount: 0,
      p50DurationMs: 20,
      p95DurationMs: 30
    };
    rollups.readSummaryGroups.mockResolvedValue([rolled]);
    rollups.readSummaryGroupCounts.mockResolvedValue([]);
    rollups.readSummaryDays.mockResolvedValue([{ ...day, totalSpans: 40 }]);

    const summary = await getTraceGroupSummary(project, {
      ...window,
      group: { name: NAME, environment: 'production' }
    });
    expect(summary.group?.total).toBe(14);
    expect(summary.daily).toEqual([day]);
  });
});

describe('getTraceGroupSummary', () => {
  const tags = async (
    scope: Partial<Parameters<typeof getTraceGroupSummary>[1]> = {}
  ) =>
    (await getTraceGroupSummary(project, { ...window, group, ...scope })).tags;
  const keys = async (scope?: Parameters<typeof tags>[0]) =>
    (await tags(scope)).map((t) => t.key).sort();
  const runs = (
    count: number,
    metadata: (i: number) => Record<string, string>
  ) => addRuns(Array.from({ length: count }, (_, i) => metadata(i)));

  test('covers only that group, and adds up to its row', async () => {
    await addRun({ alerts: error('Blocked') });
    await addRun({ dateCreated: new Date('2026-09-21T12:00:00Z') });
    await addRun({ environment: 'production' });
    await addRun({ name: 'Another' });

    const summary = await getTraceGroupSummary(project, { ...window, group });
    expect(summary.group).toMatchObject({ total: 2, errorCount: 1 });
    expect(summary.daily).toMatchObject([
      { date: '2026-09-20', total: 1, errorCount: 1 },
      { date: '2026-09-21', total: 1, errorCount: 0 }
    ]);
  });

  test("doesn't let on about a portal's hidden alerts", async () => {
    await addRun({ hiddenAlerts: error('Internal') });
    const summary = await getTraceGroupSummary(project, {
      ...window,
      group,
      portalUser: everyPortalTrace
    });
    expect(summary.group).toMatchObject({ errorCount: 0, topReason: null });
    expect(summary.daily).toMatchObject([{ total: 1, errorCount: 0 }]);
  });

  test('has no group once every run has gone', async () => {
    expect(await getTraceGroupSummary(project, { ...window, group })).toEqual({
      group: null,
      daily: [],
      tags: []
    });
  });

  test("gives each metadata key's three most common values", async () => {
    await runs(10, (i) => ({
      country: ['AU', 'AU', 'AU', 'AU', 'NZ', 'NZ', 'NZ', 'US', 'US', 'UK'][i],
      ...(i < 4 && { merchant: 'electronics' })
    }));
    expect(await tags()).toEqual([
      {
        key: 'country',
        total: 10,
        distinct: 4,
        values: [
          { value: 'AU', count: 4 },
          { value: 'NZ', count: 3 },
          { value: 'US', count: 2 }
        ]
      },
      {
        key: 'merchant',
        total: 4,
        distinct: 1,
        values: [{ value: 'electronics', count: 4 }]
      }
    ]);
  });

  test('drops keys a filter or the portal holds to one value', async () => {
    await runs(4, (i) => ({
      customer: i < 2 ? 'ACME' : 'Globex',
      region: 'apac',
      country: 'AU'
    }));
    const portalUser = { metadataFilter: { region: 'apac' } };

    expect(
      await keys({
        portalUser,
        filters: { values: { customer: ['ACME'] }, match: 'all' }
      })
    ).toEqual(['country']);
    // Any of several values, or any of several keys, still leaves them to differ.
    expect(
      await keys({
        portalUser,
        filters: { values: { customer: ['ACME', 'Globex'] }, match: 'all' }
      })
    ).toEqual(['country', 'customer']);
    expect(
      await keys({
        portalUser,
        filters: {
          values: { customer: ['ACME'], country: ['AU'] },
          match: 'any'
        }
      })
    ).toEqual(['country', 'customer']);
  });

  test('drops keys whose values hardly repeat', async () => {
    await runs(80, (i) => ({
      // Never the same twice.
      transaction: `TXN-${i}`,
      // Its most common value is on 6 of 80 runs.
      amount: i < 6 ? '4500' : `${i}`,
      // Many values, but one common enough to be worth a bar.
      merchant: i < 30 ? 'acme' : `m-${i}`,
      // A handful of values, however even.
      tier: `${i % 10}`,
      // One run's value can't repeat, but is still worth showing.
      ...(i === 0 && { retry: 'true' })
    }));
    expect(await keys()).toEqual(['merchant', 'retry', 'tier']);
  });

  test('shows up to six keys, not counting ones it dropped', async () => {
    await runs(10, (i) => ({
      // Sorts first, so it would take one of the six.
      _id: `${i}`,
      ...Object.fromEntries(
        Array.from({ length: 8 }, (_, k) => [`key${k}`, i < 6 ? 'a' : 'b'])
      )
    }));
    expect(await keys()).toEqual([
      'key0',
      'key1',
      'key2',
      'key3',
      'key4',
      'key5'
    ]);
  });
});

describe('getTraceGroupRuns', () => {
  const list = (
    params: Partial<Parameters<typeof getTraceGroupRuns>[1]> = {}
  ) =>
    getTraceGroupRuns(project, {
      ...window,
      group,
      page: 1,
      pageSize: 20,
      ...params
    });

  test('pages through its runs, latest first', async () => {
    const ids: string[] = [];
    for (let i = 0; i < 3; i++) {
      ids.unshift(
        await addRun({ dateCreated: new Date(IN_WINDOW.getTime() + i * 1000) })
      );
    }
    await addRun({ name: 'Another' });

    const first = await list({ pageSize: 2 });
    const second = await list({ pageSize: 2, page: 2 });
    expect(first.total).toBe(3);
    expect(first.data.map((r) => r.id)).toEqual(ids.slice(0, 2));
    expect(second.data.map((r) => r.id)).toEqual(ids.slice(2));
    expect(await list({ page: 9 })).toEqual({ data: [], total: 3 });
  });

  test("gives each run's worst alert, and none for passed checks", async () => {
    const failed = await addRun({
      alerts: [...warn('Referred'), ...error('Blocked')]
    });
    const warned = await addRun({ alerts: warn('Referred') });
    const passed = await addRun({ alerts: [{ status: 'ok', label: 'Fine' }] });
    const plain = await addRun();

    const { data } = await list();
    expect(
      Object.fromEntries(data.map((r) => [r.id, [r.alertStatus, r.reason]]))
    ).toEqual({
      [failed]: ['error', 'Blocked'],
      [warned]: ['warn', 'Referred'],
      [passed]: [null, null],
      [plain]: [null, null]
    });
  });

  test('narrows to failed runs, or to ones that only warned', async () => {
    const failed = await addRun({
      alerts: [...warn('Referred'), ...error('Blocked')]
    });
    const warned = await addRun({ alerts: warn('Referred') });
    await addRun();
    const ids = async (status: 'error' | 'warn') =>
      (await list({ status })).data.map((r) => r.id);
    expect(await ids('error')).toEqual([failed]);
    expect(await ids('warn')).toEqual([warned]);
  });

  test('goes by the alerts a portal can see', async () => {
    const id = await addRun({
      alerts: warn('Referred'),
      hiddenAlerts: error('Internal')
    });
    const portalUser = everyPortalTrace;
    expect((await list()).data).toMatchObject([
      { id, alertStatus: 'error', reason: 'Internal' }
    ]);
    // A warning to the portal, though a failure to the team.
    expect((await list({ portalUser })).data).toMatchObject([
      { id, alertStatus: 'warn', reason: 'Referred' }
    ]);
    expect((await list({ portalUser, status: 'warn' })).total).toBe(1);
    expect((await list({ portalUser, status: 'error' })).total).toBe(0);
  });
});

describe('previousWindow', () => {
  test('is as many days again, ending the day before', () => {
    expect(previousWindow(window)).toEqual({
      from: '2026-09-09',
      to: '2026-09-15',
      timezone: 'UTC'
    });
  });

  // Whole calendar days, so a DST change can't shift edges off midnight.
  test('counts days, not hours, across a daylight-saving change', () => {
    expect(
      previousWindow({
        from: '2026-09-28',
        to: '2026-10-04',
        timezone: 'Australia/Sydney'
      })
    ).toEqual({
      from: '2026-09-21',
      to: '2026-09-27',
      timezone: 'Australia/Sydney'
    });
  });

  test('handles a single day and month ends', () => {
    expect(
      previousWindow({ from: '2026-10-01', to: '2026-10-01', timezone: 'UTC' })
    ).toEqual({ from: '2026-09-30', to: '2026-09-30', timezone: 'UTC' });
  });
});
