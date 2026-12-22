// The trace archive against PGlite and an in-memory S3.

import assert from 'node:assert/strict';
import { gunzipSync } from 'node:zlib';
import { afterAll, beforeAll, beforeEach, describe, it } from 'vitest';
import { eq } from 'drizzle-orm';

import {
  archiveDay,
  canonicalJson,
  findDaysToArchive,
  inScope,
  purgeExpiredArchive,
  readArchivedTrace,
  readArchivedTraces,
  refreshArchiveExpiry,
  rewriteErasedBundles,
  sha256,
  traceForAudience
} from './archive';
import {
  expiresAt,
  markRecordSetChange,
  type RecordSetDefinition
} from './records';
import { rollupProjectDay } from './rollups';
import { runPurge } from './purge';
import {
  projectSummaryDays,
  recordSets,
  recordSetVersions,
  traceArchive,
  traces
} from './schema';
import {
  comparisonSpans,
  createRecordSet,
  insertTrace,
  MemoryS3,
  QUOTED_PLANS,
  testDatabase,
  type TestDb
} from './testFixtures';

type RollupDb = Parameters<typeof rollupProjectDay>[0];
const BUCKET = 'bucket';

let close: () => Promise<void>;
let db: TestDb;
let project: string;
let s3: MemoryS3;

const DAY = {
  date: '2026-09-30',
  dayStart: new Date('2026-09-30T00:00:00Z'),
  dayEnd: new Date('2026-10-01T00:00:00Z')
};

const roll = () =>
  rollupProjectDay(db as unknown as RollupDb, {
    ...DAY,
    project,
    timezone: 'UTC'
  });
const archive = () =>
  archiveDay(db as unknown as RollupDb, s3, BUCKET, { ...DAY, project });

// As runPurge does.
const expire = async (at: string) => {
  const expired = await purgeExpiredArchive(
    db as unknown as RollupDb,
    new Date(at)
  );
  await rewriteErasedBundles(db as unknown as RollupDb, s3, BUCKET);
  return expired;
};

beforeAll(async () => {
  const setup = await testDatabase();
  db = setup.db;
  project = setup.project;
  close = () => setup.client.close();
});

afterAll(async () => {
  await close();
});

beforeEach(async () => {
  s3 = new MemoryS3();
  await db.delete(traceArchive);
  await db.delete(recordSets);
  await db.delete(traces);
  await db.delete(projectSummaryDays);
});

const comparison = (
  hour: number,
  extra: Partial<Parameters<typeof insertTrace>[1]> = {}
) =>
  insertTrace(db, {
    project,
    metadata: { Client: 'NORTHWIND' },
    dateCreated: new Date(`2026-09-30T0${hour}:00:00Z`),
    spans: comparisonSpans([
      { id: 'P1', retailer: 'Initech', cost: '$1' },
      { id: 'P2', retailer: 'Globex', cost: '$2', public: false }
    ]),
    ...extra
  });

describe('archiveDay', () => {
  it("bundles the day's traces in scope, one gzip member each", async () => {
    await createRecordSet(db, project, 'Quoted plans', QUOTED_PLANS);
    const inScopeTrace = await comparison(1);
    await comparison(2, { name: 'Out of scope' });
    await roll();
    assert.deepEqual(
      (await findDaysToArchive(db as unknown as RollupDb)).map((d) => d.date),
      [DAY.date]
    );

    assert.equal(await archive(), 1);
    const rows = await db.select().from(traceArchive);
    assert.equal(rows.length, 1);
    const [row] = rows;
    assert.equal(row.trace, inScopeTrace);
    assert.match(
      row.objectKey,
      new RegExp(`^archive/${project}/2026-09-30/.+\\.ndjson\\.gz$`)
    );
    // The member is the trace's canonical JSON, and its hash is recorded.
    const bundle = s3.objects.get(row.objectKey)!;
    const member = gunzipSync(
      bundle.subarray(row.offset, row.offset + row.length)
    )
      .toString('utf8')
      .trimEnd();
    assert.equal(sha256(member), row.sha256);
    assert.equal(canonicalJson(JSON.parse(member)), member);
    assert.deepEqual(row.dateExpires, expiresAt(DAY.date, '2y'));
    assert.deepEqual(
      await findDaysToArchive(db as unknown as RollupDb),
      [],
      'the day is done'
    );
  });

  it('archives only late traces when the day is rolled again', async () => {
    await createRecordSet(db, project, 'Quoted plans', QUOTED_PLANS);
    await comparison(1);
    await roll();
    await archive();
    await comparison(3);
    await roll();
    assert.equal(
      (await findDaysToArchive(db as unknown as RollupDb)).length,
      1
    );
    assert.equal(await archive(), 1);
    const keys = new Set(
      (await db.select().from(traceArchive)).map((r) => r.objectKey)
    );
    assert.equal(keys.size, 2, 'a new part, the first untouched');
  });

  it('keeps a trace for the longest retention of the sets covering it', async () => {
    await createRecordSet(db, project, 'Short', {
      ...QUOTED_PLANS,
      retention: '30d'
    });
    await createRecordSet(db, project, 'Long', {
      ...QUOTED_PLANS,
      retention: '1y'
    });
    await comparison(1);
    await roll();
    await archive();
    const [row] = await db.select().from(traceArchive);
    assert.deepEqual(row.dateExpires, expiresAt(DAY.date, '1y'));
  });
});

