// Record extraction through the real roll-up, against migrated PGlite.

import assert from 'node:assert/strict';
import { afterAll, beforeAll, beforeEach, describe, it } from 'vitest';
import { asc, eq, sql } from 'drizzle-orm';

import {
  changesExtraction,
  dropRecordPartitionsBefore,
  ensureRecordPartitions,
  extractionDay,
  extractRecords,
  fieldExpression,
  fieldIndexName,
  markRecordSetChange,
  patternRisk,
  countDayTraces,
  dayTraceIds,
  latestDayTraceIds,
  liveDays,
  liveRecordsFor,
  loadRecordSets,
  unrolledDays,
  purgeDeletedRecordSets,
  purgeExpiredRecords,
  readCalculationValue,
  readPointer,
  readTableCell,
  textAfterLabel,
  recordSetProblems,
  runRecordRebuilds,
  syncFieldIndexes,
  type RecordSetDefinition
} from './records';
import { evaluateCalculation, type Calculation } from 'calc';

import { forgetTraceInRollups, rollupProjectDay } from './rollups';
import {
  portals,
  projectSummaryDays,
  projects,
  teamEntitlements,
  recordSets,
  recordSetVersions,
  reports,
  reportTemplates,
  reportTemplateVersions,
  traceArchive,
  traceRecords,
  traces
} from './schema';
import {
  comparisonSpans,
  createPortal,
  createRecordSet,
  insertTrace,
  QUOTED_PLANS,
  setTeamFeatures,
  testDatabase,
  type TestDb
} from './testFixtures';

type RollupDb = Parameters<typeof rollupProjectDay>[0];

let close: () => Promise<void>;
let db: TestDb;
let project: string;
let team: string;

const DAY = {
  date: '2026-09-30',
  dayStart: new Date('2026-09-30T00:00:00Z'),
  dayEnd: new Date('2026-10-01T00:00:00Z'),
  timezone: 'UTC'
};

const roll = () =>
  rollupProjectDay(db as unknown as RollupDb, { ...DAY, project });

beforeAll(async () => {
  const setup = await testDatabase();
  db = setup.db;
  project = setup.project;
  team = setup.team;
  close = () => setup.client.close();
});

afterAll(async () => {
  await close();
});

beforeEach(async () => {
  await db.delete(reports);
  await db.delete(reportTemplates);
  await db.delete(recordSets);
  await db.delete(traces);
  await db.delete(projectSummaryDays);
});

async function records() {
  return db
    .select()
    .from(traceRecords)
    .orderBy(asc(traceRecords.dateCreated), asc(traceRecords.childOrder));
}

describe('extractionDay', () => {
  const day = {
    date: '2026-09-30',
    dayStart: new Date('2026-09-30T00:00:00Z'),
    dayEnd: new Date('2026-10-01T00:00:00Z'),
    timezone: 'UTC'
  };

  it("leaves the day before's overlap to it, after a timezone change", async () => {
    // The 29th was rolled up in UTC-5: its window ran to 05:00 UTC on the
    // 30th, so those hours' traces are already the 29th's.
    await db.insert(projectSummaryDays).values({
      project,
      date: '2026-09-29',
      timezone: 'America/Bogota',
      dateRolled: new Date()
    });
    const extraction = await extractionDay(db as unknown as RollupDb, {
      project,
      ...day
    });
    assert.equal(extraction.from.toISOString(), '2026-09-30T05:00:00.000Z');
    assert.equal(extraction.to.toISOString(), '2026-10-01T00:00:00.000Z');
  });

  it('starts at the day start otherwise', async () => {
    await db.insert(projectSummaryDays).values({
      project,
      date: '2026-09-29',
      timezone: 'UTC',
      dateRolled: new Date()
    });
    const extraction = await extractionDay(db as unknown as RollupDb, {
      project,
      ...day
    });
    assert.equal(extraction.from.toISOString(), '2026-09-30T00:00:00.000Z');
  });
});

