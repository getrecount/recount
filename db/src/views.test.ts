// compileView against records written by the real roll-up.

import assert from 'node:assert/strict';
import { afterAll, beforeAll, describe, it } from 'vitest';
import { sql, type SQL } from 'drizzle-orm';

import {
  extractRecords,
  loadRecordSets,
  type ExtractedRecord,
  type LoadedRecordSet
} from './records';
import { rollupProjectDay } from './rollups';
import {
  compileView,
  countRecords,
  fitViewToScope,
  readRecordPage,
  recordMatchesFilters,
  streamRecords,
  viewProblems,
  viewQuery,
  type View,
  type ViewScope
} from './views';
import {
  comparisonSpans,
  createRecordSet,
  insertTrace,
  QUOTED_PLANS,
  testDatabase,
  type TestDb
} from './testFixtures';

type RollupDb = Parameters<typeof rollupProjectDay>[0];

let close: () => Promise<void>;
let db: TestDb;
let project: string;
let set: LoadedRecordSet;
const today = { date: '2026-10-01' };

const ALL: ViewRange = { start: '2026-09-01', end: '2026-09-30' };
type ViewRange = { start: string; end: string };

beforeAll(async () => {
  const setup = await testDatabase();
  db = setup.db;
  project = setup.project;
  close = () => setup.client.close();
  const definition = {
    ...QUOTED_PLANS,
    fields: QUOTED_PLANS.fields
      .map((f) =>
        // The client's own name is for the team only.
        f.key === 'client'
          ? { ...f, portals: ['00000000-0000-0000-0000-00000000000a'] }
          : f
      )
      .concat({
        key: 'quoted_at',
        label: 'Quoted at',
        description: '',
        group: 'output',
        type: 'datetime',
        sortable: true,
        source: { kind: 'builtin', field: 'time' }
      })
  };
  await createRecordSet(db, project, 'Quoted plans', definition);
  // Three comparisons: two for NORTHWIND, one for another client.
  const comparisons = [
    {
      id: 'c1',
      client: 'NORTHWIND',
      hour: 1,
      plans: [
        ['A1', 'Initech', '$100.00'],
        ['O1', 'Globex', '$300.00']
      ]
    },
    {
      id: 'c2',
      client: 'NORTHWIND',
      hour: 2,
      plans: [['A2', 'Initech', '$200.00']]
    },
    {
      id: 'c3',
      client: 'OTHER',
      hour: 3,
      plans: [['E3', 'Umbrella', '$50.00']]
    }
  ] as const;
  for (const c of comparisons) {
    await insertTrace(db, {
      project,
      metadata: { 'Quote ID': c.id, Client: c.client },
      dateCreated: new Date(`2026-09-30T0${c.hour}:00:00Z`),
      spans: comparisonSpans(
        c.plans.map(([id, retailer, cost]) => ({
          id,
          retailer,
          cost,
          // Globex's plan is hidden from portals.
          public: retailer !== 'Globex',
          alert: retailer === 'Umbrella' ? 'Stale plan' : undefined
        }))
      )
    });
  }
  // A refresh job that serves every client: no client key.
  await insertTrace(db, {
    project,
    name: 'Postcode comparison',
    environment: 'refresh',
    metadata: null,
    dateCreated: new Date('2026-09-30T04:00:00Z'),
    spans: comparisonSpans([{ id: 'R1', retailer: 'Initech', cost: '$10.00' }])
  });
  await rollupProjectDay(db as unknown as RollupDb, {
    project,
    date: '2026-09-30',
    dayStart: new Date('2026-09-30T00:00:00Z'),
    dayEnd: new Date('2026-10-01T00:00:00Z'),
    timezone: 'UTC'
  });
  [set] = await loadRecordSets(db as unknown as RollupDb, project);
});

afterAll(async () => {
  await close();
});

const view = (overrides: Partial<View> = {}): View => ({
  recordSet: set.id,
  columns: [{ field: 'plan_id' }, { field: 'annual_cost' }],
  filters: [],
  sort: [],
  ...overrides
});
const teamScope = (): ViewScope => ({ project, portal: null });
const portalScope = (sharedWorkflows: string[] = []): ViewScope => ({
  project,
  portal: {
    id: '00000000-0000-0000-0000-0000000000bb',
    metadataFilter: { Client: 'NORTHWIND' },
    sharedWorkflows
  }
});