describe('reading archived traces', () => {
  it('reads a trace back whole for the team, filtered for a portal', async () => {
    await createRecordSet(db, project, 'Quoted plans', QUOTED_PLANS);
    const trace = await comparison(1);
    await roll();
    await archive();

    const team = await readArchivedTrace(
      db as unknown as RollupDb,
      s3,
      BUCKET,
      {
        project,
        trace,
        portal: null
      }
    );
    assert.equal(
      team?.spans.some((s) => s.name === 'P2 Globex'),
      true
    );

    const portal = await readArchivedTrace(
      db as unknown as RollupDb,
      s3,
      BUCKET,
      {
        project,
        trace,
        portal: { metadataFilter: { Client: 'NORTHWIND' } }
      }
    );
    assert.equal(
      portal?.spans.some((s) => s.name === 'P2 Globex'),
      false
    );
    assert.equal(
      portal?.spans.some((s) => s.name === 'P1 Initech'),
      true
    );

    const other = await readArchivedTrace(
      db as unknown as RollupDb,
      s3,
      BUCKET,
      {
        project,
        trace,
        portal: { metadataFilter: { Client: 'OTHER' } }
      }
    );
    assert.equal(other, null);

    const many = [];
    for await (const t of readArchivedTraces(
      db as unknown as RollupDb,
      s3,
      BUCKET,
      {
        project,
        traces: [trace],
        portal: { metadataFilter: { Client: 'NORTHWIND' } }
      }
    )) {
      many.push(t);
    }
    assert.deepEqual(many, [portal]);
  });
});

describe('a new or widened record set', () => {
  it('archives traces it brings into scope on days already archived', async () => {
    await createRecordSet(db, project, 'Other', {
      ...QUOTED_PLANS,
      scope: [{ field: 'name', op: 'is', value: 'Something else' }]
    });
    const trace = await comparison(1);
    await roll();
    assert.equal(await archive(), 0);
    assert.equal(
      (await findDaysToArchive(db as unknown as RollupDb)).length,
      0
    );

    const added = await createRecordSet(
      db,
      project,
      'Quoted plans',
      QUOTED_PLANS
    );
    await db.execute(markRecordSetChange(added));
    assert.deepEqual(
      (await findDaysToArchive(db as unknown as RollupDb)).map((d) => d.date),
      [DAY.date]
    );
    assert.equal(await archive(), 1);
    const rows = await db.select().from(traceArchive);
    assert.deepEqual(
      rows.map((r) => r.trace),
      [trace]
    );
  });
});