describe('extraction in the roll-up', () => {
  it('writes one typed record per plan, with inputs repeated', async () => {
    await createRecordSet(db, project, 'Quoted plans', QUOTED_PLANS);
    const trace = await insertTrace(db, {
      project,
      metadata: { 'Quote ID': 'c78bebcf', Client: 'NORTHWIND' },
      dateCreated: new Date('2026-09-30T03:00:00Z'),
      spans: comparisonSpans([
        { id: 'PLAN100001', retailer: 'Initech', cost: '$6,585.00' },
        {
          id: 'ORI1',
          retailer: 'Globex',
          cost: '$7,010.50',
          alert: 'Stale plan'
        }
      ])
    });
    await roll();

    const rows = await records();
    assert.equal(rows.length, 2);
    assert.deepEqual(
      rows.map((r) => [r.trace, r.childOrder, r.item, r.date]),
      [
        // Keyed by the plan's step; numbered as people count them.
        [trace, 10, 1, DAY.date],
        [trace, 11, 2, DAY.date]
      ]
    );
    assert.deepEqual(rows[0].values, {
      comparison_id: 'c78bebcf',
      client: 'NORTHWIND',
      postcode: '0800',
      ref_price: '1850.00',
      plans_found: '2',
      plan_id: 'PLAN100001',
      annual_cost: '6585.00',
      alerts: null
    });
    assert.equal(
      (rows[1].values as Record<string, unknown>).annual_cost,
      '7010.50'
    );
    assert.equal(
      (rows[1].values as Record<string, unknown>).alerts,
      'Stale plan'
    );
    assert.equal(rows[1].status, 'warn');
    assert.deepEqual(rows[1].alerts, [
      { status: 'warn', reason: 'Stale plan', public: true }
    ]);
    assert.equal(rows[0].problems, null);
    assert.deepEqual(rows[0].metadata, {
      'Quote ID': 'c78bebcf',
      Client: 'NORTHWIND'
    });
  });

  it('rounds a field to its decimal places as it extracts it', async () => {
    await createRecordSet(db, project, 'Quoted plans', {
      ...QUOTED_PLANS,
      fields: QUOTED_PLANS.fields.map((f) =>
        f.key === 'annual_cost' ? { ...f, places: 0 } : f
      )
    });
    await insertTrace(db, {
      project,
      metadata: { 'Quote ID': 'c78bebcf' },
      dateCreated: new Date('2026-09-30T03:00:00Z'),
      spans: comparisonSpans([
        { id: 'PLAN100001', retailer: 'Initech', cost: '$6,585.49' },
        { id: 'ORI1', retailer: 'Globex', cost: '$7,010.50' }
      ])
    });
    await roll();

    const rows = await records();
    assert.deepEqual(
      rows.map((r) => (r.values as Record<string, unknown>).annual_cost),
      ['6585', '7011']
    );
    // Other fields stay exactly as captured.
    assert.equal(
      (rows[0].values as Record<string, unknown>).ref_price,
      '1850.00'
    );
  });

  it('keeps a record for a comparison that found no plans', async () => {
    await createRecordSet(db, project, 'Quoted plans', QUOTED_PLANS);
    await insertTrace(db, {
      project,
      metadata: { 'Quote ID': 'empty' },
      dateCreated: new Date('2026-09-30T04:00:00Z'),
      spans: [
        {
          order: 0,
          type: 'message',
          name: 'CDR plans',
          output: { text: '0 plans found' }
        }
      ]
    });
    await roll();
    const [row] = await records();
    assert.equal(row.childOrder, null);
    assert.equal(row.item, null);
    assert.equal(
      (row.values as Record<string, unknown>).comparison_id,
      'empty'
    );
    assert.equal((row.values as Record<string, unknown>).plan_id, null);
  });

  it('makes a row for every child of every group with the name', async () => {
    await createRecordSet(db, project, 'Quoted plans', QUOTED_PLANS);
    // Dual fuel: one group per fuel.
    await insertTrace(db, {
      project,
      dateCreated: new Date('2026-09-30T05:00:00Z'),
      spans: [
        { order: 0, type: 'group', name: 'Compared plans' },
        {
          order: 1,
          parentOrder: 0,
          type: 'table',
          name: 'E1 Initech',
          output: { columns: [], sections: [{ rows: [] }] }
        },
        { order: 2, type: 'group', name: 'Compared plans' },
        {
          order: 3,
          parentOrder: 2,
          type: 'table',
          name: 'G1 Initech',
          output: { columns: [], sections: [{ rows: [] }] }
        }
      ]
    });
    await roll();
    assert.deepEqual(
      (await records()).map(
        (r) => (r.values as Record<string, unknown>).plan_id
      ),
      ['E1', 'G1']
    );
  });

  it("never reads a field from another item's spans", async () => {
    await createRecordSet(db, project, 'Plans', {
      ...QUOTED_PLANS,
      scope: [],
      fields: [
        {
          key: 'cost',
          label: 'Cost',
          description: '',
          group: 'output',
          type: 'number',
          source: { kind: 'json', span: 'Plan', path: '/cost' }
        }
      ]
    });
    await insertTrace(db, {
      project,
      dateCreated: new Date('2026-09-30T05:00:00Z'),
      spans: [
        { order: 0, type: 'group', name: 'Compared plans' },
        { order: 1, parentOrder: 0, type: 'group', name: 'Item 1' },
        {
          order: 2,
          parentOrder: 1,
          type: 'message',
          name: 'Plan',
          output: { cost: 6585 }
        },
        // Its step failed: no Plan span.
        { order: 3, parentOrder: 0, type: 'group', name: 'Item 2' }
      ]
    });
    await roll();
    assert.deepEqual(
      (await records()).map((r) => (r.values as Record<string, unknown>).cost),
      ['6585', null]
    );
  });

  it('stamps what portals may see', async () => {
    await createRecordSet(db, project, 'Quoted plans', QUOTED_PLANS);
    await insertTrace(db, {
      project,
      dateCreated: new Date('2026-09-30T06:00:00Z'),
      spans: [
        ...comparisonSpans([
          {
            id: 'P1',
            retailer: 'Initech',
            cost: '$1',
            public: false,
            alert: 'Internal check'
          },
          { id: 'P2', retailer: 'Initech', cost: '$2' }
        ]).map((s) =>
          s.name === 'Current bill data' ? { ...s, public: false } : s
        )
      ]
    });
    await roll();
    const [hidden, shown] = await records();
    assert.equal(hidden.childPublic, false);
    assert.equal(shown.childPublic, true);
    // Bill data and P1's spans are private, so postcode, cost and the plan ID
    // read from P1's name are withheld.
    assert.deepEqual(hidden.privateFields.sort(), [
      'annual_cost',
      'plan_id',
      'postcode'
    ]);
    assert.deepEqual(shown.privateFields, ['postcode']);
    assert.deepEqual(hidden.alerts, [
      { status: 'warn', reason: 'Internal check', public: false }
    ]);
  });

  it('records ambiguous, unreadable and missing values as problems', async () => {
    const definition: RecordSetDefinition = {
      ...QUOTED_PLANS,
      grain: { kind: 'trace' },
      fields: [
        {
          key: 'cost',
          label: 'Cost',
          description: '',
          group: 'output',
          type: 'money',
          source: { kind: 'json', span: 'Quote', path: '/cost' }
        },
        {
          key: 'required_note',
          label: 'Note',
          description: '',
          group: 'input',
          type: 'text',
          required: true,
          source: { kind: 'metadata', key: 'Note' }
        },
        {
          key: 'score',
          label: 'Score',
          description: '',
          group: 'output',
          type: 'number',
          source: { kind: 'json', span: 'Score', path: '/value' }
        },
        {
          key: 'supply',
          label: 'Supply',
          description: '',
          group: 'output',
          type: 'money',
          source: { kind: 'table', span: 'Bill', row: { label: 'Supply' } }
        }
      ]
    };
    await createRecordSet(db, project, 'Quotes', definition);
    await insertTrace(db, {
      project,
      dateCreated: new Date('2026-09-30T07:00:00Z'),
      spans: [
        { order: 0, name: 'Quote', output: { cost: 10 } },
        { order: 1, name: 'Quote', output: { cost: 20 } },
        { order: 2, name: 'Score', output: { value: 'n/a' } },
        {
          order: 3,
          name: 'Bill',
          output: {
            columns: ['Charge', 'Amount'],
            sections: [
              { title: 'Actual', rows: [['Supply', '$1.00']] },
              { title: 'Benchmark', rows: [['Supply', '$2.00']] }
            ]
          }
        }
      ]
    });
    await roll();
    const [row] = await records();
    // The first by order is used and the ambiguity recorded.
    assert.equal((row.values as Record<string, unknown>).cost, '10');
    assert.equal((row.values as Record<string, unknown>).supply, '1.00');
    assert.deepEqual(row.problems, {
      cost: 'ambiguous',
      required_note: 'missing',
      score: 'unreadable',
      supply: 'ambiguous'
    });
  });

  it('leaves traces out of the scope alone', async () => {
    await insertTrace(db, {
      project,
      name: 'Something else',
      dateCreated: new Date('2026-09-30T08:00:00Z'),
      spans: comparisonSpans([{ id: 'X', retailer: 'Initech', cost: '$1' }])
    });
    const found = [];
    for await (const batch of extractRecords(
      db as unknown as RollupDb,
      {
        id: '00000000-0000-0000-0000-000000000001',
        project,
        version: 1,
        definition: QUOTED_PLANS
      },
      {
        project,
        date: DAY.date,
        from: DAY.dayStart,
        to: DAY.dayEnd,
        timezone: 'UTC'
      }
    )) {
      found.push(...batch);
    }
    assert.deepEqual(found, []);
  });

  it('reads only the side of a span its fields use', async () => {
    await insertTrace(db, {
      project,
      dateCreated: new Date('2026-09-30T08:00:00Z'),
      spans: [
        {
          order: 0,
          name: 'Request',
          input: { postcode: '3000' },
          output: { large: 'unread' }
        },
        {
          order: 1,
          name: 'Response',
          input: { large: 'unread' },
          output: { status: 'ok' }
        }
      ]
    });
    const definition: RecordSetDefinition = {
      ...QUOTED_PLANS,
      grain: { kind: 'trace' },
      fields: [
        {
          key: 'postcode',
          label: 'Postcode',
          description: '',
          group: 'input',
          type: 'text',
          source: {
            kind: 'json',
            span: 'Request',
            from: 'input',
            path: '/postcode'
          }
        },
        {
          key: 'status',
          label: 'Status',
          description: '',
          group: 'output',
          type: 'text',
          source: { kind: 'json', span: 'Response', path: '/status' }
        }
      ]
    };
    const bodies: Record<string, unknown>[] = [];
    const watched = new Proxy(db, {
      get(target, key, receiver) {
        if (key !== 'execute') {
          return Reflect.get(target, key, receiver);
        }
        return async (...args: Parameters<TestDb['execute']>) => {
          const result = await target.execute(...args);
          for (const row of result.rows as Record<string, unknown>[]) {
            if ('input' in row && 'output' in row) {
              bodies.push(row);
            }
          }
          return result;
        };
      }
    });
    const found = [];
    for await (const batch of extractRecords(
      watched as unknown as RollupDb,
      {
        id: '00000000-0000-0000-0000-000000000001',
        project,
        version: 1,
        definition
      },
      {
        project,
        date: DAY.date,
        from: DAY.dayStart,
        to: DAY.dayEnd,
        timezone: 'UTC'
      }
    )) {
      found.push(...batch);
    }
    assert.equal(found.length, 1);
    assert.deepEqual(found[0].values, { postcode: '3000', status: 'ok' });
    const byOrder = new Map(bodies.map((b) => [Number(b.order), b]));
    assert.equal(byOrder.get(0)?.output, null, "Request's output isn't read");
    assert.equal(byOrder.get(1)?.input, null, "Response's input isn't read");
  });
});

