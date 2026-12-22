// Records end to end against PGlite and an in-memory S3.

import assert from 'node:assert/strict';
import { gunzipSync } from 'node:zlib';
import { afterAll, beforeAll, describe, it } from 'vitest';
import { and, asc, eq } from 'drizzle-orm';

import {
  portalApiKeys,
  portalProjects,
  projects,
  reportDeliveries,
  reportFiles,
  reportTemplates,
  reportTemplateVersions,
  reports,
  teamEntitlements,
  type Db
} from 'db';
import { rollupProjectDay } from 'db/rollups';
import { archiveDay } from 'db/archive';
import {
  comparisonSpans,
  createPortal,
  createRecordSet,
  insertTrace,
  MemoryS3,
  QUOTED_PLANS,
  setTeamFeatures,
  testDatabase,
  type TestDb
} from 'db/testFixtures';
import type { ReportSnapshot } from '../engine/compute';
import type { TemplateDefinition } from '../engine/definition';
import { eachDay } from '../engine/periods';
import {
  createExport,
  createReports,
  generateReport,
  ReportCannotGenerate
} from './generate';
import { claimNextReport } from './queue';
import { setTemplatePortals } from './targets';
import { s3Store } from './store';
import {
  buildExport,
  buildRecords,
  csvColumnsOf,
  IssuedFiles
} from './records';
import { NO_LABELS } from '../engine/compute';
import { LARGE_EXPORT_ROWS, queueExportDeliveries } from './deliveries';
import { sha256 } from './prepare';

const NOW = new Date('2026-10-01T06:00:00Z');

let close: () => Promise<void>;
let db: Db;
let raw: TestDb;
let project: string;
let team: string;
let user: string;
let set: string;
let portal: string;
let s3: MemoryS3;

const deps = () => ({
  db,
  s3: s3 as never,
  store: s3Store(s3, 'assets'),
  bucket: 'assets',
  appUrl: 'https://app.example.com',
  now: () => NOW
});

const MONTHLY: TemplateDefinition = {
  scope: [],
  period: { kind: 'previous_month' },
  includeTraces: true,
  blocks: [
    { id: 'cover', type: 'cover', title: 'Monthly audit pack' },
    { id: 'how', type: 'methodology' },
    { id: 'integrity', type: 'data_integrity' }
  ],
  records: [
    {
      id: 'quotes',
      title: 'Plans quoted',
      totals: ['annual_cost'],
      view: {
        recordSet: '',
        columns: [
          { field: 'comparison_id' },
          { field: 'plan_id' },
          { field: 'annual_cost' }
        ],
        filters: [],
        sort: [{ field: 'annual_cost', dir: 'desc' }]
      }
    }
  ]
};

beforeAll(async () => {
  const setup = await testDatabase();
  raw = setup.db;
  db = setup.db as unknown as Db;
  project = setup.project;
  team = setup.team;
  user = setup.user;
  close = () => setup.client.close();
  s3 = new MemoryS3();
  await raw
    .update(projects)
    .set({ dateCreated: new Date('2026-01-01T00:00:00Z') })
    .where(eq(projects.id, project));
  set = await createRecordSet(raw, project, 'Quoted plans', QUOTED_PLANS);
  portal = await createPortal(raw, {
    project,
    team,
    slug: 'northwind',
    metadataFilter: { Client: 'NORTHWIND' }
  });
  MONTHLY.records![0] = {
    ...MONTHLY.records![0],
    view: { ...MONTHLY.records![0].view, recordSet: set }
  };

  await insertTrace(raw, {
    project,
    metadata: { 'Quote ID': 'c1', Client: 'NORTHWIND' },
    dateCreated: new Date('2026-09-14T03:00:00Z'),
    spans: comparisonSpans([
      { id: 'A1', retailer: 'Initech', cost: '$100.00' },
      { id: 'O1', retailer: 'Globex', cost: '$300.00', public: false }
    ])
  });
  await insertTrace(raw, {
    project,
    metadata: { 'Quote ID': 'c2', Client: 'NORTHWIND' },
    dateCreated: new Date('2026-09-30T03:00:00Z'),
    spans: comparisonSpans([{ id: 'A2', retailer: 'Initech', cost: '$200.00' }])
  });
  await insertTrace(raw, {
    project,
    metadata: { 'Quote ID': 'c3', Client: 'OTHER' },
    dateCreated: new Date('2026-09-30T04:00:00Z'),
    spans: comparisonSpans([{ id: 'E3', retailer: 'Umbrella', cost: '$50.00' }])
  });
  // Rolled up through September; mid-September archived, the 30th not yet.
  for (const date of [...eachDay({ start: '2026-08-01', end: '2026-09-30' })]) {
    const dayStart = new Date(`${date}T00:00:00Z`);
    const dayEnd = new Date(dayStart.getTime() + 24 * 60 * 60 * 1000);
    await rollupProjectDay(db as never, {
      project,
      date,
      dayStart,
      dayEnd,
      timezone: 'UTC'
    });
    if (date === '2026-09-14') {
      await archiveDay(db as never, s3, 'assets', {
        project,
        date,
        dayStart,
        dayEnd
      });
    }
  }
});