async function planIds(
  v: View,
  scope: ViewScope,
  range: ViewRange | null = ALL
) {
  const page = await readRecordPage(
    db as unknown as RollupDb,
    compileView(v, set, scope, range),
    { limit: 100 }
  );
  return page.rows.map((r) => r.values.plan_id);
}

describe('compileView for the team', () => {
  it('reads every record, newest first by default', async () => {
    assert.deepEqual(await planIds(view(), teamScope()), [
      'R1',
      'E3',
      'A2',
      'A1',
      'O1'
    ]);
  });

  it('filters by field values, compared by type', async () => {
    const ids = (filters: View['filters']) =>
      planIds(view({ filters }), teamScope());
    assert.deepEqual(
      await ids([{ field: 'annual_cost', op: 'gt', value: 150 }]),
      ['A2', 'O1']
    );
    assert.deepEqual(
      await ids([{ field: 'annual_cost', op: 'between', value: [50, 100] }]),
      ['E3', 'A1']
    );
    assert.deepEqual(
      await ids([{ field: 'comparison_id', op: 'is', value: 'c1' }]),
      ['A1', 'O1']
    );
    assert.deepEqual(
      await ids([{ field: 'comparison_id', op: 'in', value: ['c2', 'c3'] }]),
      ['E3', 'A2']
    );
    assert.deepEqual(
      await ids([{ field: 'alerts', op: 'contains', value: 'stale' }]),
      ['E3']
    );
    assert.deepEqual(await ids([{ field: 'client', op: 'is_empty' }]), ['R1']);
    assert.deepEqual(
      await ids([{ field: 'environment', op: 'is', value: 'refresh' }]),
      ['R1']
    );
    assert.deepEqual(
      await ids([{ field: 'status', op: 'is', value: 'warn' }]),
      ['E3']
    );
  });

  it("reads only its own project's records, in its record set", async () => {
    const read = () =>
      Promise.all(
        [teamScope(), portalScope()].map(async (scope) => [
          await planIds(view(), scope),
          await countRecords(
            db as unknown as RollupDb,
            compileView(view(), set, scope, ALL),
            100
          )
        ])
      );
    const before = await read();
    assert.equal(before[0][1], 5);
    // Copies under another set and another project (with this set's ID), kept
    // out by the project alone.
    const otherSet = await createRecordSet(db, project, 'Other', QUOTED_PLANS);
    const { rows } = await db.execute<{ id: string }>(sql`
      INSERT INTO projects (slug, name, team, timezone)
      SELECT 'other', 'Other', team, timezone FROM projects
      WHERE id = ${project}
      RETURNING id`);
    const otherProject = rows[0].id;
    for (const [copyProject, copySet] of [
      [project, otherSet],
      [otherProject, set.id]
    ]) {
      await db.execute(sql`
        INSERT INTO trace_records (project, record_set, record_set_version,
          trace, child_order, item, date, date_created, name, environment,
          status, metadata, "values", problems, alerts, private_fields,
          child_public)
        SELECT ${copyProject}, ${copySet}, record_set_version,
          gen_random_uuid(), child_order, item, date, date_created, name,
          environment, status, metadata, "values", problems, alerts,
          private_fields, child_public
        FROM trace_records WHERE record_set = ${set.id}`);
    }
    try {
      assert.deepEqual(await read(), before);
    } finally {
      await db.execute(
        sql`DELETE FROM trace_records WHERE record_set = ${otherSet} OR project = ${otherProject}`
      );
    }
  });

  it('only reads the dates asked for', async () => {
    assert.deepEqual(
      await planIds(view(), teamScope(), {
        start: '2026-09-01',
        end: '2026-09-29'
      }),
      []
    );
  });

  it('sorts by a sortable field, with a stable tiebreak', async () => {
    assert.deepEqual(
      await planIds(
        view({ sort: [{ field: 'annual_cost', dir: 'asc' }] }),
        teamScope()
      ),
      ['R1', 'E3', 'A1', 'A2', 'O1']
    );
  });
});