describe('entitlements', () => {
  it('extracts nothing for a team without records', async () => {
    await createRecordSet(db, project, 'Quoted plans', QUOTED_PLANS);
    await insertTrace(db, {
      project,
      dateCreated: new Date('2026-09-30T03:00:00Z'),
      spans: comparisonSpans([{ id: 'P1', retailer: 'Initech', cost: '$1' }])
    });
    await setTeamFeatures(db, team, { auditRecords: false });
    try {
      await roll();
      assert.deepEqual(await records(), []);
    } finally {
      await db.delete(teamEntitlements);
    }
  });
});

describe('re-rolling a day with records', () => {
  async function reportReading(sets: string[], portal: string | null = null) {
    const [template] = await db
      .insert(reportTemplates)
      .values({ project, name: 'Pack' })
      .returning({ id: reportTemplates.id });
    await db.insert(reportTemplateVersions).values({
      template: template.id,
      version: 1,
      definition: { scope: [], period: { kind: 'previous_month' }, blocks: [] }
    });
    const [report] = await db
      .insert(reports)
      .values({
        project,
        template: template.id,
        templateVersion: 1,
        portal,
        status: 'complete',
        scheduled: false,
        periodStart: new Date('2026-09-01T00:00:00Z'),
        periodEnd: new Date('2026-10-01T00:00:00Z'),
        timezone: 'UTC',
        resolvedFilter: {},
        final: true,
        recordSets: sets
      })
      .returning({ id: reports.id });
    return report.id;
  }

  const flagged = async (id: string) => {
    const [row] = await db
      .select({ at: reports.dateFiguresChanged })
      .from(reports)
      .where(eq(reports.id, id));
    return row.at !== null;
  };

  it('flags reports that read a set whose records changed', async () => {
    const set = await createRecordSet(
      db,
      project,
      'Quoted plans',
      QUOTED_PLANS
    );
    await insertTrace(db, {
      project,
      metadata: { 'Quote ID': 'a' },
      dateCreated: new Date('2026-09-30T03:00:00Z'),
      spans: comparisonSpans([{ id: 'P1', retailer: 'Initech', cost: '$1' }])
    });
    await roll();
    const reading = await reportReading([set]);

    // A late trace that's out of the record set's scope changes the
    // rollups but not the records.
    await insertTrace(db, {
      project,
      name: 'Other workflow',
      dateCreated: new Date('2026-09-30T05:00:00Z'),
      spans: [{ order: 0, name: 'x', output: {} }]
    });
    await roll();
    assert.equal(
      await flagged(reading),
      true,
      'rollups changed for the project'
    );
    await db.update(reports).set({ dateFiguresChanged: null });

    // A late comparison changes the records too.
    await insertTrace(db, {
      project,
      metadata: { 'Quote ID': 'b' },
      dateCreated: new Date('2026-09-30T06:00:00Z'),
      spans: comparisonSpans([{ id: 'P2', retailer: 'Initech', cost: '$2' }])
    });
    await db.update(reports).set({ dateFiguresChanged: null });
    await roll();
    assert.equal(await flagged(reading), true);
  });

  it('flags only the reports of portals whose records changed', async () => {
    const set = await createRecordSet(
      db,
      project,
      'Quoted plans',
      QUOTED_PLANS
    );
    const portalFor = (client: string) =>
      createPortal(db, {
        project,
        team,
        slug: client.toLowerCase(),
        metadataFilter: { Client: client }
      });
    const [acme, other] = [await portalFor('ACME'), await portalFor('OTHER')];
    try {
      await insertTrace(db, {
        project,
        metadata: { 'Quote ID': 'a', Client: 'ACME' },
        dateCreated: new Date('2026-09-30T03:00:00Z'),
        spans: comparisonSpans([{ id: 'P1', retailer: 'Initech', cost: '$1' }])
      });
      await roll();
      const forAcme = await reportReading([set], acme);
      const forOther = await reportReading([set], other);

      // A late comparison for ACME: OTHER's records, as it sees them, are
      // as they were.
      await insertTrace(db, {
        project,
        metadata: { 'Quote ID': 'b', Client: 'ACME' },
        dateCreated: new Date('2026-09-30T06:00:00Z'),
        spans: comparisonSpans([{ id: 'P2', retailer: 'Initech', cost: '$2' }])
      });
      await roll();
      assert.equal(await flagged(forAcme), true);
      assert.equal(await flagged(forOther), false);
    } finally {
      await db.delete(portals);
    }
  });

  it("doesn't flag another portal's reports for a definition change", async () => {
    const set = await createRecordSet(
      db,
      project,
      'Quoted plans',
      QUOTED_PLANS
    );
    const portalFor = (client: string) =>
      createPortal(db, {
        project,
        team,
        slug: client.toLowerCase(),
        metadataFilter: { Client: client }
      });
    await portalFor('ACME');
    const other = await portalFor('OTHER');
    try {
      for (const client of ['ACME', 'OTHER']) {
        await insertTrace(db, {
          project,
          metadata: { 'Quote ID': client, Client: client },
          dateCreated: new Date('2026-09-30T03:00:00Z'),
          spans: comparisonSpans([
            { id: 'P1', retailer: 'Initech', cost: '$1' }
          ])
        });
      }
      await roll();
      const forOther = await reportReading([set], other);

      // Every record's plan ID changes, pending the set's rebuild.
      await db.insert(recordSetVersions).values({
        recordSet: set,
        version: 2,
        definition: {
          ...QUOTED_PLANS,
          fields: QUOTED_PLANS.fields.map((f) =>
            f.key === 'plan_id'
              ? { ...f, source: { kind: 'span_name', span: '$self' } }
              : f
          )
        }
      });
      await db
        .update(recordSets)
        .set({ currentVersion: 2 })
        .where(eq(recordSets.id, set));
      await db.execute(markRecordSetChange(set));

      // A late comparison for ACME re-rolls the day before the rebuild.
      await insertTrace(db, {
        project,
        metadata: { 'Quote ID': 'b', Client: 'ACME' },
        dateCreated: new Date('2026-09-30T06:00:00Z'),
        spans: comparisonSpans([{ id: 'P2', retailer: 'Initech', cost: '$2' }])
      });
      await roll();
      assert.equal(await flagged(forOther), false);
    } finally {
      await db.delete(portals);
    }
  });

  it("doesn't flag a set's first extraction over a day", async () => {
    await insertTrace(db, {
      project,
      dateCreated: new Date('2026-09-30T03:00:00Z'),
      spans: comparisonSpans([{ id: 'P1', retailer: 'Initech', cost: '$1' }])
    });
    await roll();
    // Created after the day was rolled up; the next re-roll is its first
    // extraction.
    const set = await createRecordSet(
      db,
      project,
      'Quoted plans',
      QUOTED_PLANS
    );
    const reading = await reportReading([set]);
    await roll();
    assert.equal(await flagged(reading), false);
    assert.equal((await records()).length, 1);
  });
});