afterAll(async () => {
  await close();
});

async function template(
  definition: TemplateDefinition,
  portalId: string | null
) {
  const [row] = await raw
    .insert(reportTemplates)
    .values({ project, name: 'Audit pack' })
    .returning({ id: reportTemplates.id });
  await raw
    .insert(reportTemplateVersions)
    .values({ template: row.id, version: 1, definition });
  await setTemplatePortals(db, row.id, {
    allPortals: false,
    portals: portalId ? [portalId] : []
  });
  return row.id;
}

async function generated(reportId: string) {
  const result = await generateReport(deps(), reportId);
  const [row] = await raw
    .select()
    .from(reports)
    .where(eq(reports.id, reportId));
  const issued = await raw
    .select()
    .from(reportFiles)
    .where(eq(reportFiles.report, reportId))
    .orderBy(asc(reportFiles.kind));
  const snapshot = JSON.parse(
    s3.objects.get(row.snapshotPath!)!.toString()
  ) as ReportSnapshot & Record<string, unknown>;
  return { result, row, issued, snapshot };
}

function planAndCost(lines: string[]) {
  const header = lines[0].replace(/^\uFEFF/, '').split(',');
  const plan = header.indexOf('Plan ID');
  const cost = header.indexOf('Annual cost');
  return lines.slice(1).map((l) => {
    const cells = l.split(',');
    return [cells[plan], cells[cost]];
  });
}