describe('compileView for a portal', () => {
  it("shows only the portal's traces, children and fields", async () => {
    const page = await readRecordPage(
      db as unknown as RollupDb,
      compileView(view(), set, portalScope(), ALL),
      { limit: 100 }
    );
    // OTHER's comparison, Globex's hidden plan and the refresh job are out.
    assert.deepEqual(
      page.rows.map((r) => r.values.plan_id),
      ['A2', 'A1']
    );
    // The client field is allowlisted to another portal.
    assert.equal('client' in page.rows[0].values, false);
    assert.equal(page.rows[0].values.comparison_id, 'c2');
  });

  it('sees a shared workflow whatever its filter says', async () => {
    assert.deepEqual(
      await planIds(
        view({
          filters: [{ field: 'environment', op: 'is', value: 'refresh' }]
        }),
        portalScope(['Postcode comparison'])
      ),
      ['R1']
    );
  });

  it("refuses views that use fields the portal can't see", () => {
    assert.deepEqual(
      viewProblems(
        view({
          columns: [{ field: 'client' }],
          filters: [{ field: 'nope', op: 'is', value: 'x' }]
        }),
        set,
        portalScope()
      ),
      [
        'A column uses "client", which isn\'t available in this portal.',
        'A filter uses "nope", which isn\'t a field of this record set.'
      ]
    );
    assert.match(
      viewProblems(
        view({
          sort: [
            { field: 'comparison_id', dir: 'asc' },
            { field: 'postcode', dir: 'asc' }
          ]
        }),
        set,
        teamScope()
      ).join(' '),
      /Sorting by "postcode" isn't available/
    );
  });

  it("refuses filter values that don't read as the field's type", () => {
    const problems = (filters: View['filters']) =>
      viewProblems(view({ filters }), set, teamScope());
    assert.deepEqual(
      problems([
        { field: 'annual_cost', op: 'is', value: 'abc' },
        { field: 'quoted_at', op: 'between', value: ['x', '2026-09-30'] },
        { field: 'date', op: 'gt', value: '30/09/2026' },
        { field: 'date', op: 'is', value: '2026-02-30' },
        { field: 'quoted_at', op: 'gt', value: '2026-09-30T25:00:00Z' }
      ]),
      [
        'The filter on "annual_cost" needs a number, not "abc".',
        'The filter on "quoted_at" needs a date and time, not "x".',
        'The filter on "date" needs a date (YYYY-MM-DD), not "30/09/2026".',
        'The filter on "date" needs a date (YYYY-MM-DD), not "2026-02-30".',
        'The filter on "quoted_at" needs a date and time, not "2026-09-30T25:00:00Z".'
      ]
    );
    assert.deepEqual(
      problems([
        { field: 'annual_cost', op: 'gt', value: '50.5' },
        { field: 'annual_cost', op: 'in', value: ['1', '2e3'] },
        { field: 'quoted_at', op: 'lt', value: '2026-09-30T01:00:00Z' },
        { field: 'date', op: 'is', value: '2026-09-30' },
        { field: 'client', op: 'is', value: 'anything' }
      ]),
      []
    );
  });
});

describe('fitViewToScope', () => {
  it('drops what the portal can no longer use, and says why', () => {
    const fitted = fitViewToScope(
      view({
        columns: [{ field: 'plan_id' }, { field: 'client' }, { field: 'gone' }],
        filters: [
          { field: 'client', op: 'is', value: 'NORTHWIND' },
          { field: 'annual_cost', op: 'gt', value: 50 }
        ],
        sort: [
          { field: 'postcode', dir: 'asc' },
          { field: 'annual_cost', dir: 'desc' }
        ]
      }),
      set,
      portalScope()
    );
    assert.deepEqual(fitted.view.columns, [{ field: 'plan_id' }]);
    assert.deepEqual(fitted.view.filters, [
      { field: 'annual_cost', op: 'gt', value: 50 }
    ]);
    assert.deepEqual(fitted.view.sort, [{ field: 'annual_cost', dir: 'desc' }]);
    assert.deepEqual(fitted.hidden, [
      { field: 'client', reason: 'restricted' },
      { field: 'gone', reason: 'removed' },
      { field: 'postcode', reason: 'not_sortable' }
    ]);
    assert.deepEqual(viewProblems(fitted.view, set, portalScope()), []);
  });

  it('leaves a view the scope can use alone', () => {
    const v = view({ columns: [{ field: 'client' }] });
    assert.deepEqual(fitViewToScope(v, set, teamScope()), {
      view: v,
      hidden: []
    });
  });

  it('keeps a column when every one is dropped', () => {
    const fitted = fitViewToScope(
      view({ columns: [{ field: 'client' }] }),
      set,
      portalScope()
    );
    assert.deepEqual(fitted.view.columns, [{ field: 'workflow' }]);
  });
});