describe('deleting a trace', () => {
  it('removes its records and marks its archived copy erased', async () => {
    await createRecordSet(db, project, 'Quoted plans', QUOTED_PLANS);
    const trace = await insertTrace(db, {
      project,
      dateCreated: new Date('2026-09-30T03:00:00Z'),
      spans: comparisonSpans([{ id: 'P1', retailer: 'Initech', cost: '$1' }])
    });
    await roll();
    await db.insert(traceArchive).values({
      trace,
      project,
      date: DAY.date,
      name: 'Postcode comparison',
      objectKey: 'archive/x.ndjson.gz',
      offset: 0,
      length: 10,
      sha256: 'a'.repeat(64),
      dateExpires: new Date('2028-01-01T00:00:00Z')
    });
    await db.transaction(async (tx) => {
      await forgetTraceInRollups(tx as unknown as RollupDb, project, trace);
    });
    assert.equal((await records()).length, 0);
    const [archived] = await db.select().from(traceArchive);
    assert.notEqual(archived.dateErased, null);
  });
});

describe('records-only rebuilds', () => {
  it('re-extracts rolled days after a definition change, leaving rollups alone', async () => {
    const set = await createRecordSet(
      db,
      project,
      'Quoted plans',
      QUOTED_PLANS
    );
    await insertTrace(db, {
      project,
      dateCreated: new Date('2026-09-30T03:00:00Z'),
      spans: comparisonSpans([{ id: 'P1', retailer: 'Initech', cost: '$1' }])
    });
    await roll();
    const [rolledBefore] = await db
      .select({ at: projectSummaryDays.dateRolled })
      .from(projectSummaryDays);

    const changed: RecordSetDefinition = {
      ...QUOTED_PLANS,
      fields: [
        ...QUOTED_PLANS.fields,
        {
          key: 'state',
          label: 'State',
          description: '',
          group: 'input',
          type: 'text',
          source: {
            kind: 'table',
            span: 'Current bill data',
            row: { label: 'State' }
          }
        }
      ]
    };
    assert.equal(changesExtraction(QUOTED_PLANS, changed), true);
    await db
      .insert(recordSetVersions)
      .values({ recordSet: set, version: 2, definition: changed });
    await db
      .update(recordSets)
      .set({ currentVersion: 2 })
      .where(eq(recordSets.id, set));
    await db.execute(markRecordSetChange(set));

    const rebuilt = await runRecordRebuilds(
      db as unknown as RollupDb,
      () => 600_000,
      1000
    );
    assert.equal(rebuilt, 1);
    const [row] = await records();
    assert.equal(row.recordSetVersion, 2);
    assert.equal((row.values as Record<string, unknown>).state, 'NT');
    const [state] = await db
      .select({ at: recordSets.rebuildAt })
      .from(recordSets)
      .where(eq(recordSets.id, set));
    assert.equal(state.at, null, 'the rebuild finishes');
    const [rolledAfter] = await db
      .select({ at: projectSummaryDays.dateRolled })
      .from(projectSummaryDays);
    assert.deepEqual(rolledAfter, rolledBefore, 'the day is not re-rolled');
  });

  it('stops for time and resumes where it left off', async () => {
    const set = await createRecordSet(
      db,
      project,
      'Quoted plans',
      QUOTED_PLANS
    );
    await insertTrace(db, {
      project,
      dateCreated: new Date('2026-09-30T03:00:00Z'),
      spans: comparisonSpans([{ id: 'P1', retailer: 'Initech', cost: '$1' }])
    });
    await roll();
    await db.execute(markRecordSetChange(set));
    assert.equal(
      await runRecordRebuilds(db as unknown as RollupDb, () => 0, 1000),
      0
    );
    const [pending] = await db
      .select({ at: recordSets.rebuildAt })
      .from(recordSets);
    assert.notEqual(pending.at, null);
    assert.equal(
      await runRecordRebuilds(db as unknown as RollupDb, () => 600_000, 1000),
      1
    );
  });

  // Traces on two rolled-up days, so a rebuild has a day to rest between.
  async function twoDays(): Promise<string> {
    const set = await createRecordSet(
      db,
      project,
      'Quoted plans',
      QUOTED_PLANS
    );
    for (const date of [DAY.date, '2026-10-01']) {
      await insertTrace(db, {
        project,
        dateCreated: new Date(`${date}T03:00:00Z`),
        spans: comparisonSpans([{ id: 'P1', retailer: 'Initech', cost: '$1' }])
      });
      await rollupProjectDay(db as unknown as RollupDb, {
        project,
        date,
        dayStart: new Date(`${date}T00:00:00Z`),
        dayEnd: new Date(
          new Date(`${date}T00:00:00Z`).getTime() + 24 * 60 * 60 * 1000
        ),
        timezone: 'UTC'
      });
    }
    await db.execute(markRecordSetChange(set));
    return set;
  }

  it('rests between days, never past its time', async () => {
    await twoDays();
    const rests: number[] = [];
    // The rest is capped at the 4s left before the rebuild would stop; none
    // follows the last day.
    const rebuilt = await runRecordRebuilds(
      db as unknown as RollupDb,
      () => 5000,
      1000,
      {
        restRatio: 1e9,
        sleep: async (ms) => {
          rests.push(ms);
        }
      }
    );
    assert.equal(rebuilt, 2);
    assert.deepEqual(rests, [4000]);
  });

  it("doesn't rest unless paced", async () => {
    await twoDays();
    const rests: number[] = [];
    const rebuilt = await runRecordRebuilds(
      db as unknown as RollupDb,
      () => 600_000,
      1000,
      {
        sleep: async (ms) => {
          rests.push(ms);
        }
      }
    );
    assert.equal(rebuilt, 2);
    assert.deepEqual(rests, []);
  });

  it('stops when the set is changed again mid-run', async () => {
    const set = await createRecordSet(
      db,
      project,
      'Quoted plans',
      QUOTED_PLANS
    );
    await insertTrace(db, {
      project,
      dateCreated: new Date('2026-09-30T03:00:00Z'),
      spans: comparisonSpans([{ id: 'P1', retailer: 'Initech', cost: '$1' }])
    });
    await roll();
    await db.execute(markRecordSetChange(set));
    // Changed again just before the first day's transaction.
    let changedAgain = false;
    const racing = new Proxy(db, {
      get(target, key, receiver) {
        if (key !== 'transaction') {
          return Reflect.get(target, key, receiver);
        }
        return async (...args: Parameters<TestDb['transaction']>) => {
          if (!changedAgain) {
            changedAgain = true;
            await db.execute(markRecordSetChange(set));
          }
          return target.transaction(...args);
        };
      }
    });
    const rebuilt = await runRecordRebuilds(
      racing as unknown as RollupDb,
      () => 600_000,
      1000
    );
    assert.equal(changedAgain, true);
    assert.equal(rebuilt, 0);
    const [pending] = await db
      .select({ at: recordSets.rebuildAt })
      .from(recordSets);
    assert.notEqual(pending.at, null, 'left for the next run');
    assert.equal(
      await runRecordRebuilds(db as unknown as RollupDb, () => 600_000, 1000),
      1
    );
  });
});

