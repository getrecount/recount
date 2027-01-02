// Runs the SQL and TypeScript visibility rules over the same fixtures, so they
// can't drift.

import assert from 'node:assert/strict';
import { afterAll, beforeAll, describe, it } from 'vitest';
import { and, eq, sql } from 'drizzle-orm';

import {
  portalSeesTrace,
  portalSeesTraceData,
  portalTraceCondition,
  visibleSpanCondition,
  visibleSpanOrders,
  withSpanVisibility,
  type PortalTraceScope,
  spansForPortal
} from './spanVisibility';
import { spans, traces } from './schema';
import { insertTrace, testDatabase, type TestDb } from './testFixtures';

let close: () => Promise<void>;
let db: TestDb;
let project: string;
const ids: Record<string, string> = {};

const TRACES = [
  { key: 'a', name: 'quote', metadata: { Client: 'A', Region: 'NT' } },
  { key: 'b', name: 'quote', metadata: { Client: 'B' } },
  { key: 'none', name: 'quote', metadata: null },
  { key: 'refresh', name: 'refresh', metadata: null },
  { key: 'numeric', name: 'quote', metadata: { Client: 'A', Tier: 2 } }
];

const SCOPES: { label: string; scope: PortalTraceScope | null }[] = [
  { label: 'no portal', scope: null },
  { label: 'no filter', scope: { metadataFilter: null } },
  { label: 'empty filter', scope: { metadataFilter: {} } },
  { label: 'client A', scope: { metadataFilter: { Client: 'A' } } },
  {
    label: 'client A in NT',
    scope: { metadataFilter: { Client: 'A', Region: 'NT' } }
  },
  { label: 'tier 2', scope: { metadataFilter: { Tier: 2 } } },
  { label: 'tier "2"', scope: { metadataFilter: { Tier: '2' } } },
  {
    label: 'client B with refresh shared',
    scope: { metadataFilter: { Client: 'B' }, sharedWorkflows: ['refresh'] }
  },
  {
    label: 'shared but unfiltered',
    scope: { metadataFilter: null, sharedWorkflows: ['refresh'] }
  }
];

beforeAll(async () => {
  const setup = await testDatabase();
  db = setup.db;
  project = setup.project;
  close = () => setup.client.close();
  for (const t of TRACES) {
    ids[t.key] = await insertTrace(db, {
      project,
      name: t.name,
      metadata: t.metadata,
      dateCreated: new Date('2026-09-30T01:00:00Z'),
      spans: [
        { order: 0, type: 'group', name: 'group with public child' },
        { order: 1, parentOrder: 0, name: 'public child', public: true },
        { order: 2, type: 'group', name: 'group with private children' },
        { order: 3, parentOrder: 2, name: 'private child', public: false },
        { order: 4, name: 'private', public: false },
        { order: 5, name: 'public', public: true }
      ]
    });
  }
});

afterAll(async () => {
  await close();
});

describe('trace visibility parity', () => {
  for (const { label, scope } of SCOPES) {
    it(label, async () => {
      const rows = await db
        .select({ id: traces.id })
        .from(traces)
        .where(and(eq(traces.project, project), portalTraceCondition(scope)));
      const fromSql = new Set(rows.map((r) => r.id));
      const fromTs = new Set(
        TRACES.filter((t) => portalSeesTraceData(scope, t)).map(
          (t) => ids[t.key]
        )
      );
      assert.deepEqual(fromTs, fromSql);

      // The roll-up's form, with the filter and shared workflows as columns.
      if (scope) {
        const withColumns = await db
          .select({ id: traces.id })
          .from(traces)
          .where(
            and(
              eq(traces.project, project),
              portalSeesTrace(
                sql`${JSON.stringify(scope.metadataFilter ?? null)}::jsonb`,
                sql`${traces.metadata}`,
                sql`${sql.param([...(scope.sharedWorkflows ?? [])])}::text[]`,
                sql`${traces.name}`
              )
            )
          );
        assert.deepEqual(new Set(withColumns.map((r) => r.id)), fromSql);
      }
    });
  }
});

describe('span visibility parity', () => {
  it('agrees on which spans a portal sees', async () => {
    const rows = await db
      .select({ order: spans.order })
      .from(spans)
      .where(and(eq(spans.trace, ids.a), visibleSpanCondition()));
    const all = await db
      .select({
        order: spans.order,
        parentOrder: spans.parentOrder,
        type: spans.type,
        public: spans.public
      })
      .from(spans)
      .where(eq(spans.trace, ids.a));
    assert.deepEqual(visibleSpanOrders(all), new Set(rows.map((r) => r.order)));
    assert.deepEqual([...visibleSpanOrders(all)].sort(), [0, 1, 5]);
  });
});

describe('withSpanVisibility', () => {
  it('gives each span the visibility portals show it with, in place of public', () => {
    const traceSpans = [
      {
        order: 0,
        parentOrder: null,
        type: 'group',
        name: 'Shown group',
        public: false
      },
      {
        order: 1,
        parentOrder: 0,
        type: 'json',
        name: 'Portal step',
        public: true
      },
      {
        order: 2,
        parentOrder: null,
        type: 'group',
        name: 'Team group',
        public: false
      },
      {
        order: 3,
        parentOrder: 2,
        type: 'json',
        name: 'Team step',
        public: false
      }
    ];
    assert.deepEqual(withSpanVisibility(traceSpans), [
      {
        order: 0,
        parentOrder: null,
        type: 'group',
        name: 'Shown group',
        visibility: 'portal'
      },
      {
        order: 1,
        parentOrder: 0,
        type: 'json',
        name: 'Portal step',
        visibility: 'portal'
      },
      {
        order: 2,
        parentOrder: null,
        type: 'group',
        name: 'Team group',
        visibility: 'internal'
      },
      {
        order: 3,
        parentOrder: 2,
        type: 'json',
        name: 'Team step',
        visibility: 'internal'
      }
    ]);
  });
});

it('leaves alert keys out of what a portal is sent', () => {
  const sent = spansForPortal([
    {
      type: 'json',
      name: 'Check',
      alerts: [{ key: 'stock:globex', label: 'Out of date', level: 'warn' }]
    },
    { type: 'json', name: 'Quiet', alerts: null }
  ]);
  assert.deepEqual(
    sent.map((s) => s.alerts),
    [[{ label: 'Out of date', level: 'warn' }], null]
  );
});
