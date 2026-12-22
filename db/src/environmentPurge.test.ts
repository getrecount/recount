// Environment purge against PGlite and an in-memory S3.

import assert from 'node:assert/strict';
import { afterAll, beforeAll, beforeEach, describe, it } from 'vitest';
import { PutObjectCommand } from '@aws-sdk/client-s3';
import { and, asc, eq, inArray, isNull, sql } from 'drizzle-orm';

import { archiveDay, readArchivedTrace, rewriteErasedBundles } from './archive';
import {
  countEnvironmentTraces,
  EnvironmentPurgeError,
  purgeableEnvironments,
  runEnvironmentPurge,
  type EnvironmentPurgeBatches
} from './environmentPurge';
import { isFinal, rollupProjectDay } from './rollups';
import {
  portalProjects,
  portals,
  projectExceptionLog,
  projectSummaryDays,
  projectTraceSummaries,
  projects,
  recordSets,
  sandboxTraces,
  spans,
  traceArchive,
  traceRecords,
  traces
} from './schema';
import {
  comparisonSpans,
  createPortal,
  createRecordSet,
  insertTrace,
  MemoryS3,
  QUOTED_PLANS,
  testDatabase,
  type TestDb
} from './testFixtures';

type RollupDb = Parameters<typeof rollupProjectDay>[0];
const BUCKET = 'bucket';
const DAY = {
  date: '2026-09-30',
  dayStart: new Date('2026-09-30T00:00:00Z'),
  dayEnd: new Date('2026-10-01T00:00:00Z')
};
// Well after the day: everything in it was received by then.
const LATER = new Date('2026-10-02T00:00:00Z');
const FOREVER = new Date('2099-01-01T00:00:00Z');

let close: () => Promise<void>;
let db: TestDb;
let team: string;
let project: string;
let portal: string;
let s3: MemoryS3;

const rollDb = () => db as unknown as RollupDb;
const roll = () =>
  rollupProjectDay(rollDb(), { ...DAY, project, timezone: 'UTC' });
const archive = () => archiveDay(rollDb(), s3, BUCKET, { ...DAY, project });
const purge = (
  environment: string,
  cutoff = LATER,
  until = FOREVER,
  batches?: EnvironmentPurgeBatches
) =>
  runEnvironmentPurge(
    rollDb(),
    { project, environment, cutoff },
    until,
    batches
  );

// Two records, an exception-log row and an archived copy once rolled up and
// archived.
const comparison = (environment: string, at: string) =>
  insertTrace(db, {
    project,
    environment,
    metadata: { Client: 'NORTHWIND' },
    dateCreated: new Date(`2026-09-30T${at}Z`),
    spans: comparisonSpans([
      { id: 'P1', retailer: 'Initech', cost: '$1' },
      { id: 'P2', retailer: 'Globex', cost: '$2', alert: 'Over budget' }
    ])
  });

// Sorted, so it compares.
async function keptFor(environment: string) {
  const [summaries, exceptions, records, archived, live] = await Promise.all([
    db
      .select()
      .from(projectTraceSummaries)
      .where(eq(projectTraceSummaries.environment, environment))
      .orderBy(
        asc(projectTraceSummaries.portal),
        asc(projectTraceSummaries.name)
      ),
    db
      .select()
      .from(projectExceptionLog)
      .where(eq(projectExceptionLog.environment, environment))
      .orderBy(asc(projectExceptionLog.trace)),
    db
      .select()
      .from(traceRecords)
      .where(eq(traceRecords.environment, environment))
      .orderBy(asc(traceRecords.trace), asc(traceRecords.childOrder)),
    db
      .select()
      .from(traceArchive)
      .where(
        and(
          eq(traceArchive.environment, environment),
          isNull(traceArchive.dateErased)
        )
      )
      .orderBy(asc(traceArchive.trace)),
    db
      .select({ id: traces.id })
      .from(traces)
      .where(eq(traces.environment, environment))
      .orderBy(asc(traces.id))
  ]);
  // Ids aside: a re-roll writes the same rows afresh.
  return {
    summaries: summaries.map(({ id: _, ...row }) => row),
    exceptions,
    records,
    archived,
    traces: live.map((t) => t.id)
  };
}