describe('unrolledDays', () => {
  it("starts at the project's first local day", async () => {
    const [{ created }] = await db
      .select({ created: projects.dateCreated })
      .from(projects)
      .where(eq(projects.id, project));
    // 22:00 UTC on the 10th is 18:00 on the 10th in New York.
    await db.execute(sql`
      UPDATE projects SET timezone = 'America/New_York',
        date_created = '2026-09-10 22:00:00'
      WHERE id = ${project}`);
    try {
      const days = await unrolledDays(
        db as unknown as RollupDb,
        project,
        { start: '2026-09-09', end: '2026-09-11' },
        10_000
      );
      assert.deepEqual(
        days.map((d) => d.date),
        ['2026-09-10', '2026-09-11']
      );
    } finally {
      await db
        .update(projects)
        .set({ timezone: 'UTC', dateCreated: created })
        .where(eq(projects.id, project));
    }
  });
});

describe('live records', () => {
  it('are counted and listed before any are read', async () => {
    await createRecordSet(db, project, 'Quoted plans', QUOTED_PLANS);
    const now = Date.now();
    // Not rolled up: read live.
    await insertTrace(db, {
      project,
      metadata: { 'Quote ID': 'c1' },
      dateCreated: new Date(now),
      spans: comparisonSpans([{ id: 'A1', retailer: 'Initech', cost: '$1' }])
    });
    const [set] = await loadRecordSets(db as unknown as RollupDb, project);
    const days = await liveDays(db as unknown as RollupDb, project, null, 7);
    assert.equal(
      await countDayTraces(db as unknown as RollupDb, set, days, 1),
      1
    );
    assert.equal(
      await countDayTraces(db as unknown as RollupDb, set, days, 0),
      1
    );
    assert.equal(
      (await liveRecordsFor(db as unknown as RollupDb, set, null, 7, { days }))
        .length,
      1
    );
    await insertTrace(db, {
      project,
      metadata: { 'Quote ID': 'c2' },
      dateCreated: new Date(now + 1),
      spans: comparisonSpans([{ id: 'A2', retailer: 'Initech', cost: '$2' }])
    });
    const ids = await dayTraceIds(db as unknown as RollupDb, set, days, 10);
    assert.equal(ids.length, 2);
    // Capped at max + 1, to tell when there are more than max.
    assert.equal(
      (await dayTraceIds(db as unknown as RollupDb, set, days, 0)).length,
      1
    );
    // Newest first, up to the limit.
    const latest = await latestDayTraceIds(
      db as unknown as RollupDb,
      set,
      days,
      1
    );
    assert.equal(latest.length, 1);
    const [newest] = await liveRecordsFor(
      db as unknown as RollupDb,
      set,
      null,
      7,
      { days, traceIds: latest }
    );
    assert.equal(newest.values.plan_id, 'A2');
  });
});

describe('expired records', () => {
  it("are deleted in batches, past their set's retention only", async () => {
    await createRecordSet(db, project, 'Quoted plans', {
      ...QUOTED_PLANS,
      retention: '30d'
    });
    // Days relative to now: one past 30 days, one within.
    const daysAgo = (n: number) => {
      const d = new Date();
      d.setUTCHours(0, 0, 0, 0);
      d.setUTCDate(d.getUTCDate() - n);
      return d;
    };
    for (const start of [daysAgo(60), daysAgo(2)]) {
      await insertTrace(db, {
        project,
        metadata: { 'Quote ID': 'c1' },
        dateCreated: new Date(start.getTime() + 3 * 60 * 60 * 1000),
        spans: comparisonSpans([
          { id: 'A1', retailer: 'Initech', cost: '$1' },
          { id: 'A2', retailer: 'Initech', cost: '$2' },
          { id: 'A3', retailer: 'Initech', cost: '$3' }
        ])
      });
      await rollupProjectDay(db as unknown as RollupDb, {
        project,
        date: start.toISOString().slice(0, 10),
        dayStart: start,
        dayEnd: new Date(start.getTime() + 24 * 60 * 60 * 1000),
        timezone: 'UTC'
      });
    }
    assert.equal((await records()).length, 6);
    assert.equal(
      await purgeExpiredRecords(
        db as unknown as RollupDb,
        new Date(Date.now() + 60_000),
        2
      ),
      3
    );
    const left = await records();
    assert.equal(left.length, 3);
    assert.ok(
      left.every((r) => r.date === daysAgo(2).toISOString().slice(0, 10))
    );
  });
});

describe('deleted record sets', () => {
  it('are gone at once, and purge deletes their records in batches', async () => {
    const set = await createRecordSet(
      db,
      project,
      'Quoted plans',
      QUOTED_PLANS
    );
    await insertTrace(db, {
      project,
      metadata: { 'Quote ID': 'c1' },
      dateCreated: new Date('2026-09-30T03:00:00Z'),
      spans: comparisonSpans([
        { id: 'A1', retailer: 'Initech', cost: '$1' },
        { id: 'A2', retailer: 'Initech', cost: '$2' },
        { id: 'A3', retailer: 'Initech', cost: '$3' }
      ])
    });
    await roll();
    assert.equal((await records()).length, 3);

    await db
      .update(recordSets)
      .set({ dateDeleted: new Date() })
      .where(eq(recordSets.id, set));
    assert.deepEqual(
      await loadRecordSets(db as unknown as RollupDb, project),
      []
    );
    // Left alone for an hour, for any roll-up still writing its records.
    const later = new Date(Date.now() + 60_000);
    assert.deepEqual(
      await purgeDeletedRecordSets(db as unknown as RollupDb, later),
      { records: 0, sets: 0 }
    );
    await db
      .update(recordSets)
      .set({ dateDeleted: new Date(Date.now() - 2 * 60 * 60 * 1000) })
      .where(eq(recordSets.id, set));
    // Its name is free again straight away.
    await createRecordSet(db, project, 'Quoted plans', QUOTED_PLANS);

    // Out of time: nothing done, the set kept for the next run.
    assert.deepEqual(
      await purgeDeletedRecordSets(db as unknown as RollupDb, new Date(0)),
      { records: 0, sets: 0 }
    );
    assert.deepEqual(
      await purgeDeletedRecordSets(
        db as unknown as RollupDb,
        new Date(Date.now() + 60_000),
        2
      ),
      { records: 3, sets: 1 }
    );
    assert.equal(
      (await db.select().from(recordSets).where(eq(recordSets.id, set))).length,
      0
    );
  });
});