describe('a summary with records', () => {
  it('issues the CSV, manifest and traces, bound into the snapshot', async () => {
    const [id] = await createReports(db, {
      templateId: await template(MONTHLY, null),
      triggeredBy: user,
      now: NOW
    });
    const { result, row, issued, snapshot } = await generated(id);
    assert.equal(result, 'complete', row.errorMessage ?? '');
    assert.deepEqual(row.recordSets, [set]);
    assert.deepEqual(
      issued.map((f) => f.kind),
      ['csv', 'manifest', 'traces']
    );
    for (const file of issued) {
      assert.equal(sha256(s3.objects.get(file.path!)!), file.sha256, file.kind);
    }
    assert.deepEqual(
      snapshot.files?.map((f) => [f.kind, f.sha256]),
      [
        ['csv', issued[0].sha256],
        ['manifest', issued[1].sha256],
        ['traces', issued[2].sha256]
      ]
    );

    const csv = s3.objects.get(issued[0].path!)!.toString('utf8');
    const lines = csv.trimEnd().split('\n');
    assert.equal(lines.length, 5);
    // The block's columns first, then every other field.
    assert.match(
      lines[0],
      /^\uFEFFTrace ID,Item,Time \(UTC\),Local date,Workflow,Environment,Status,Definition version,Comparison,Plan ID,Annual cost,Client,Postcode,Reference price,Plans found,Alerts$/
    );
    assert.deepEqual(planAndCost(lines), [
      ['O1', '300.00'],
      ['A2', '200.00'],
      ['A1', '100.00'],
      ['E3', '50.00']
    ]);

    const block = snapshot.records?.[0];
    assert.ok(block);
    assert.equal(block.total, 4);
    assert.equal(block.traces, 3);
    assert.deepEqual(block.totals, [
      {
        field: 'annual_cost',
        label: 'Annual cost',
        type: 'money',
        value: '650.00'
      }
    ]);

    const how = snapshot.blocks.find((b) => b.type === 'methodology');
    assert.ok(how && how.type === 'methodology');
    assert.deepEqual(
      how.sets[0].fields.map((f) => [f.key, f.source]),
      // Every field in the CSV, not only those leading it.
      [
        ['comparison_id', 'Run metadata “Quote ID”'],
        ['client', 'Run metadata “Client”'],
        ['postcode', 'Table “Current bill data”, row “Postcode”'],
        [
          'ref_price',
          'Table “Reference price”, row 1, column “Benchmark price ($)”'
        ],
        ['plans_found', 'Step “CDR plans”, output /text'],
        ['plan_id', 'The name of the record’s own step'],
        [
          'annual_cost',
          'The record’s own table, row “Annual cost (incl. GST)”'
        ],
        ['alerts', 'The errors and warnings it raised']
      ]
    );
    assert.deepEqual(how.sets[0].versions, [1]);

    const integrity = snapshot.blocks.find((b) => b.type === 'data_integrity');
    assert.ok(integrity && integrity.type === 'data_integrity');
    assert.equal(integrity.sets[0].records, 4);
    assert.equal(integrity.sets[0].withProblems, 0);
    // The 30th's two runs weren't archived, so they were read live.
    assert.equal(integrity.notArchived, 2);

    // The manifest lists covered traces in trace order; the bundle holds exactly
    // those, archived then live.
    const manifest = JSON.parse(
      s3.objects.get(issued[1].path!)!.toString()
    ) as {
      traces: { trace: string; sha256: string }[];
    };
    assert.equal(manifest.traces.length, 3);
    assert.deepEqual(
      manifest.traces.map((t) => t.trace),
      manifest.traces.map((t) => t.trace).sort()
    );
    const bundle = s3.objects.get(issued[2].path!)!;
    const traces = gunzipSync(bundle).toString('utf8').trimEnd().split('\n');
    assert.deepEqual(
      traces.map((t) => sha256(t)).sort(),
      manifest.traces.map((t) => t.sha256).sort()
    );
    assert.ok(row.pdfPath, 'the summary has its PDF');
  });

  it('leaves the records out for a team without them, keeping the rest', async () => {
    await setTeamFeatures(raw, team, { auditRecords: false });
    try {
      const [id] = await createReports(db, {
        templateId: await template(MONTHLY, null),
        triggeredBy: user,
        now: NOW
      });
      const { result, row, issued, snapshot } = await generated(id);
      assert.equal(result, 'complete', row.errorMessage ?? '');
      assert.deepEqual(
        snapshot.blocks.map((b) => b.type),
        ['cover']
      );
      assert.deepEqual(issued, [], 'no CSV, manifest or trace bundle');
      assert.ok(row.pdfPath, 'the summary still has its PDF');
    } finally {
      await raw.delete(teamEntitlements);
    }
  });

  it("shows a portal only its client's records and the fields it may see", async () => {
    const [id] = await createReports(db, {
      templateId: await template(MONTHLY, portal),
      triggeredBy: user,
      now: NOW
    });
    const { result, row, issued, snapshot } = await generated(id);
    assert.equal(result, 'complete', row.errorMessage ?? '');
    const csv = s3.objects
      .get(issued[0].path!)!
      .toString('utf8')
      .trimEnd()
      .split('\n');
    // OTHER's comparison and Globex's private plan are out.
    assert.deepEqual(planAndCost(csv), [
      ['A2', '200.00'],
      ['A1', '100.00']
    ]);
    // Hashed as the portal sees it: without the private plan's span.
    const bundle = gunzipSync(s3.objects.get(issued[2].path!)!).toString(
      'utf8'
    );
    assert.equal(bundle.includes('Globex'), false);
    const block = snapshot.records?.[0];
    assert.ok(block);
    assert.equal(block.total, 2);
  });

  it('fails, saying why, when its records read a field the portal may not see', async () => {
    const definition: TemplateDefinition = {
      ...MONTHLY,
      records: MONTHLY.records!.map((r) => ({
        ...r,
        view: { ...r.view, columns: [{ field: 'nope' }] }
      }))
    };
    const [id] = await createReports(db, {
      templateId: await template(definition, portal),
      triggeredBy: user,
      now: NOW
    });
    assert.equal(await generateReport(deps(), id), 'failed');
    const [row] = await raw.select().from(reports).where(eq(reports.id, id));
    assert.match(
      row.errorMessage ?? '',
      /"nope", which isn't a field of this record set/
    );
  });
});