const dayState = async () => {
  const [day] = await db
    .select({
      final: sql<boolean>`${isFinal}`,
      purgedAt: projectSummaryDays.purgedAt
    })
    .from(projectSummaryDays)
    .where(
      and(
        eq(projectSummaryDays.project, project),
        eq(projectSummaryDays.date, DAY.date)
      )
    );
  return day;
};

beforeAll(async () => {
  const setup = await testDatabase();
  db = setup.db;
  team = setup.team;
  project = setup.project;
  close = () => setup.client.close();
});

afterAll(async () => {
  await close();
});

beforeEach(async () => {
  s3 = new MemoryS3();
  await db.delete(traceArchive);
  await db.delete(traceRecords);
  await db.delete(recordSets);
  await db.delete(projectTraceSummaries);
  await db.delete(projectExceptionLog);
  await db.delete(projectSummaryDays);
  await db.delete(sandboxTraces);
  await db.delete(traces);
  await db.delete(portalProjects);
  await db.delete(portals);
  await createRecordSet(db, project, 'Quoted plans', QUOTED_PLANS);
  portal = await createPortal(db, { project, team, slug: 'northwind' });
});

describe('runEnvironmentPurge', () => {
  it("deletes everything kept for the environment, and leaves the others' exactly as they were", async () => {
    const staging = [
      await comparison('staging', '01:00:00'),
      await comparison('staging', '02:00:00')
    ];
    await comparison('production', '03:00:00');
    await roll();
    await archive();

    const stagingBefore = await keptFor('staging');
    // Rolled for the project and for the portal; two records a trace.
    assert.equal(stagingBefore.summaries.length, 2);
    assert.equal(stagingBefore.records.length, 4);
    assert.equal(stagingBefore.exceptions.length, 2);
    assert.equal(stagingBefore.archived.length, 2);
    const productionBefore = await keptFor('production');

    assert.deepEqual(await purge('staging'), {
      traces: 2,
      records: 4,
      done: true
    });

    assert.deepEqual(await keptFor('staging'), {
      summaries: [],
      exceptions: [],
      records: [],
      archived: [],
      traces: []
    });
    assert.deepEqual(
      await db.select().from(spans).where(inArray(spans.trace, staging)),
      [],
      'their spans went with them'
    );
    assert.deepEqual(await keptFor('production'), productionBefore);
    // Nothing taken from what's left: a later re-roll rebuilds it in full.
    assert.deepEqual(await dayState(), { final: true, purgedAt: null });
    assert.deepEqual(await roll(), { mode: 'full' });
    assert.deepEqual(await keptFor('production'), productionBefore);
    assert.deepEqual((await keptFor('staging')).summaries, []);
  });

  it('cuts purged traces out of the archive in S3, keeping the rest readable', async () => {
    const staging = await comparison('staging', '01:00:00');
    const production = await comparison('production', '02:00:00');
    await roll();
    await archive();

    await purge('staging');
    await rewriteErasedBundles(rollDb(), s3, BUCKET);

    const read = (trace: string) =>
      readArchivedTrace(rollDb(), s3, BUCKET, { project, trace, portal: null });
    assert.equal(await read(staging), null);
    assert.equal((await read(production))?.id, production);
    assert.equal(s3.objects.size, 1, 'the bundle, rewritten without it');
    assert.deepEqual(
      await db
        .select({ trace: traceArchive.trace })
        .from(traceArchive)
        .where(eq(traceArchive.trace, staging)),
      []
    );
  });

  it('keeps traces received after the cutoff, and re-rolls the day to count them', async () => {
    const before = await comparison('staging', '10:00:00');
    const after = await comparison('staging', '14:00:00');
    await roll();
    await archive();

    assert.deepEqual(await purge('staging', new Date('2026-09-30T12:00:00Z')), {
      traces: 1,
      records: 2,
      done: true
    });

    const kept = await keptFor('staging');
    assert.deepEqual(kept.traces, [after]);
    assert.deepEqual(
      [...new Set(kept.records.map((r) => r.trace))],
      [after],
      "the later trace's records stay"
    );
    assert.deepEqual(
      kept.archived.map((a) => a.trace),
      [after]
    );
    assert.deepEqual(
      kept.exceptions.map((e) => e.trace),
      [after]
    );
    // The day's rows counted both; they're gone, and the day is due again.
    assert.deepEqual(kept.summaries, []);
    assert.deepEqual(await dayState(), { final: false, purgedAt: null });

    assert.deepEqual(await roll(), { mode: 'full' });
    const rerolled = await keptFor('staging');
    // The portal's row, then the project's (NULLs sort last).
    assert.deepEqual(
      rerolled.summaries.map((s) => [s.portal, s.totalTraces]),
      [
        [portal, 1],
        [null, 1]
      ]
    );
    assert.equal(
      (await db.select().from(traces).where(eq(traces.id, before))).length,
      0
    );
  });

  it('takes days apart in the timezone they were rolled up under', async () => {
    // Sydney's 1 October starts at 14:00 UTC on 30 September, so its records
    // land in October's partition while the cutoff is in September.
    const sydney = await otherProject('Australia/Sydney');
    await createRecordSet(db, sydney, 'Quoted plans', QUOTED_PLANS);
    const sent = (at: string) =>
      insertTrace(db, {
        project: sydney,
        environment: 'sydney-staging',
        metadata: { Client: 'NORTHWIND' },
        dateCreated: new Date(at),
        spans: comparisonSpans([
          { id: 'P1', retailer: 'Initech', cost: '$1' },
          { id: 'P2', retailer: 'Globex', cost: '$2', alert: 'Over budget' }
        ])
      });
    await sent('2026-09-30T14:30:00Z');
    const after = await sent('2026-09-30T16:00:00Z');
    const day = {
      project: sydney,
      timezone: 'Australia/Sydney',
      date: '2026-10-01',
      dayStart: new Date('2026-09-30T14:00:00Z'),
      dayEnd: new Date('2026-10-01T14:00:00Z')
    };
    await rollupProjectDay(rollDb(), day);

    assert.deepEqual(
      await runEnvironmentPurge(
        rollDb(),
        {
          project: sydney,
          environment: 'sydney-staging',
          cutoff: new Date('2026-09-30T15:00:00Z')
        },
        FOREVER
      ),
      { traces: 1, records: 2, done: true }
    );
    const kept = await keptFor('sydney-staging');
    assert.deepEqual(kept.traces, [after]);
    assert.deepEqual([...new Set(kept.records.map((r) => r.trace))], [after]);
    // The day began before the cutoff: its rows went, to be rolled again.
    assert.deepEqual(kept.summaries, []);
    await rollupProjectDay(rollDb(), day);
    assert.deepEqual(
      (await keptFor('sydney-staging')).summaries.map((r) => r.totalTraces),
      [1]
    );
  });

  it("deletes rollups and records left after the environment's traces expired", async () => {
    const expired = await comparison('staging', '01:00:00');
    await roll();
    await archive();
    // Expired and deleted by the daily purge: what was made from it stays.
    await db.delete(traces).where(eq(traces.id, expired));
    assert.equal((await keptFor('staging')).summaries.length, 2);

    assert.deepEqual(await purge('staging'), {
      traces: 0,
      records: 2,
      done: true
    });
    assert.deepEqual(await keptFor('staging'), {
      summaries: [],
      exceptions: [],
      records: [],
      archived: [],
      traces: []
    });
  });

  it("deletes the environment's sandbox traces up to the cutoff", async () => {
    const sandbox = (at: string) =>
      db
        .insert(sandboxTraces)
        .values({
          project,
          name: 'Postcode comparison',
          environment: 'staging',
          dateCreated: new Date(`2026-09-30T${at}Z`),
          dateExpires: FOREVER
        })
        .returning({ id: sandboxTraces.id });
    await sandbox('01:00:00');
    const [later] = await sandbox('14:00:00');

    assert.deepEqual(await purge('staging', new Date('2026-09-30T12:00:00Z')), {
      traces: 1,
      records: 0,
      done: true
    });
    assert.deepEqual(
      (await db.select({ id: sandboxTraces.id }).from(sandboxTraces)).map(
        (r) => r.id
      ),
      [later.id]
    );
  });

  it('works through traces a batch at a time, and picks up where a run stopped', async () => {
    for (let hour = 1; hour <= 5; hour++) {
      await comparison('staging', `0${hour}:00:00`);
    }
    await roll();

    // Out of time before it starts: nothing done, nothing broken.
    assert.deepEqual(await purge('staging', LATER, new Date(0)), {
      traces: 0,
      records: 0,
      done: false
    });
    assert.equal((await keptFor('staging')).traces.length, 5);

    assert.deepEqual(
      await purge('staging', LATER, FOREVER, { traces: 2, rows: 3 }),
      { traces: 5, records: 10, done: true }
    );
    assert.deepEqual(await keptFor('staging'), {
      summaries: [],
      exceptions: [],
      records: [],
      archived: [],
      traces: []
    });
  });

  it("isn't done while a trace received by the cutoff was written during the run", async () => {
    await comparison('staging', '01:00:00');
    let late: string | undefined;
    // Simulates an ingest backlog writing once the traces are deleted.
    const during = new Proxy(rollDb(), {
      get(target, key, receiver) {
        if (key === 'transaction' && !late) {
          return async (...args: unknown[]) => {
            late = await comparison('staging', '02:00:00');
            return Reflect.apply(target.transaction, target, args);
          };
        }
        return Reflect.get(target, key, receiver);
      }
    });
    assert.deepEqual(
      await runEnvironmentPurge(
        during,
        { project, environment: 'staging', cutoff: LATER },
        FOREVER
      ),
      { traces: 1, records: 0, done: false }
    );
    assert.deepEqual((await keptFor('staging')).traces, [late]);

    assert.equal((await purge('staging')).done, true);
    assert.deepEqual((await keptFor('staging')).traces, []);
  });

  it('says what a run that failed part-way had already deleted', async () => {
    await comparison('staging', '01:00:00');
    await comparison('staging', '02:00:00');
    await roll();
    // The traces go, then the rollups' transaction fails.
    const failing = new Proxy(rollDb(), {
      get(target, key, receiver) {
        if (key === 'transaction') {
          return async () => {
            throw new Error('Connection reset');
          };
        }
        return Reflect.get(target, key, receiver);
      }
    });

    const failed = await runEnvironmentPurge(
      failing,
      { project, environment: 'staging', cutoff: LATER },
      FOREVER,
      { traces: 1, rows: 10 }
    ).catch((err: unknown) => err);
    assert.ok(failed instanceof EnvironmentPurgeError);
    assert.equal(failed.message, 'Connection reset');
    assert.deepEqual(failed.progress, { traces: 2, records: 0, done: false });

    // The next run carries on from there.
    assert.deepEqual(await purge('staging'), {
      traces: 0,
      records: 4,
      done: true
    });
  });

  it('goes round again for a trace received by the cutoff but written after a run', async () => {
    await comparison('staging', '01:00:00');
    await roll();
    assert.equal((await purge('staging')).done, true);

    // Out of an ingest backlog: received before the cutoff, written since.
    const late = await comparison('staging', '02:00:00');
    await roll();
    assert.equal((await keptFor('staging')).traces.length, 1);

    assert.deepEqual(await purge('staging'), {
      traces: 1,
      records: 2,
      done: true
    });
    assert.deepEqual((await keptFor('staging')).traces, []);
    assert.equal(
      (await db.select().from(spans).where(eq(spans.trace, late))).length,
      0
    );
  });

  it('leaves other projects alone', async () => {
    const other = await otherProject();
    const theirs = await insertTrace(db, {
      project: other,
      environment: 'staging',
      dateCreated: new Date('2026-09-30T01:00:00Z'),
      spans: []
    });
    await comparison('staging', '01:00:00');

    await purge('staging');
    assert.deepEqual(
      (
        await db
          .select({ id: traces.id })
          .from(traces)
          .where(eq(traces.environment, 'staging'))
      ).map((t) => t.id),
      [theirs]
    );
  });
});