describe('partitions and indexes', () => {
  it('creates monthly partitions and drops expired ones', async () => {
    await ensureRecordPartitions(
      db as unknown as RollupDb,
      '2024-01-15',
      '2024-03-02'
    );
    const names = async () =>
      (
        await db.execute<{ name: string }>(sql`
          SELECT c.relname AS name FROM pg_inherits i
          JOIN pg_class c ON c.oid = i.inhrelid
          JOIN pg_class p ON p.oid = i.inhparent
          WHERE p.relname = 'trace_records' AND c.relname LIKE 'trace_records_2024%'
          ORDER BY 1`)
      ).rows.map((r) => r.name);
    assert.deepEqual(await names(), [
      'trace_records_2024_01',
      'trace_records_2024_02',
      'trace_records_2024_03'
    ]);
    assert.deepEqual(
      await dropRecordPartitionsBefore(db as unknown as RollupDb, '2024-03-01'),
      ['trace_records_2024_01', 'trace_records_2024_02']
    );
    assert.deepEqual(await names(), ['trace_records_2024_03']);
  });

  it('indexes ID and sortable fields, and drops indexes no longer needed', async () => {
    await ensureRecordPartitions(
      db as unknown as RollupDb,
      '2026-08-01',
      '2026-09-30'
    );
    const set = await createRecordSet(
      db,
      project,
      'Quoted plans',
      QUOTED_PLANS
    );
    // Whether each index is valid (attached on every partition).
    const indexes = async () =>
      (
        await db.execute<{ name: string; valid: boolean }>(sql`
          SELECT c.relname AS name, i.indisvalid AS valid
          FROM pg_index i
          JOIN pg_class c ON c.oid = i.indexrelid
          JOIN pg_class t ON t.oid = i.indrelid
          WHERE t.relname = 'trace_records' AND c.relname LIKE 'trace_records_f_%'
          ORDER BY 1`)
      ).rows.map(
        (r) =>
          `${r.name.replace(/^trace_records_f_[0-9a-f]+_/, '')}${r.valid ? '' : ' (invalid)'}`
      );
    await syncFieldIndexes(db as unknown as RollupDb, {
      id: set,
      definition: QUOTED_PLANS
    });
    assert.deepEqual(await indexes(), [
      'n_annual_cost',
      't_comparison_id',
      't_plan_id'
    ]);
    // Each partition has its own, attached.
    const { rows: partitionIndexes } = await db.execute<{ n: number }>(sql`
      SELECT count(*)::int AS n FROM pg_indexes
      WHERE tablename LIKE 'trace_records_2026_%' AND indexname LIKE 'trf_%'`);
    assert.ok(partitionIndexes[0].n >= 6);

    await syncFieldIndexes(db as unknown as RollupDb, {
      id: set,
      definition: {
        ...QUOTED_PLANS,
        fields: QUOTED_PLANS.fields.filter((f) => f.key !== 'annual_cost')
      }
    });
    assert.deepEqual(await indexes(), ['t_comparison_id', 't_plan_id']);
  });

  it("rebuilds a field's index when its type changes", async () => {
    const set = await createRecordSet(
      db,
      project,
      'Quoted plans',
      QUOTED_PLANS
    );
    const prefix = `trace_records_f_${set.replace(/-/g, '').slice(0, 16)}_`;
    const defs = async () =>
      (
        await db.execute<{ name: string; def: string }>(sql`
          SELECT indexname AS name, indexdef AS def FROM pg_indexes
          WHERE tablename = 'trace_records' AND indexname LIKE ${`${prefix}%`}`)
      ).rows;
    const asText = {
      ...QUOTED_PLANS,
      fields: QUOTED_PLANS.fields.map((f) =>
        f.key === 'annual_cost' ? { ...f, type: 'text' as const } : f
      )
    };
    await syncFieldIndexes(db as unknown as RollupDb, {
      id: set,
      definition: asText
    });
    const before = (await defs()).find((d) => d.name.endsWith('annual_cost'))!;
    assert.doesNotMatch(before.def, /numeric/);
    await syncFieldIndexes(db as unknown as RollupDb, {
      id: set,
      definition: QUOTED_PLANS
    });
    const after = (await defs()).filter((d) => d.name.endsWith('annual_cost'));
    assert.equal(after.length, 1);
    assert.match(after[0].def, /numeric/);
  });

  it('resumes a build cut short', async () => {
    await ensureRecordPartitions(
      db as unknown as RollupDb,
      '2026-08-01',
      '2026-09-30'
    );
    const set = await createRecordSet(
      db,
      project,
      'Quoted plans',
      QUOTED_PLANS
    );
    const definition = {
      ...QUOTED_PLANS,
      fields: QUOTED_PLANS.fields.filter((f) => f.key === 'comparison_id')
    };
    const name = fieldIndexName(set, definition.fields[0]);
    // As a crash after the parent's index, before any partition's.
    await db.execute(sql`
      CREATE INDEX ${sql.identifier(name)} ON ONLY trace_records
      (project, ${fieldExpression(definition.fields[0], sql`"values"`)})
      WHERE record_set = ${sql.raw(`'${set}'`)}`);
    const validity = async () =>
      (
        await db.execute<{ valid: boolean }>(sql`
          SELECT i.indisvalid AS valid FROM pg_index i
          JOIN pg_class c ON c.oid = i.indexrelid
          WHERE c.relname = ${name}`)
      ).rows[0]?.valid;
    assert.equal(await validity(), false);
    await syncFieldIndexes(db as unknown as RollupDb, { id: set, definition });
    assert.equal(await validity(), true);
  });

  it('names indexes within 63 characters, apart however long the keys', () => {
    const id = '0f8fad5b-d9cb-469f-a165-70867728950e';
    const long = `a${'_'.repeat(40)}`;
    const names = [
      fieldIndexName(id, { key: `${long}x`, type: 'text' }),
      fieldIndexName(id, { key: `${long}y`, type: 'text' })
    ];
    assert.ok(names.every((n) => n.length <= 63));
    assert.notEqual(names[0], names[1]);
    assert.equal(
      fieldIndexName(id, { key: 'plan_id', type: 'id' }),
      'trace_records_f_0f8fad5bd9cb469f_t_plan_id'
    );
    assert.equal(
      fieldIndexName(id, { key: 'cost', type: 'money' }),
      'trace_records_f_0f8fad5bd9cb469f_n_cost'
    );
  });
});

describe('patternRisk', () => {
  it('accepts the patterns fields use', () => {
    for (const pattern of [
      '^(\\S+)',
      '^Plan (\\w+) - (.*)$',
      '([A-Z]{2,4})-\\d+',
      '(?:Initech|Globex) (\\d+)?',
      '^[^(]+\\((\\d+)\\)',
      '(ab)?c'
    ]) {
      assert.equal(patternRisk(pattern), null, pattern);
    }
  });

  it('refuses patterns that can take too long to match', () => {
    for (const pattern of [
      '(a+)+$',
      '(a*)*b',
      '(a|aa)*$',
      '((ab)+c)+',
      '(\\w+\\s?){2,}$',
      '(a)\\1',
      '(?=a)b',
      '(?<!a)b',
      'a*b*c*d*'
    ]) {
      assert.notEqual(patternRisk(pattern), null, pattern);
    }
  });

  it('refuses one when a record set is saved', () => {
    assert.match(
      recordSetProblems({
        ...QUOTED_PLANS,
        fields: QUOTED_PLANS.fields.map((f) =>
          f.key === 'plan_id'
            ? {
                ...f,
                source: { kind: 'span_name', span: '$self', pattern: '(a+)+$' }
              }
            : f
        )
      }).join(' '),
      /plan_id|Plan ID/
    );
  });
});

describe('recordSetProblems', () => {
  it('accepts the pilot set', () => {
    assert.deepEqual(recordSetProblems(QUOTED_PLANS), []);
  });

  it('names every broken rule', () => {
    const field = QUOTED_PLANS.fields[0];
    const problems = recordSetProblems({
      ...QUOTED_PLANS,
      grain: { kind: 'trace' },
      retention: '5y' as never,
      fields: [
        { ...field, key: 'Bad Key' },
        { ...field, key: 'status' },
        { ...field, key: 'dup' },
        { ...field, key: 'dup', label: '' },
        {
          ...field,
          key: 'self',
          source: { kind: 'json', span: '$self', path: 'nope' }
        },
        {
          ...field,
          key: 'when',
          type: 'text',
          source: { kind: 'builtin', field: 'time' }
        },
        {
          ...field,
          key: 'pattern',
          type: 'text',
          source: { kind: 'span_name', span: 'x', pattern: '(' }
        },
        { ...field, key: 'rounded_text', type: 'text', places: 2 },
        { ...field, key: 'rounded_far', type: 'money', places: 7 }
      ]
    });
    assert.deepEqual(problems, [
      'Retention must be 30d, 90d, 1y or 2y.',
      'Field "Bad Key": keys are lowercase letters, digits and underscores, starting with a letter.',
      'Field "status": "status" is reserved for the record\'s own column.',
      'Field "dup" appears more than once.',
      'Field "dup" needs a label of up to 100 characters.',
      'Field "self" reads $self, which only exists in child grain.',
      'Field "when" can\'t be a text: time is a datetime.',
      'Field "pattern"\'s pattern isn\'t a valid regular expression.',
      'Field "rounded_text": only numbers, money and percentages can be rounded.',
      'Field "rounded_far": decimal places must be a whole number from 0 to 6.'
    ]);
  });

  it('caps indexed fields', () => {
    const field = QUOTED_PLANS.fields[0];
    const fields = Array.from({ length: 6 }, (_, i) => ({
      ...field,
      key: `id_${i}`
    }));
    assert.match(
      recordSetProblems({ ...QUOTED_PLANS, fields }).join(' '),
      /At most 5 fields can be IDs or sortable/
    );
  });
});