describe('erasure and expiry', () => {
  it('rewrites a bundle without an erased trace', async () => {
    await createRecordSet(db, project, 'Quoted plans', QUOTED_PLANS);
    const erased = await comparison(1);
    const kept = await comparison(2);
    await roll();
    await archive();
    await db
      .update(traceArchive)
      .set({ dateErased: new Date() })
      .where(eq(traceArchive.trace, erased));
    assert.equal(
      await readArchivedTrace(db as unknown as RollupDb, s3, BUCKET, {
        project,
        trace: erased,
        portal: null
      }),
      null,
      'unreadable at once'
    );

    assert.equal(
      await rewriteErasedBundles(db as unknown as RollupDb, s3, BUCKET),
      1
    );
    const rows = await db.select().from(traceArchive);
    assert.deepEqual(
      rows.map((r) => r.trace),
      [kept]
    );
    assert.equal(s3.objects.size, 1);
    assert.equal(s3.objects.has(rows[0].objectKey), true);
    const read = await readArchivedTrace(
      db as unknown as RollupDb,
      s3,
      BUCKET,
      {
        project,
        trace: kept,
        portal: null
      }
    );
    assert.equal(read?.id, kept);
  });

  it('leaves the rest for the next run once out of time', async () => {
    await createRecordSet(db, project, 'Quoted plans', QUOTED_PLANS);
    const erased = await comparison(1);
    await comparison(2);
    await roll();
    await archive();
    await db
      .update(traceArchive)
      .set({ dateErased: new Date() })
      .where(eq(traceArchive.trace, erased));
    const past = new Date(Date.now() - 1000);

    assert.equal(
      await rewriteErasedBundles(db as unknown as RollupDb, s3, BUCKET, past),
      0
    );
    assert.equal(
      await purgeExpiredArchive(
        db as unknown as RollupDb,
        new Date('2099-01-01T00:00:00Z'),
        past
      ),
      0,
      'expires nothing once out of time'
    );
    assert.equal(
      await rewriteErasedBundles(db as unknown as RollupDb, s3, BUCKET),
      1
    );
  });

  it('retries the old bundle when deleting it fails', async () => {
    await createRecordSet(db, project, 'Quoted plans', QUOTED_PLANS);
    const erased = await comparison(1);
    await comparison(2);
    await roll();
    await archive();
    const [{ objectKey: oldKey }] = await db
      .select()
      .from(traceArchive)
      .where(eq(traceArchive.trace, erased));
    await db
      .update(traceArchive)
      .set({ dateErased: new Date() })
      .where(eq(traceArchive.trace, erased));

    for (const failure of ['throw', 'report'] as const) {
      s3.failDeletes = failure;
      await assert.rejects(
        rewriteErasedBundles(db as unknown as RollupDb, s3, BUCKET)
      );
      assert.equal(s3.objects.has(oldKey), true);
    }
    s3.failDeletes = null;
    assert.equal(
      await rewriteErasedBundles(db as unknown as RollupDb, s3, BUCKET),
      1
    );
    assert.equal(s3.objects.has(oldKey), false);
    const rows = await db.select().from(traceArchive);
    assert.equal(
      rows.some((r) => r.trace === erased),
      false
    );
    assert.equal(s3.objects.size, 1);
  });

  it('deletes expired traces, and a bundle once it is empty', async () => {
    await createRecordSet(db, project, 'Quoted plans', QUOTED_PLANS);
    await comparison(1);
    await roll();
    await archive();
    assert.equal(await expire('2026-12-01T00:00:00Z'), 0);
    assert.equal(s3.objects.size, 1);
    assert.equal(await expire('2029-01-01T00:00:00Z'), 1);
    assert.equal(s3.objects.size, 0);
    assert.equal((await db.select().from(traceArchive)).length, 0);
  });

  it('cuts an expired trace out of a bundle it shares', async () => {
    await createRecordSet(db, project, 'Quoted plans', QUOTED_PLANS);
    await createRecordSet(db, project, 'Short lived', {
      ...QUOTED_PLANS,
      scope: [{ field: 'name', op: 'is', value: 'Short lived' }],
      retention: '30d'
    });
    const kept = await comparison(1);
    await comparison(2, { name: 'Short lived' });
    await roll();
    assert.equal(await archive(), 2);
    const [{ objectKey: oldKey }] = await db.select().from(traceArchive);

    assert.equal(await expire('2026-11-15T00:00:00Z'), 1);
    const rows = await db.select().from(traceArchive);
    assert.deepEqual(
      rows.map((r) => r.trace),
      [kept]
    );
    assert.equal(s3.objects.has(oldKey), false);
    assert.equal(s3.objects.size, 1);
    const read = await readArchivedTrace(
      db as unknown as RollupDb,
      s3,
      BUCKET,
      { project, trace: kept, portal: null }
    );
    assert.equal(read?.id, kept);
  });
});