describe('archiving a trace purged while it was being archived', () => {
  it('archives it already erased', async () => {
    const trace = await comparison('staging', '01:00:00');
    await roll();
    // Deleted after archiving read it, before the archive row is written.
    const racing = new (class extends MemoryS3 {
      async send(command: unknown): Promise<never> {
        if (command instanceof PutObjectCommand) {
          await db.delete(traces).where(eq(traces.id, trace));
        }
        return super.send(command);
      }
    })();
    await archiveDay(rollDb(), racing, BUCKET, { ...DAY, project });

    const [row] = await db
      .select({ dateErased: traceArchive.dateErased })
      .from(traceArchive)
      .where(eq(traceArchive.trace, trace));
    assert.notEqual(row.dateErased, null);
    assert.equal(
      await readArchivedTrace(rollDb(), racing, BUCKET, {
        project,
        trace,
        portal: null
      }),
      null
    );
  });

  it('archives a trace still there as usual', async () => {
    const trace = await comparison('staging', '01:00:00');
    await roll();
    await archive();
    const [row] = await db
      .select({ dateErased: traceArchive.dateErased })
      .from(traceArchive)
      .where(eq(traceArchive.trace, trace));
    assert.equal(row.dateErased, null);
  });
});

describe('purgeableEnvironments', () => {
  it('lists every environment with traces or rollups, and no unnamed one', async () => {
    const gone = await comparison('preview', '01:00:00');
    await comparison('staging', '02:00:00');
    await insertTrace(db, {
      project,
      environment: null,
      dateCreated: new Date('2026-09-30T03:00:00Z'),
      spans: []
    });
    await db.insert(sandboxTraces).values({
      project,
      name: 'Try it',
      environment: 'sandbox-only',
      dateCreated: new Date('2026-09-30T04:00:00Z'),
      dateExpires: FOREVER
    });
    await roll();
    // Expired: only its rollups are left.
    await db.delete(traces).where(eq(traces.id, gone));

    assert.deepEqual(await purgeableEnvironments(rollDb(), project), [
      'preview',
      'sandbox-only',
      'staging'
    ]);
  });
});

describe('countEnvironmentTraces', () => {
  it('counts live and sandbox traces, up to a cap', async () => {
    await comparison('staging', '01:00:00');
    await comparison('staging', '02:00:00');
    await comparison('production', '03:00:00');
    await db.insert(sandboxTraces).values({
      project,
      name: 'Try it',
      environment: 'staging',
      dateCreated: new Date('2026-09-30T04:00:00Z'),
      dateExpires: FOREVER
    });

    assert.deepEqual(
      await countEnvironmentTraces(rollDb(), project, 'staging'),
      { traces: 3, capped: false }
    );
    assert.deepEqual(
      await countEnvironmentTraces(rollDb(), project, 'staging', 2),
      { traces: 2, capped: true }
    );
    assert.deepEqual(
      await countEnvironmentTraces(rollDb(), project, 'nowhere'),
      { traces: 0, capped: false }
    );
  });
});

// Another project in the same team.
async function otherProject(timezone = 'UTC'): Promise<string> {
  const [{ id }] = await db
    .insert(projects)
    .values({
      slug: `other-${timezone}`,
      name: `Other in ${timezone}`,
      team,
      timezone
    })
    .returning({ id: projects.id });
  return id;
}