describe('exports', () => {
  const view = () => ({
    recordSet: set,
    columns: [{ field: 'comparison_id' }, { field: 'annual_cost' }],
    filters: [],
    sort: []
  });

  it('issues a hashed CSV and manifest, with no PDF, kept 90 days', async () => {
    const id = await createExport(db, {
      projectId: project,
      portalId: portal,
      triggeredBy: user,
      definition: {
        view: view(),
        range: { start: '2026-09-01', end: '2026-09-30' }
      },
      now: NOW
    });
    const claimed = await claimNextReport(db, NOW, 'summaries');
    assert.equal(
      claimed?.id === id,
      false,
      'the summaries lane leaves exports alone'
    );
    const { result, row, issued, snapshot } = await generated(id);
    assert.equal(result, 'complete', row.errorMessage ?? '');
    assert.equal(row.kind, 'export');
    assert.equal(row.pdfPath, null);
    assert.deepEqual(
      issued.map((f) => f.kind),
      ['csv', 'manifest']
    );
    assert.equal(snapshot.kind, 'export');
    assert.equal(snapshot.total, 2);
    assert.equal(
      row.dateExpires?.toISOString(),
      new Date(NOW.getTime() + 90 * 24 * 60 * 60 * 1000).toISOString()
    );
  });

  it('refuses a view its audience may not use, or impossible dates', async () => {
    await assert.rejects(
      createExport(db, {
        projectId: project,
        portalId: portal,
        triggeredBy: user,
        definition: {
          view: { ...view(), sort: [{ field: 'postcode', dir: 'asc' }] },
          range: { start: '2026-09-01', end: '2026-09-30' }
        },
        now: NOW
      }),
      ReportCannotGenerate
    );
    await assert.rejects(
      createExport(db, {
        projectId: project,
        portalId: null,
        triggeredBy: user,
        definition: {
          view: view(),
          range: { start: '2026-09-30', end: '2026-09-01' }
        },
        now: NOW
      }),
      /wrong way round/
    );
  });

  it('counts days not rolled up yet toward the row cap', async () => {
    // Today (the 1st) isn't rolled up: its run is read live.
    await insertTrace(raw, {
      project,
      metadata: { 'Quote ID': 'c4', Client: 'NORTHWIND' },
      dateCreated: new Date('2026-10-01T02:00:00Z'),
      spans: comparisonSpans([{ id: 'L1', retailer: 'Initech', cost: '$1.00' }])
    });
    const inTx = <T>(fn: (tx: Db) => Promise<T>) =>
      raw.transaction((tx) => fn(tx as unknown as Db));
    const ctx = (tx: Db) => ({
      db: tx,
      s3: s3 as never,
      bucket: 'assets',
      files: new IssuedFiles(s3Store(s3, 'assets'), `reports/${project}/cap`),
      projectId: project,
      reportId: '00000000-0000-0000-0000-000000000001',
      scope: { project, portal: null },
      labels: NO_LABELS,
      range: { start: '2026-09-01', end: '2026-10-01' },
      liveDays: ['2026-10-01'],
      timezone: 'UTC'
    });
    // Four stored records and one live.
    await assert.rejects(
      inTx((tx) => buildExport(ctx(tx), { view: view(), maxRows: 4 })),
      /more than 4 rows/
    );
    const built = await inTx((tx) =>
      buildExport(ctx(tx), { view: view(), maxRows: 5 })
    );
    assert.equal(built.summary.total, 5);
    assert.equal(built.summary.live, true);

    // A report's records are capped the same way.
    const definition = {
      blocks: [],
      records: [{ id: 'quotes', title: 'Plans quoted', view: view() }]
    };
    await assert.rejects(
      inTx((tx) => buildRecords(ctx(tx), definition, 4)),
      /This report's records have more than 4 rows between them/
    );
    const { records } = await inTx((tx) =>
      buildRecords(ctx(tx), definition, 5)
    );
    assert.equal(records[0].total, 5);
    // The cap is across the report's records: two of 5 rows each need 10.
    const twice = {
      blocks: [],
      records: [
        ...definition.records,
        { id: 'again', title: 'Again', view: view() }
      ]
    };
    await assert.rejects(
      inTx((tx) => buildRecords(ctx(tx), twice, 9)),
      /more than 9 rows between them/
    );
    const both = await inTx((tx) => buildRecords(ctx(tx), twice, 10));
    assert.deepEqual(
      both.records.map((r) => r.total),
      [5, 5]
    );
  });

  it('is claimed only by the exports lane', async () => {
    const id = await createExport(db, {
      projectId: project,
      portalId: null,
      triggeredBy: user,
      definition: {
        view: view(),
        range: { start: '2026-09-01', end: '2026-09-30' }
      },
      now: NOW
    });
    assert.equal((await claimNextReport(db, NOW, 'exports'))?.id, id);
  });

  it("deletes what an attempt stored when it doesn't complete", async () => {
    const id = await createExport(db, {
      projectId: project,
      portalId: null,
      triggeredBy: user,
      definition: {
        view: view(),
        range: { start: '2026-09-01', end: '2026-09-30' }
      },
      now: NOW
    });
    // The CSV and manifest are stored, then the snapshot can't be.
    const store = s3Store(s3, 'assets');
    const failing = {
      ...store,
      put: async () => {
        throw new Error('S3 unavailable');
      }
    };
    await assert.rejects(
      generateReport({ ...deps(), store: failing }, id),
      /S3 unavailable/
    );
    assert.deepEqual(
      [...s3.objects.keys()].filter((key) => key.includes(id)),
      []
    );
    const [row] = await db.select().from(reports).where(eq(reports.id, id));
    assert.equal(row.status, 'pending', 'left for a retry');
  });

  it('emails whoever asked for a large export when it is ready', async () => {
    const exportFor = async () => {
      const id = await createExport(db, {
        projectId: project,
        portalId: portal,
        triggeredBy: user,
        definition: {
          view: view(),
          range: { start: '2026-09-01', end: '2026-09-30' },
          name: 'By retailer'
        },
        now: NOW
      });
      assert.equal((await generated(id)).result, 'complete');
      return id;
    };
    const small = await exportFor();
    const large = await exportFor();
    const rowsIn = (kind: 'csv' | 'manifest', rows: number) =>
      db
        .update(reportFiles)
        .set({ rows })
        .where(and(eq(reportFiles.report, large), eq(reportFiles.kind, kind)));
    await rowsIn('csv', LARGE_EXPORT_ROWS);
    await rowsIn('manifest', 1234);

    assert.equal(await queueExportDeliveries({ db }, NOW), 1);
    const queued = await db
      .select()
      .from(reportDeliveries)
      .where(eq(reportDeliveries.report, large));
    assert.equal(queued.length, 1);
    assert.equal(queued[0].audience, 'portal');
    assert.equal(queued[0].user, user);
    assert.deepEqual(
      (queued[0].payload as { export?: unknown; title: string }).export,
      { rows: LARGE_EXPORT_ROWS, traces: 1234 }
    );
    assert.equal((queued[0].payload as { title: string }).title, 'By retailer');
    assert.equal(
      (
        await db
          .select()
          .from(reportDeliveries)
          .where(eq(reportDeliveries.report, small))
      ).length,
      0
    );
    // Each export is looked at once.
    assert.equal(await queueExportDeliveries({ db }, NOW), 0);
  });

  // Asked for through the Portal API: the key's, with no one to email.
  it("records which portal API key asked, and emails no one when it's large", async () => {
    const [link] = await db
      .select({ portal: portalProjects.portal })
      .from(portalProjects)
      .where(eq(portalProjects.id, portal));
    const [key] = await db
      .insert(portalApiKeys)
      .values({
        portal: link.portal,
        name: 'Client site',
        keyId: 'exportkey',
        keySecret: 'hash'
      })
      .returning();
    const id = await createExport(db, {
      projectId: project,
      portalId: portal,
      triggeredBy: null,
      triggeredByApiKey: key.id,
      definition: {
        view: view(),
        range: { start: '2026-09-01', end: '2026-09-30' }
      },
      now: NOW
    });
    const { result, row } = await generated(id);
    assert.equal(result, 'complete', row.errorMessage ?? '');
    assert.equal(row.scheduled, false, 'asked for, not scheduled');
    assert.equal(row.triggeredBy, null);
    assert.equal(row.triggeredByApiKey, key.id);

    await db
      .update(reportFiles)
      .set({ rows: LARGE_EXPORT_ROWS })
      .where(and(eq(reportFiles.report, id), eq(reportFiles.kind, 'csv')));
    await queueExportDeliveries({ db }, NOW);
    assert.deepEqual(
      await db
        .select()
        .from(reportDeliveries)
        .where(eq(reportDeliveries.report, id)),
      []
    );
  });
});

describe('csvColumnsOf', () => {
  it("leaves out a view column that's one of the CSV's leading columns", () => {
    assert.deepEqual(
      csvColumnsOf(
        [
          { field: 'time', label: 'Time', type: 'datetime' },
          { field: 'plan_id', label: 'Plan ID', type: 'id' }
        ],
        [{ field: 'cost', label: 'Cost', type: 'money' }]
      ),
      [
        { field: 'plan_id', header: 'Plan ID', type: 'id' },
        { field: 'cost', header: 'Cost', type: 'money' }
      ]
    );
  });
});