describe('refreshArchiveExpiry', () => {
  // A new version of the set with this retention, as a save makes.
  const setRetention = async (
    set: string,
    retention: RecordSetDefinition['retention']
  ) => {
    const [{ version }] = await db
      .select({ version: recordSets.currentVersion })
      .from(recordSets)
      .where(eq(recordSets.id, set));
    await db.insert(recordSetVersions).values({
      recordSet: set,
      version: version + 1,
      definition: { ...QUOTED_PLANS, retention }
    });
    await db
      .update(recordSets)
      .set({ currentVersion: version + 1, retention })
      .where(eq(recordSets.id, set));
  };
  const refresh = () =>
    refreshArchiveExpiry(db as unknown as RollupDb, project);
  const expiry = async () =>
    (await db.select().from(traceArchive))[0].dateExpires.toISOString();

  it('follows a retention lengthened or shortened', async () => {
    const set = await createRecordSet(db, project, 'Quoted plans', {
      ...QUOTED_PLANS,
      retention: '30d'
    });
    await comparison(1);
    await roll();
    await archive();
    assert.equal(await expiry(), '2026-10-30T00:00:00.000Z');

    await setRetention(set, '1y');
    await refresh();
    assert.equal(await expiry(), '2027-09-30T00:00:00.000Z');

    await setRetention(set, '90d');
    await refresh();
    assert.equal(await expiry(), '2026-12-29T00:00:00.000Z');
  });

  it('keeps a trace for the longest set covering it', async () => {
    await createRecordSet(db, project, 'Quoted plans', {
      ...QUOTED_PLANS,
      retention: '30d'
    });
    await comparison(1);
    await roll();
    await archive();
    await createRecordSet(db, project, 'Kept longer', {
      ...QUOTED_PLANS,
      retention: '1y'
    });
    await refresh();
    assert.equal(await expiry(), '2027-09-30T00:00:00.000Z');
  });

  it('expires a trace at once when no set covers it', async () => {
    const set = await createRecordSet(
      db,
      project,
      'Quoted plans',
      QUOTED_PLANS
    );
    await comparison(1);
    await roll();
    await archive();
    await db
      .update(recordSets)
      .set({ dateDeleted: new Date() })
      .where(eq(recordSets.id, set));
    await refresh();
    assert.ok(new Date(await expiry()) <= new Date());
    const soon = new Date(Date.now() + 1000).toISOString();
    assert.equal(await expire(soon), 1);
    assert.equal(s3.objects.size, 0);
  });
});

describe('expiry and records', () => {
  it('keeps a trace a record still refers to after its set narrows past it', async () => {
    const set = await createRecordSet(
      db,
      project,
      'Quoted plans',
      QUOTED_PLANS
    );
    await comparison(1);
    await roll();
    await archive();
    // Narrowed so the trace is out of scope, its record not re-extracted.
    const narrowed = {
      ...QUOTED_PLANS,
      scope: [{ field: 'name' as const, op: 'is' as const, value: 'Other' }]
    };
    await db
      .insert(recordSetVersions)
      .values({ recordSet: set, version: 2, definition: narrowed });
    await db
      .update(recordSets)
      .set({ currentVersion: 2 })
      .where(eq(recordSets.id, set));

    assert.equal(await expire(new Date(Date.now() + 1000).toISOString()), 0);
    const [row] = await db.select().from(traceArchive);
    assert.equal(row.dateErased, null);
    assert.deepEqual(row.dateExpires, expiresAt(DAY.date, '2y'));
  });

  it('clamps months to the end of a shorter month, as Postgres does', () => {
    assert.equal(
      expiresAt('2024-02-29', '2y').toISOString(),
      '2026-02-28T00:00:00.000Z'
    );
    assert.equal(
      expiresAt('2024-02-29', '1y').toISOString(),
      '2025-02-28T00:00:00.000Z'
    );
    assert.equal(
      expiresAt('2026-01-31', '30d').toISOString(),
      '2026-03-02T00:00:00.000Z'
    );
  });
});