describe('paging and counting', () => {
  it('pages through every record exactly once, in order', async () => {
    const compiled = compileView(
      view({ sort: [{ field: 'annual_cost', dir: 'desc' }] }),
      set,
      teamScope(),
      ALL
    );
    const seen: unknown[] = [];
    let cursor: string | null = null;
    for (let i = 0; i < 10; i++) {
      const page = await readRecordPage(db as unknown as RollupDb, compiled, {
        limit: 2,
        after: cursor
      });
      seen.push(...page.rows.map((r) => r.values.plan_id));
      cursor = page.next;
      if (!cursor) {
        break;
      }
    }
    assert.deepEqual(seen, ['O1', 'A2', 'A1', 'E3', 'R1']);
    const streamed: unknown[] = [];
    const batches: number[] = [];
    await db.transaction(async (tx) => {
      for await (const batch of streamRecords(
        tx as unknown as RollupDb,
        compiled,
        2
      )) {
        batches.push(batch.length);
        streamed.push(...batch.map((r) => r.values.plan_id));
      }
    });
    assert.deepEqual(streamed, seen);
    assert.deepEqual(batches, [2, 2, 1]);
  });

  it('pages through empty values last, whichever way a field sorts', async () => {
    // A1's cost reads as empty, as one left from before a type change.
    const { rows } = await db.execute<{ cost: string }>(sql`
      SELECT "values"->>'annual_cost' AS cost FROM trace_records
      WHERE "values"->>'plan_id' = 'A1'`);
    const original = rows[0].cost;
    await db.execute(sql`
      UPDATE trace_records SET "values" = jsonb_set("values", '{annual_cost}', '"see notes"')
      WHERE "values"->>'plan_id' = 'A1'`);
    try {
      for (const [dir, expected] of [
        ['desc', ['O1', 'A2', 'E3', 'R1', 'A1']],
        ['asc', ['R1', 'E3', 'A2', 'O1', 'A1']]
      ] as const) {
        const compiled = compileView(
          view({ sort: [{ field: 'annual_cost', dir }] }),
          set,
          teamScope(),
          ALL
        );
        const seen: unknown[] = [];
        let cursor: string | null = null;
        do {
          const page = await readRecordPage(
            db as unknown as RollupDb,
            compiled,
            { limit: 1, after: cursor }
          );
          seen.push(...page.rows.map((r) => r.values.plan_id));
          cursor = page.next;
        } while (cursor && seen.length < 10);
        assert.deepEqual(seen, expected, dir);
      }
    } finally {
      await db.execute(sql`
        UPDATE trace_records SET "values" = jsonb_set("values", '{annual_cost}', to_jsonb(${original}::text))
        WHERE "values"->>'plan_id' = 'A1'`);
    }
  });

  it('pages through a datetime field sort', async () => {
    const compiled = compileView(
      view({ sort: [{ field: 'quoted_at', dir: 'asc' }] }),
      set,
      teamScope(),
      ALL
    );
    const seen: unknown[] = [];
    let cursor: string | null = null;
    for (let i = 0; i < 10; i++) {
      const page = await readRecordPage(db as unknown as RollupDb, compiled, {
        limit: 2,
        after: cursor
      });
      seen.push(...page.rows.map((r) => r.values.plan_id));
      cursor = page.next;
      if (!cursor) {
        break;
      }
    }
    assert.deepEqual(seen, ['A1', 'O1', 'A2', 'E3', 'R1']);
  });

  it('finds a trace by its ID through the trace index', async () => {
    const all = await readRecordPage(
      db as unknown as RollupDb,
      compileView(view(), set, teamScope(), ALL),
      { limit: 100 }
    );
    const trace = all.rows.find((r) => r.values.plan_id === 'A1')!.trace;
    const byTrace = (value: string) =>
      compileView(
        view({ filters: [{ field: 'trace', op: 'is', value }] }),
        set,
        teamScope(),
        null
      );
    const found = await readRecordPage(
      db as unknown as RollupDb,
      byTrace(trace),
      { limit: 100 }
    );
    assert.deepEqual(found.rows.map((r) => r.values.plan_id).sort(), [
      'A1',
      'O1'
    ]);
    const none = await readRecordPage(
      db as unknown as RollupDb,
      byTrace('not-a-uuid'),
      { limit: 100 }
    );
    assert.deepEqual(none.rows, []);
  });

  it('reads a value left from before a type change as empty', async () => {
    // Like a field changed from text to money, before its rebuild.
    const { rows } = await db.execute<{ cost: string }>(sql`
      SELECT "values"->>'annual_cost' AS cost FROM trace_records
      WHERE "values"->>'plan_id' = 'A1'`);
    const original = rows[0].cost;
    await db.execute(sql`
      UPDATE trace_records SET "values" = jsonb_set("values", '{annual_cost}', '"see notes"')
      WHERE "values"->>'plan_id' = 'A1'`);
    try {
      const read = (overrides: Partial<View>) =>
        readRecordPage(
          db as unknown as RollupDb,
          compileView(view(overrides), set, teamScope(), ALL),
          { limit: 100 }
        );
      const sorted = await read({
        sort: [{ field: 'annual_cost', dir: 'asc' }]
      });
      assert.equal(sorted.rows.at(-1)?.values.plan_id, 'A1');
      const filtered = await read({
        filters: [{ field: 'annual_cost', op: 'gt', value: '0' }]
      });
      assert.equal(
        filtered.rows.some((r) => r.values.plan_id === 'A1'),
        false
      );
    } finally {
      // Put back as it was, for the tests after this one.
      await db.execute(sql`
        UPDATE trace_records SET "values" = jsonb_set("values", '{annual_cost}', to_jsonb(${original}::text))
        WHERE "values"->>'plan_id' = 'A1'`);
    }
  });

  it('counts exactly up to the cap', async () => {
    const compiled = compileView(view(), set, teamScope(), ALL);
    assert.equal(
      await countRecords(db as unknown as RollupDb, compiled, 100),
      5
    );
    assert.equal(
      await countRecords(db as unknown as RollupDb, compiled, 3),
      null
    );
  });

  it('refuses a cursor that was tampered with', async () => {
    const compiled = compileView(view(), set, teamScope(), ALL);
    await assert.rejects(
      readRecordPage(db as unknown as RollupDb, compiled, {
        limit: 2,
        after: 'bm9wZQ'
      }),
      /Bad cursor/
    );
  });

  it('refuses a cursor made for another sort', async () => {
    const byCost = await readRecordPage(
      db as unknown as RollupDb,
      compileView(
        view({ sort: [{ field: 'annual_cost', dir: 'desc' }] }),
        set,
        teamScope(),
        ALL
      ),
      { limit: 1 }
    );
    // As many keys, but a cost where a time belongs.
    await assert.rejects(
      readRecordPage(
        db as unknown as RollupDb,
        compileView(
          view({ sort: [{ field: 'time', dir: 'desc' }] }),
          set,
          teamScope(),
          ALL
        ),
        { limit: 1, after: byCost.next }
      ),
      /Bad cursor/
    );
  });
});