describe('changesExtraction', () => {
  it('ignores labels, descriptions, allowlists and sorting', () => {
    const relabelled: RecordSetDefinition = {
      ...QUOTED_PLANS,
      fields: QUOTED_PLANS.fields.map((f) => ({
        ...f,
        label: `${f.label}!`,
        description: 'changed',
        sortable: !f.sortable,
        portals: ['p']
      }))
    };
    assert.equal(changesExtraction(QUOTED_PLANS, relabelled), false);
    assert.equal(
      changesExtraction(QUOTED_PLANS, {
        ...QUOTED_PLANS,
        grain: { kind: 'trace' }
      }),
      true
    );
  });

  it('re-extracts when rounding changes', () => {
    const rounded = (places?: number): RecordSetDefinition => ({
      ...QUOTED_PLANS,
      fields: QUOTED_PLANS.fields.map((f) =>
        f.type === 'money' ? { ...f, places } : f
      )
    });
    assert.equal(changesExtraction(QUOTED_PLANS, rounded(undefined)), false);
    assert.equal(changesExtraction(QUOTED_PLANS, rounded(2)), true);
    assert.equal(changesExtraction(rounded(2), rounded(3)), true);
  });

  it("doesn't re-extract when columns only move", () => {
    const moved: RecordSetDefinition = {
      ...QUOTED_PLANS,
      fields: [...QUOTED_PLANS.fields].reverse()
    };
    assert.equal(changesExtraction(QUOTED_PLANS, moved), false);
  });
});

describe('readers', () => {
  it('reads JSON pointers, escaping included', () => {
    const value = { a: { 'b/c': [1, { d: 'x' }] }, 'm~n': 2 };
    assert.equal(readPointer(value, '/a/b~1c/1/d'), 'x');
    assert.equal(readPointer(value, '/m~0n'), 2);
    assert.equal(readPointer(value, '/a/missing'), undefined);
  });

  it('reads table cells by label or position, across sections', () => {
    const table = {
      columns: ['Label', { label: 'Value' }, 'Note'],
      sections: [
        { rows: [['A', 1, 'x']] },
        { rows: [['B', { __cellSpan: true, span: 2, value: 2 }]] }
      ]
    };
    const value = (source: Parameters<typeof readTableCell>[1]) =>
      readTableCell(table, source).value;
    assert.equal(value({ row: { label: 'A' } }), 1);
    assert.equal(value({ row: { label: 'B' } }), 2);
    assert.equal(value({ row: { index: 0 }, column: 'Note' }), 'x');
    assert.equal(value({ row: { label: 'C' } }), undefined);
    assert.equal(value({ row: { label: 'A' }, column: 'Missing' }), undefined);
  });

  describe('tables with titled sections and spanned rows', () => {
    const cs = (span: number, value: string) => ({
      __cellSpan: true,
      span,
      value
    });
    const columns = ['Charge', 'Quantity', 'Rate', 'Amount'];
    // An extra row in the first section, and two spanned total rows in the
    // second.
    const table = {
      columns,
      sections: [
        {
          title: 'Actual usage',
          rows: [
            ['Supply', '365 days', '$1.80/day', '$657.18'],
            ['Other discount', '', '', '$-556.46'],
            [cs(4, 'Total (incl. GST): $4,080.70')]
          ]
        },
        {
          title: 'Benchmarks - ref. price: $2,334.00',
          rows: [
            ['Supply', '365 days', '$1.80/day', '$657.17'],
            [cs(3, 'Unconditional (incl. GST): $2,334.00'), 'equal'],
            [cs(3, 'Conditional (incl. GST): $2,054.00'), '12% less']
          ]
        }
      ]
    };
    // Another run's: no extra row, no spanned rows, no second section.
    const plain = {
      columns,
      sections: [
        {
          title: 'Actual usage',
          rows: [['Supply', '365 days', '$1.75/day', '$640.00']]
        }
      ]
    };

    it('reads a section by how its title starts', () => {
      const supply = (section: string) =>
        readTableCell(table, {
          section,
          row: { label: 'Supply' },
          column: 'Amount'
        });
      assert.deepEqual(supply('Actual usage'), {
        value: '$657.18',
        ambiguous: false
      });
      assert.deepEqual(supply('Benchmarks'), {
        value: '$657.17',
        ambiguous: false
      });
      // A run without the section has no such cell.
      assert.equal(
        readTableCell(plain, {
          section: 'Benchmarks',
          row: { label: 'Supply' }
        }).value,
        undefined
      );
    });

    it('flags a row label that repeats, rather than pick one quietly', () => {
      assert.deepEqual(
        readTableCell(table, { row: { label: 'Supply' }, column: 'Amount' }),
        { value: '$657.18', ambiguous: true }
      );
      assert.equal(
        readTableCell(table, {
          section: 'Actual usage',
          row: { label: 'Supply' }
        }).ambiguous,
        false
      );
    });

    it('reads the value after the label in a spanned label cell', () => {
      const total = {
        section: 'Actual',
        row: { label: 'Total (incl. GST)', match: 'prefix' as const }
      };
      assert.equal(readTableCell(table, total).value, '$4,080.70');
      // However many rows come before it.
      assert.equal(
        readTableCell(
          {
            columns,
            sections: [
              {
                title: 'Actual usage',
                rows: [[cs(4, 'Total (incl. GST): $9.00')]]
              }
            ]
          },
          total
        ).value,
        '$9.00'
      );
      // No total row this run: empty, not wrong.
      assert.equal(readTableCell(plain, total).value, undefined);
    });

    it('counts a spanned cell as every column it covers', () => {
      const benchmark = (label: string, column?: string) =>
        readTableCell(table, {
          section: 'Benchmarks',
          row: { label, match: 'prefix' },
          column
        }).value;
      assert.equal(benchmark('Unconditional', 'Amount'), 'equal');
      assert.equal(benchmark('Conditional', 'Amount'), '12% less');
      assert.equal(benchmark('Unconditional'), '$2,334.00');
      assert.equal(benchmark('Conditional'), '$2,054.00');
      // Rows that span nothing are read as they are.
      assert.equal(
        readTableCell(plain, { row: { label: 'Supply' }, column: 'Rate' })
          .value,
        '$1.75/day'
      );
    });

    it('matches a prefix from the start, never within a label', () => {
      // "Conditional" mustn't find "Unconditional (incl. GST)".
      const only = {
        columns,
        sections: [
          {
            title: 'Benchmarks',
            rows: [[cs(3, 'Unconditional (incl. GST): $2,334.00'), 'equal']]
          }
        ]
      };
      assert.deepEqual(
        readTableCell(only, { row: { label: 'Conditional', match: 'prefix' } }),
        { value: undefined, ambiguous: false }
      );
      // A prefix two rows share is ambiguous.
      assert.equal(
        readTableCell(
          {
            columns: ['Key', 'Value'],
            rows: [
              ['Total cost', 1],
              ['Total discount', 2]
            ]
          },
          { row: { label: 'Total', match: 'prefix' } }
        ).ambiguous,
        true
      );
    });

    it('keeps the sign of a negative amount after a label', () => {
      assert.equal(textAfterLabel('Refund: -$5.00', 'Refund'), '-$5.00');
      assert.equal(textAfterLabel('Refund - $5.00', 'Refund'), '$5.00');
      assert.equal(textAfterLabel('Refund -$5.00', 'Refund'), '-$5.00');
    });
  });
});