describe('purge waits for the archive', () => {
  it("keeps an expired trace in a record set's project until its day is archived", async () => {
    await createRecordSet(db, project, 'Quoted plans', QUOTED_PLANS);
    const trace = await comparison(1);
    await db
      .update(traces)
      // Expired a day ago: within MAX_ROLLUP_WAIT, so purge waits for it.
      .set({ dateExpires: new Date(Date.now() - 24 * 60 * 60 * 1000) })
      .where(eq(traces.id, trace));
    await roll();
    const exists = async () =>
      (
        await db
          .select({ id: traces.id })
          .from(traces)
          .where(eq(traces.id, trace))
      ).length === 1;

    delete process.env.ASSETS_BUCKET;
    // Rolled up, but not archived: kept.
    await runPurge(db as never);
    assert.equal(await exists(), true);
    await archive();
    await runPurge(db as never);
    assert.equal(await exists(), false);
  });
});

describe('pure helpers', () => {
  it('matches scopes as scopeCondition does', () => {
    const trace = { name: 'Postcode comparison', environment: 'production' };
    assert.equal(inScope([], trace), true);
    assert.equal(
      inScope([{ field: 'name', op: 'contains', value: 'POSTCODE' }], trace),
      true
    );
    assert.equal(
      inScope([{ field: 'environment', op: 'is', value: 'staging' }], trace),
      false
    );
  });

  it('keeps public spans and their groups for a portal', () => {
    const trace = {
      id: 't',
      project: 'p',
      name: 'w',
      environment: null,
      metadata: { Client: 'A' },
      durationMs: null,
      dateCreated: '2026-01-01T00:00:00.000Z',
      spans: [
        {
          order: 0,
          parentOrder: null,
          type: 'group',
          name: 'g',
          description: null,
          input: null,
          output: null,
          metadata: null,
          alerts: null,
          durationMs: null,
          public: false
        },
        {
          order: 1,
          parentOrder: 0,
          type: 'json',
          name: 'shown',
          description: null,
          input: null,
          output: null,
          metadata: null,
          alerts: null,
          durationMs: null,
          public: true
        },
        {
          order: 2,
          parentOrder: null,
          type: 'json',
          name: 'hidden',
          description: null,
          input: null,
          output: null,
          metadata: null,
          alerts: null,
          durationMs: null,
          public: false
        }
      ]
    };
    assert.deepEqual(
      traceForAudience(trace, { metadataFilter: { Client: 'A' } })?.spans.map(
        (s) => s.name
      ),
      ['g', 'shown']
    );
    assert.equal(
      traceForAudience(trace, { metadataFilter: { Client: 'B' } }),
      null
    );
    assert.equal(traceForAudience(trace, null), trace);
  });

  it("sends a portal a calculation's values, not its checks", () => {
    const calc = {
      key: 'estimate',
      lines: [{ key: 'a', label: 'A', formula: '1 + 1', value: 3 }]
    };
    const table = {
      calculations: [calc],
      results: [
        {
          key: 'estimate',
          evaluator: '1.0.0',
          primary: 'a',
          lines: [
            {
              key: 'a',
              status: 'fail',
              formula: '1 + 1',
              value: '3',
              evaluated: '2',
              difference: '-1'
            }
          ],
          coverage: { fail: 1 },
          reconciliations: { within: 0, outside: 0, largest: null },
          problems: []
        }
      ]
    };
    const trace = {
      id: 't',
      project: 'p',
      name: 'w',
      environment: null,
      metadata: null,
      durationMs: null,
      dateCreated: '2026-01-01T00:00:00.000Z',
      spans: [
        {
          order: 0,
          parentOrder: null,
          type: 'table',
          name: 'Estimate',
          description: null,
          input: null,
          output: table,
          metadata: null,
          alerts: null,
          durationMs: null,
          public: true
        }
      ]
    };
    const [line] = (
      traceForAudience(trace, { metadataFilter: null })!.spans[0].output as {
        results: { lines: Record<string, unknown>[] }[];
      }
    ).results[0].lines;
    assert.deepEqual(line, {
      key: 'a',
      status: 'stated',
      value: '3',
      formula: '1 + 1'
    });
    // The team's own copy is untouched.
    assert.equal(traceForAudience(trace, null), trace);
  });
});