describe('live rows', () => {
  it('merges days not rolled up yet, marked live', async () => {
    await insertTrace(db, {
      project,
      metadata: { 'Quote ID': 'c9', Client: 'NORTHWIND' },
      dateCreated: new Date('2026-10-01T02:00:00Z'),
      spans: comparisonSpans([
        { id: 'L1', retailer: 'Initech', cost: '$1.00' },
        { id: 'L3', retailer: 'Globex', cost: '$3.00', public: false }
      ])
    });
    // Another client's run: never the portal's.
    await insertTrace(db, {
      project,
      metadata: { 'Quote ID': 'c8', Client: 'OTHER' },
      dateCreated: new Date('2026-10-01T03:00:00Z'),
      spans: comparisonSpans([{ id: 'L2', retailer: 'Initech', cost: '$2.00' }])
    });
    const live = [];
    for await (const batch of extractRecords(db as unknown as RollupDb, set, {
      project,
      date: today.date,
      from: new Date('2026-10-01T00:00:00Z'),
      to: new Date('2026-10-02T00:00:00Z'),
      timezone: 'UTC'
    })) {
      live.push(...batch);
    }
    const page = await readRecordPage(
      db as unknown as RollupDb,
      compileView(
        view(),
        set,
        portalScope(),
        { start: '2026-09-01', end: '2026-10-01' },
        { live }
      ),
      { limit: 100 }
    );
    assert.deepEqual(
      page.rows.map((r) => [r.values.plan_id, r.live]),
      [
        ['L1', true],
        ['A2', false],
        ['A1', false]
      ]
    );
  });
});