describe('changesExtraction and key order', () => {
  it("doesn't mistake reordered keys for a change", () => {
    // As a definition comes back from jsonb: same content, keys reordered.
    const shuffled: RecordSetDefinition = {
      retention: QUOTED_PLANS.retention,
      fields: QUOTED_PLANS.fields.map(({ source, ...rest }) => ({
        source,
        ...rest
      })),
      grain: QUOTED_PLANS.grain,
      scope: QUOTED_PLANS.scope
    };
    assert.equal(changesExtraction(QUOTED_PLANS, shuffled), false);
  });
});

// Results stored beside the calculations; alerts go on the span.
function storedSide(...calculations: Calculation[]) {
  return {
    calculations,
    results: calculations.map((c) => {
      const { alerts: _alerts, ...stored } = evaluateCalculation(c);
      return stored;
    })
  };
}

const ESTIMATE: Calculation = {
  key: 'estimate',
  title: 'Estimated annual cost',
  currency: 'AUD',
  inputs: [
    { key: 'days', value: 365.25, unit: 'days' },
    { key: 'band', value: 'medium' }
  ],
  lines: [
    {
      key: 'supply',
      label: 'Supply',
      quantity: 'days',
      rate: 0.670883,
      value: 245.04
    },
    { key: 'membership', label: 'Membership', value: { __redacted: true } },
    { key: 'demand', label: 'Demand', value: 'Charged per bill period' },
    {
      key: 'total',
      label: 'Estimated cost',
      kind: 'total',
      formula: 'round(supply + 10, 2)',
      value: 255.04
    }
  ]
};

describe('calculation values', () => {
  const read = (
    source: Parameters<typeof readCalculationValue>[1],
    side: unknown = storedSide(ESTIMATE, {
      ...ESTIMATE,
      key: 'reference',
      lines: [{ key: 'total', kind: 'total', formula: '1', value: 2 }]
    })
  ) => readCalculationValue(side, source);

  it('reads the headline line by default, and any line or input by key', () => {
    assert.equal(read({}), '255.04');
    assert.equal(read({ line: 'supply' }), '245.04');
    assert.equal(read({ line: 'supply', value: 'quantity' }), '365.25');
    assert.equal(read({ line: 'supply', value: 'rate' }), '0.670883');
    assert.equal(read({ line: 'supply', value: 'evaluated' }), '245.04001575');
    assert.equal(read({ input: 'band' }), 'medium');
  });

  it('reads another calculation on the same side by its key', () => {
    assert.equal(read({ calculation: 'reference' }), '2');
    assert.equal(read({ calculation: 'reference', value: 'check' }), 'fail');
  });

  it('keeps text and redacted values as sent', () => {
    assert.deepEqual(read({ line: 'membership' }), { __redacted: true });
    assert.equal(read({ line: 'demand' }), 'Charged per bill period');
  });

  it('reads nothing for a missing calculation, line or input', () => {
    assert.equal(read({ calculation: 'nope' }), undefined);
    assert.equal(read({ line: 'nope' }), undefined);
    assert.equal(read({ input: 'nope' }), undefined);
    assert.equal(read({}, { columns: ['A'], rows: [['x']] }), undefined);
  });

  it('does no arithmetic: a side stored without results reads its stated values', () => {
    const side = { calculations: [ESTIMATE] };
    assert.equal(read({}, side), '255.04');
    assert.equal(read({ line: 'total', value: 'evaluated' }, side), undefined);
    assert.equal(read({ line: 'total', value: 'check' }, side), 'error');
  });

  it('reads the number in a typed cell of a plain table', () => {
    const table = {
      columns: ['Field', 'Value'],
      rows: [
        [
          'Usage',
          { __cell: true, value: 18481.65, format: 'number', unit: 'MJ' }
        ]
      ]
    };
    assert.equal(
      readTableCell(table, { row: { label: 'Usage' } }).value,
      18481.65
    );
  });

  it('refuses a calculation source that can\u2019t be read', () => {
    const field = QUOTED_PLANS.fields[0];
    const problems = recordSetProblems({
      ...QUOTED_PLANS,
      fields: [
        {
          ...field,
          key: 'a',
          source: { kind: 'calculation', span: '$self', line: 'Total' }
        },
        {
          ...field,
          key: 'b',
          source: {
            kind: 'calculation',
            span: '$self',
            line: 'total',
            input: 'days'
          }
        },
        {
          ...field,
          key: 'c',
          source: {
            kind: 'calculation',
            span: '$self',
            input: 'days',
            value: 'rate'
          }
        },
        {
          ...field,
          key: 'd',
          source: { kind: 'calculation', span: '$self', value: 'nope' as never }
        }
      ]
    });
    assert.deepEqual(problems, [
      'Field "a"\'s line key must be lower-case letters, digits and _, starting with a letter.',
      'Field "b" reads a line or an input, not both.',
      'Field "c" reads an input, which only has a value.',
      'Field "d" reads an unknown calculation value.'
    ]);
  });

  it('extracts each plan\u2019s calculated cost, exactly, in the roll-up', async () => {
    await createRecordSet(db, project, 'Plan costs', {
      scope: [{ field: 'name', op: 'is', value: 'Postcode comparison' }],
      grain: { kind: 'child', groupSpan: 'Plan cost breakdowns' },
      retention: '2y',
      fields: [
        {
          key: 'annual_cost',
          label: 'Annual cost',
          description: '',
          group: 'output',
          type: 'money',
          source: { kind: 'calculation', span: '$self' }
        },
        {
          key: 'supply_check',
          label: 'Supply check',
          description: '',
          group: 'output',
          type: 'text',
          source: {
            kind: 'calculation',
            span: '$self',
            line: 'supply',
            value: 'check'
          }
        }
      ]
    });
    await insertTrace(db, {
      project,
      name: 'Postcode comparison',
      dateCreated: new Date('2026-09-30T03:00:00Z'),
      spans: [
        { order: 0, type: 'group', name: 'Plan cost breakdowns' },
        {
          order: 1,
          parentOrder: 0,
          type: 'table',
          name: '#1 Plan A',
          public: true,
          output: storedSide(ESTIMATE)
        },
        {
          order: 2,
          parentOrder: 0,
          type: 'table',
          name: '#2 Plan B',
          public: true,
          output: storedSide({
            ...ESTIMATE,
            lines: [{ ...ESTIMATE.lines[0], value: 250 }, ESTIMATE.lines[3]]
          })
        }
      ]
    });
    await roll();

    const rows = await records();
    assert.deepEqual(
      rows.map((r) => r.values),
      [
        { annual_cost: '255.04', supply_check: 'pass' },
        { annual_cost: '255.04', supply_check: 'fail' }
      ]
    );
  });
});