describe('reading a page', () => {
  it('reads newest first from the index, merged with live rows, never sorting every record', async () => {
    // Enough records that sorting them all costs more than reading in order.
    await db.execute(sql`
      INSERT INTO trace_records (project, record_set, record_set_version, trace,
        child_order, item, date, date_created, name, environment, status,
        metadata, "values", problems, alerts, private_fields, child_public)
      SELECT project, record_set, record_set_version, gen_random_uuid(),
        child_order, item, date, date_created - g * interval '1 second', name,
        environment, status, metadata, "values" || '{"bulk": true}', problems,
        alerts, private_fields, child_public
      FROM trace_records, generate_series(1, 2000) g
      WHERE record_set = ${set.id}`);
    await db.execute(sql`ANALYZE trace_records`);
    // A run on a day not rolled up yet, read live.
    await insertTrace(db, {
      project,
      metadata: { 'Quote ID': 'c10', Client: 'NORTHWIND' },
      dateCreated: new Date('2026-10-01T05:00:00Z'),
      spans: comparisonSpans([{ id: 'L4', retailer: 'Initech', cost: '$4.00' }])
    });
    try {
      const live: ExtractedRecord[] = [];
      for await (const batch of extractRecords(db as unknown as RollupDb, set, {
        project,
        date: today.date,
        from: new Date('2026-10-01T00:00:00Z'),
        to: new Date('2026-10-02T00:00:00Z'),
        timezone: 'UTC'
      })) {
        live.push(...batch);
      }
      const range = { start: '2026-09-01', end: '2026-10-01' };
      const plan = async (scope: ViewScope, withLive: boolean) => {
        const compiled = compileView(view(), set, scope, range, {
          live: withLive ? live : []
        });
        const first = await readRecordPage(
          db as unknown as RollupDb,
          compiled,
          { limit: 50 }
        );
        const explain = async (extra: SQL[]) => {
          const { rows } = await db.execute<{ 'QUERY PLAN': string }>(sql`
            EXPLAIN (COSTS OFF) ${viewQuery(compiled, extra)}
            ORDER BY ${compiled.orderBy} LIMIT 51`);
          return rows.map((r) => r['QUERY PLAN']).join('\n');
        };
        return {
          first: await explain([]),
          next: await explain([compiled.after(first.next!)])
        };
      };
      const fromIndex = /Index Scan using \S*date_created\S* on trace_records/;
      // The only Sort node allowed is the live rows' own (x), merged in.
      const sortsAll =
        /(^|\n)\s*(->\s+)?Sort\n\s+Sort Key: (?!x\.)\S*date_created/;
      for (const scope of [teamScope(), portalScope()]) {
        for (const withLive of [false, true]) {
          const { first, next } = await plan(scope, withLive);
          for (const text of [first, next]) {
            assert.match(text, fromIndex);
            assert.doesNotMatch(text, sortsAll);
            if (withLive) {
              assert.match(text, /Merge Append/);
            }
          }
          // A later page starts from its cursor in the index.
          assert.match(next, /Index Cond: .*date_created <=/);
        }
      }
    } finally {
      await db.execute(sql`DELETE FROM trace_records WHERE "values" ? 'bulk'`);
    }
  });
});

describe('recordMatchesFilters', () => {
  it('matches a trace ID in any case, as compileView does', () => {
    const record = {
      trace: 'abcdef12-0000-4000-8000-000000000001',
      dateCreated: '2026-09-30T03:00:00.000Z',
      date: '2026-09-30',
      name: 'Postcode comparison',
      environment: null,
      status: null,
      values: {},
      problems: null
    };
    const matches = (value: string) =>
      recordMatchesFilters(
        [{ field: 'trace', op: 'is', value }],
        { definition: QUOTED_PLANS },
        record
      );
    assert.equal(matches('ABCDEF12-0000-4000-8000-000000000001'), true);
    assert.equal(matches(record.trace), true);
    assert.equal(matches('abcdef12'), false);
  });
});
