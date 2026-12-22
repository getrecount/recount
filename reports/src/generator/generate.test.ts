// Against a real Postgres (PGlite), so the queries and day-finality SQL are
// exercised, not stubbed.

import assert from 'node:assert/strict';
import path from 'node:path';
import { afterAll, beforeAll, describe, it } from 'vitest';
import { PGlite } from '@electric-sql/pglite';
import { and, eq, sql } from 'drizzle-orm';
import { drizzle } from 'drizzle-orm/pglite';
import { migrate } from 'drizzle-orm/pglite/migrator';

import {
  projectExceptionLog,
  projectSummaryDays,
  projectTraceSummaries,
  projects,
  reportLabels,
  reportTemplateVersions,
  reportTemplates,
  reports,
  spans,
  setTeamEntitlements,
  UNLIMITED_ENTITLEMENTS,
  type ReportRetention,
  teams,
  traces,
  users,
  type Db
} from 'db';
import { insertPortals, MemoryS3 } from 'db/testFixtures';
import type { ReportSnapshot } from '../engine/compute';
import { defaultTemplate } from '../engine/defaults';
import type { TemplateDefinition } from '../engine/definition';
import { sampleData } from '../engine/fixtures';
import { eachDay, type DateRange } from '../engine/periods';
import { loadLiveDays, TooMuchLiveData } from '../engine/data';
import {
  ReportCannotGenerate,
  ReportNotReady,
  createReports,
  findSentPrevious,
  generateReport,
  withEntitledBlocks,
  type Store
} from './generate';
import { setTemplatePortals } from './targets';
import { localDate, sha256 } from './prepare';
import { s3Store } from './store';

const teamOf = (project: string) =>
  sql<string>`(select team from projects where id = ${project})`;

// 07:00 in London on 1 October: the monthly report covers September.
const NOW = new Date('2026-10-01T06:00:00Z');
const TIMEZONE = 'Europe/London';
const SEPTEMBER = { start: '2026-09-01', end: '2026-09-30' };
const AUGUST = { start: '2026-08-01', end: '2026-08-31' };

let client: PGlite;
let db: Db;
let owner: string;
let seq = 0;

beforeAll(async () => {
  client = new PGlite();
  const pg = drizzle(client);
  await migrate(pg, {
    migrationsFolder: path.join(import.meta.dirname, '../../../db/drizzle')
  });
  db = pg as unknown as Db;
  [{ id: owner }] = await db
    .insert(users)
    .values({
      firstName: 'Ada',
      lastName: 'Admin',
      email: 'ada@example.com'
    })
    .returning({ id: users.id });
});

afterAll(async () => {
  await client.close();
});

function memoryStore() {
  const s3 = new MemoryS3();
  return { files: s3.objects, store: s3Store(s3, 'assets') };
}

function deps(store: Store) {
  return {
    db,
    // Only used for portal logos.
    s3: null as never,
    store,
    bucket: 'assets',
    appUrl: 'https://app.example.com',
    now: () => NOW
  };
}

async function seedProject(opts: { created?: string } = {}) {
  seq += 1;
  const [team] = await db
    .insert(teams)
    .values({ slug: `team-${seq}`, name: 'Northwind Automation', owner })
    .returning({ id: teams.id });
  const [project] = await db
    .insert(projects)
    .values({
      slug: `project-${seq}`,
      name: 'Acme Logistics',
      team: team.id,
      timezone: TIMEZONE,
      dateCreated: new Date(opts.created ?? '2026-01-01T00:00:00Z')
    })
    .returning({ id: projects.id });
  return project.id;
}

async function seedTemplate(
  project: string,
  opts: {
    definition?: TemplateDefinition;
    portal?: string;
    portals?: string[];
    allPortals?: boolean;
    deleted?: boolean;
  } = {}
) {
  const [template] = await db
    .insert(reportTemplates)
    .values({
      project,
      name: 'Monthly health',
      dateDeleted: opts.deleted ? new Date() : null
    })
    .returning({ id: reportTemplates.id });
  await db.insert(reportTemplateVersions).values({
    template: template.id,
    version: 1,
    definition: opts.definition ?? defaultTemplate('monthly_health').definition
  });
  await setTemplatePortals(db, template.id, {
    allPortals: opts.allPortals ?? false,
    portals: opts.portals ?? (opts.portal ? [opts.portal] : [])
  });
  return template.id;
}

// Rolls the days up as summarise would.
async function rollUp(
  project: string,
  range: DateRange,
  opts: { lateWriteOn?: string } = {}
) {
  const rolled = new Date('2026-09-15T00:00:00Z');
  await db.insert(projectSummaryDays).values(
    eachDay(range).map((date) => ({
      project,
      date,
      rollCount: 1,
      dateRolled: rolled,
      timezone: TIMEZONE,
      lateWriteAt:
        date === opts.lateWriteOn ? new Date('2026-09-20T00:00:00Z') : null
    }))
  );
  const data = sampleData(range, 1);
  await db
    .insert(projectTraceSummaries)
    .values(data.rollups.map((r) => ({ ...r, project, portal: null })));
  await db.insert(projectExceptionLog).values(
    data.exceptions.map((e) => ({
      ...e,
      trace: sha256(`${project}-${e.trace}`)
        .slice(0, 32)
        .replace(/(.{8})(.{4})(.{4})(.{4})(.{12})/, '$1-$2-$3-$4-$5'),
      project,
      dateCreated: new Date(e.dateCreated)
    }))
  );
}

async function reportRow(id: string) {
  const [row] = await db.select().from(reports).where(eq(reports.id, id));
  return row;
}

describe('withEntitledBlocks', () => {
  const definition: TemplateDefinition = {
    scope: [],
    period: { kind: 'previous_month' },
    blocks: [
      { id: 'cover', type: 'cover', title: 'Audit pack' },
      { id: 'how', type: 'methodology' },
      { id: 'checks', type: 'data_integrity' }
    ],
    records: [
      {
        id: 'quotes',
        title: 'Quotes',
        view: {
          recordSet: 's',
          columns: [{ field: 'plan_id' }],
          filters: [],
          sort: []
        }
      }
    ],
    includeTraces: true
  };

  it('leaves records, and the blocks describing them, out without them', () => {
    const withoutRecords = {
      ...UNLIMITED_ENTITLEMENTS,
      features: { ...UNLIMITED_ENTITLEMENTS.features, auditRecords: false }
    };
    assert.deepEqual(withEntitledBlocks(definition, withoutRecords), {
      scope: [],
      period: { kind: 'previous_month' },
      blocks: [{ id: 'cover', type: 'cover', title: 'Audit pack' }]
    });
  });

  it('keeps them with it', () => {
    assert.equal(
      withEntitledBlocks(definition, UNLIMITED_ENTITLEMENTS),
      definition
    );
  });
});

describe('createReports', () => {
  it('queues the previous month for a monthly template', async () => {
    const project = await seedProject();
    await rollUp(project, SEPTEMBER);
    const template = await seedTemplate(project);
    const [id] = await createReports(db, {
      templateId: template,
      triggeredBy: owner,
      now: NOW
    });
    const row = await reportRow(id);
    assert.equal(row.status, 'pending');
    assert.equal(row.templateVersion, 1);
    assert.equal(row.scheduled, false);
    // Midnight to midnight in London, which is UTC+1 in September.
    assert.equal(row.periodStart.toISOString(), '2026-08-31T23:00:00.000Z');
    assert.equal(row.periodEnd.toISOString(), '2026-09-30T23:00:00.000Z');
    assert.equal(row.timezone, TIMEZONE);
  });

  it('queues one report for each portal the template is for', async () => {
    const project = await seedProject();
    await rollUp(project, SEPTEMBER);
    const [acme, globex] = await insertPortals(db, [
      {
        project,
        team: teamOf(project),
        name: 'Acme',
        slug: 'acme',
        metadataFilter: { Client: 'ACME' }
      },
      { project, team: teamOf(project), name: 'Globex', slug: 'globex' }
    ]);
    const template = await seedTemplate(project, {
      portals: [globex.id, acme.id]
    });
    const ids = await createReports(db, {
      templateId: template,
      triggeredBy: owner,
      now: NOW
    });
    const rows = await Promise.all(ids.map(reportRow));
    // In portal name order.
    assert.deepEqual(
      rows.map((r) => r.portal),
      [acme.id, globex.id]
    );
    assert.deepEqual(
      rows.map((r) => (r.resolvedFilter as { portal: unknown }).portal),
      [
        { metadataFilter: { Client: 'ACME' }, sharedWorkflows: [] },
        { metadataFilter: null, sharedWorkflows: [] }
      ]
    );
    assert.ok(
      rows.every(
        (r) => r.periodStart.getTime() === rows[0].periodStart.getTime()
      )
    );

    // Every portal: these two, and any added later.
    const every = await seedTemplate(project, { allPortals: true });
    assert.equal(
      (
        await createReports(db, {
          templateId: every,
          triggeredBy: owner,
          now: NOW
        })
      ).length,
      2
    );
  });

  it("refuses what can't be generated", async () => {
    const project = await seedProject();
    const refuses = async (templateId: string, message: RegExp) =>
      assert.rejects(
        createReports(db, { templateId, triggeredBy: owner, now: NOW }),
        (err: Error) =>
          err instanceof ReportCannotGenerate && message.test(err.message)
      );

    await refuses(await seedTemplate(project, { deleted: true }), /not found/);
    await refuses(
      await seedTemplate(project, {
        definition: {
          ...defaultTemplate('monthly_health').definition,
          period: { kind: 'custom', start: '2026-09-20', end: '2026-10-02' }
        }
      }),
      /hasn't ended/
    );
    await refuses(
      await seedTemplate(project, {
        definition: {
          ...defaultTemplate('activity_record').definition,
          blocks: [
            {
              id: 'chart',
              type: 'chart',
              title: 'Runs',
              kind: 'bar',
              query: {
                groupBy: { time: 'week' },
                series: [{ aggregate: 'count' }, { aggregate: 'error_count' }]
              }
            }
          ]
        }
      }),
      /one count or duration and one rate/
    );
    await refuses(
      await seedTemplate(project, { allPortals: true }),
      /every portal, and the project has none yet/
    );
  });

  it('refuses outright when older days were never rolled up', async () => {
    // Summarise only catches up the last week, so these never will be.
    const project = await seedProject();
    await rollUp(project, { start: '2026-09-10', end: SEPTEMBER.end });
    await assert.rejects(
      createReports(db, {
        templateId: await seedTemplate(project),
        triggeredBy: owner,
        now: NOW
      }),
      (err: Error) =>
        err instanceof ReportCannotGenerate &&
        /9 days of this period \(from 2026-09-01\) were never summarised/.test(
          err.message
        )
    );
  });

  it('queues a period whose last days are not rolled up yet', async () => {
    // On demand, those days are read from their traces at generation.
    const project = await seedProject();
    await rollUp(project, { start: SEPTEMBER.start, end: '2026-09-29' });
    const [id] = await createReports(db, {
      templateId: await seedTemplate(project),
      triggeredBy: owner,
      now: NOW
    });
    assert.equal((await reportRow(id)).status, 'pending');
  });
});

describe('generateReport', () => {
  it('computes, renders, hashes and stores the report', async () => {
    const project = await seedProject();
    await rollUp(project, { start: AUGUST.start, end: SEPTEMBER.end });
    const [id] = await createReports(db, {
      templateId: await seedTemplate(project),
      triggeredBy: owner,
      now: NOW
    });
    const { files, store } = memoryStore();

    assert.equal(await generateReport(deps(store), id), 'complete');

    const row = await reportRow(id);
    assert.equal(row.status, 'complete');
    assert.equal(row.final, true);
    assert.equal(row.errorMessage, null);
    const pdf = files.get(row.pdfPath!)!;
    const snapshotJson = files.get(row.snapshotPath!)!.toString();
    assert.equal(pdf.subarray(0, 5).toString(), '%PDF-');
    assert.equal(row.pdfHash, sha256(pdf));
    assert.equal(row.snapshotHash, sha256(snapshotJson));
    assert.match(row.pdfPath!, new RegExp(`^reports/${project}/${id}/`));
    // Default retention: a year from generation.
    assert.equal(row.dateExpires?.toISOString(), '2027-10-01T06:00:00.000Z');

    const snapshot = JSON.parse(snapshotJson) as ReportSnapshot;
    assert.deepEqual(
      [snapshot.period.start, snapshot.period.end],
      [SEPTEMBER.start, SEPTEMBER.end]
    );
    assert.equal(snapshot.hasPrevious, true);
    assert.equal(row.attentionCount, snapshot.attentionCount);
    const kpis = snapshot.blocks.find((b) => b.type === 'kpis')!;
    const expectedRuns = sampleData(SEPTEMBER, 1).rollups.reduce(
      (n, r) => n + r.totalTraces,
      0
    );
    assert.equal(kpis.type === 'kpis' && kpis.tiles[0].value, expectedRuns);
  });

  it('reads only the project-level rollups, never a portal’s', async () => {
    const project = await seedProject();
    await rollUp(project, { start: AUGUST.start, end: SEPTEMBER.end });
    const [portal] = await insertPortals(db, {
      project,
      team: teamOf(project),
      name: 'Acme',
      slug: 'acme'
    });
    await db.insert(projectTraceSummaries).values({
      project,
      portal: portal.id,
      date: '2026-09-10',
      environment: 'production',
      name: 'Portal only',
      totalTraces: 99999,
      errorTraces: 0,
      warnTraces: 0,
      durationSumMs: 0,
      durations: [],
      errorReasons: {}
    });
    const [id] = await createReports(db, {
      templateId: await seedTemplate(project),
      triggeredBy: owner,
      now: NOW
    });
    const { files, store } = memoryStore();
    await generateReport(deps(store), id);

    const snapshotJson = files.get((await reportRow(id)).snapshotPath!)!;
    assert.doesNotMatch(snapshotJson.toString(), /Portal only/);
    const snapshot = JSON.parse(snapshotJson.toString()) as ReportSnapshot;
    const kpis = snapshot.blocks.find((b) => b.type === 'kpis');
    assert.equal(
      kpis?.type === 'kpis' && kpis.tiles[0].value,
      sampleData(SEPTEMBER, 1).rollups.reduce((n, r) => n + r.totalTraces, 0)
    );
  });

  it("applies the project's labels and records them in the snapshot", async () => {
    const project = await seedProject();
    await rollUp(project, { start: AUGUST.start, end: SEPTEMBER.end });
    const [portal] = await insertPortals(db, {
      project,
      team: teamOf(project),
      name: 'Acme',
      slug: 'acme'
    });
    await db.insert(reportLabels).values([
      {
        project,
        kind: 'workflow',
        raw: 'Invoice processing',
        label: 'Invoices'
      },
      {
        project,
        kind: 'reason',
        raw: 'Invoice processing error',
        label: 'Invoice could not be read'
      },
      // A portal's override isn't used for a project report.
      {
        project,
        portal: portal.id,
        kind: 'workflow',
        raw: 'Email triage',
        label: 'Portal name'
      }
    ]);
    const [id] = await createReports(db, {
      templateId: await seedTemplate(project),
      triggeredBy: owner,
      now: NOW
    });
    const { files, store } = memoryStore();
    await generateReport(deps(store), id);

    const snapshot = JSON.parse(
      files.get((await reportRow(id)).snapshotPath!)!.toString()
    ) as ReportSnapshot;
    assert.deepEqual(snapshot.labels, {
      workflow: { 'Invoice processing': 'Invoices' },
      reason: { 'Invoice processing error': 'Invoice could not be read' }
    });
    // Raw values stay raw in the snapshot; rows carry the label to show.
    const table = snapshot.blocks.find((b) => b.type === 'table');
    const row =
      table?.type === 'table' && table.result.grouped
        ? table.result.rows.find((r) => r.key === 'Invoice processing')
        : undefined;
    assert.equal(row?.label, 'Invoices');
  });

  it('does nothing for a report already generated', async () => {
    const project = await seedProject();
    await rollUp(project, { start: AUGUST.start, end: SEPTEMBER.end });
    const [id] = await createReports(db, {
      templateId: await seedTemplate(project),
      triggeredBy: owner,
      now: NOW
    });
    await generateReport(deps(memoryStore().store), id);
    const first = await reportRow(id);

    const { files, store } = memoryStore();
    assert.equal(await generateReport(deps(store), id), 'skipped');
    assert.equal(files.size, 0);
    assert.deepEqual(await reportRow(id), first);
  });

  it('waits, and says why, while days of the period are not rolled up', async () => {
    const project = await seedProject();
    await rollUp(project, { start: AUGUST.start, end: '2026-09-28' });
    // Queued anyway, as a scheduler might, or before a re-roll cleared the days.
    const [{ id }] = await db
      .insert(reports)
      .values({
        project,
        template: await seedTemplate(project),
        templateVersion: 1,
        scheduled: true,
        periodStart: new Date('2026-08-31T23:00:00Z'),
        periodEnd: new Date('2026-09-30T23:00:00Z'),
        timezone: TIMEZONE,
        resolvedFilter: {},
        final: false
      })
      .returning({ id: reports.id });
    const { files, store } = memoryStore();

    await assert.rejects(generateReport(deps(store), id), ReportNotReady);

    const row = await reportRow(id);
    assert.equal(row.status, 'pending');
    assert.equal(row.errorMessage, 'Not rolled up yet: 2026-09-29, 2026-09-30');
    assert.equal(files.size, 0);
  });

  it('records a retryable error and leaves the report to the retries', async () => {
    const project = await seedProject();
    await rollUp(project, { start: AUGUST.start, end: SEPTEMBER.end });
    const [id] = await createReports(db, {
      templateId: await seedTemplate(project),
      triggeredBy: owner,
      now: NOW
    });
    const unavailable = async () => {
      throw new Error('S3 unavailable');
    };
    const failing: Store = {
      put: unavailable,
      get: unavailable,
      delete: unavailable,
      upload: () => ({
        write: unavailable,
        finish: unavailable,
        abort: unavailable
      })
    };

    await assert.rejects(generateReport(deps(failing), id), /S3 unavailable/);
    const row = await reportRow(id);
    assert.equal(row.status, 'pending');
    assert.equal(row.errorMessage, 'S3 unavailable');

    // The next attempt succeeds and clears it.
    assert.equal(
      await generateReport(deps(memoryStore().store), id),
      'complete'
    );
    assert.equal((await reportRow(id)).errorMessage, null);
  });

  it('compares nothing when the previous period was never rolled up', async () => {
    const project = await seedProject();
    await rollUp(project, SEPTEMBER);
    const [id] = await createReports(db, {
      templateId: await seedTemplate(project),
      triggeredBy: owner,
      now: NOW
    });
    const { files, store } = memoryStore();

    assert.equal(await generateReport(deps(store), id), 'complete');
    const snapshot = JSON.parse(
      files.get((await reportRow(id)).snapshotPath!)!.toString()
    ) as ReportSnapshot;
    assert.equal(snapshot.hasPrevious, false);
  });

  it('only waits for days after the project was created', async () => {
    // Created mid-September: the days before have nothing to roll up.
    const project = await seedProject({ created: '2026-09-15T09:00:00Z' });
    await rollUp(project, { start: '2026-09-15', end: SEPTEMBER.end });
    const [id] = await createReports(db, {
      templateId: await seedTemplate(project),
      triggeredBy: owner,
      now: NOW
    });

    assert.equal(
      await generateReport(deps(memoryStore().store), id),
      'complete'
    );
  });

  it('is not final while a day has a late write to re-roll', async () => {
    const project = await seedProject();
    await rollUp(
      project,
      { start: AUGUST.start, end: SEPTEMBER.end },
      { lateWriteOn: '2026-09-12' }
    );
    const [id] = await createReports(db, {
      templateId: await seedTemplate(project),
      triggeredBy: owner,
      now: NOW
    });

    await generateReport(deps(memoryStore().store), id);
    const row = await reportRow(id);
    assert.equal(row.status, 'complete');
    assert.equal(row.final, false);
  });

  it("reads a portal report from the portal's own rows, with its labels", async () => {
    const project = await seedProject();
    await rollUp(project, { start: AUGUST.start, end: SEPTEMBER.end });
    const [portal] = await insertPortals(db, {
      project,
      team: teamOf(project),
      name: 'Acme',
      slug: 'acme'
    });
    await db.insert(projectTraceSummaries).values({
      project,
      portal: portal.id,
      date: '2026-09-10',
      environment: 'production',
      name: 'acme-sync',
      totalTraces: 7,
      errorTraces: 2,
      warnTraces: 0,
      durationSumMs: 700,
      durations: [100, 100, 100, 100, 100, 100, 100],
      errorReasons: { 'TypeError at sync.ts:42': 1, 'Quota exceeded': 1 }
    });
    const exception = (n: number, portalReasons: object) => ({
      trace: `00000000-0000-4000-8000-00000000000${n}`,
      project,
      date: '2026-09-10',
      dateCreated: new Date('2026-09-10T12:00:00Z'),
      name: 'acme-sync',
      environment: 'production',
      status: 'error',
      reasons: [{ status: 'error', reason: 'Hidden span failed' }],
      portalReasons
    });
    await db.insert(projectExceptionLog).values([
      exception(1, {
        [portal.id]: [{ status: 'error', reason: 'TypeError at sync.ts:42' }]
      }),
      exception(2, {
        [portal.id]: [{ status: 'error', reason: 'Quota exceeded' }]
      }),
      // Its only alert is on a span the portal can't see.
      exception(3, {})
    ]);
    await db.insert(reportLabels).values([
      { project, kind: 'workflow', raw: 'acme-sync', label: 'Project name' },
      {
        project,
        portal: portal.id,
        kind: 'workflow',
        raw: 'acme-sync',
        label: 'Order sync'
      },
      {
        project,
        kind: 'reason',
        raw: 'Quota exceeded',
        label: 'Monthly quota used up'
      }
    ]);
    const [id] = await createReports(db, {
      templateId: await seedTemplate(project, { portal: portal.id }),
      triggeredBy: owner,
      now: NOW
    });
    const { files, store } = memoryStore();
    assert.equal(await generateReport(deps(store), id), 'complete');

    const row = await reportRow(id);
    assert.equal(row.portal, portal.id);
    const snapshotJson = files.get(row.snapshotPath!)!.toString();
    // None of the project's own workflows, and no alert the portal can't see.
    assert.doesNotMatch(snapshotJson, /Invoice processing|Hidden span failed/);
    // An unlabelled reason the portal can see is shown as recorded.
    assert.match(snapshotJson, /TypeError at sync\.ts:42/);
    const snapshot = JSON.parse(snapshotJson) as ReportSnapshot;
    const kpis = snapshot.blocks.find((b) => b.type === 'kpis');
    assert.equal(kpis?.type === 'kpis' && kpis.tiles[0].value, 7);
    assert.deepEqual(snapshot.labels, {
      workflow: { 'acme-sync': 'Order sync' },
      // Unlabelled reasons are shown as recorded.
      reason: { 'Quota exceeded': 'Monthly quota used up' }
    });
  });

  it("marks a portal report not final while the portal's rows are rebuilt", async () => {
    const project = await seedProject();
    await rollUp(project, { start: AUGUST.start, end: SEPTEMBER.end });
    // Created after those days were rolled up: its rows await a rebuild.
    const [portal] = await insertPortals(db, {
      project,
      team: teamOf(project),
      name: 'Acme',
      slug: 'acme',
      rollupsRebuildAt: new Date('2026-09-20T00:00:00Z'),
      rollupsRebuildFrom: SEPTEMBER.start
    });
    const generate = async (portalId?: string) => {
      const [id] = await createReports(db, {
        templateId: await seedTemplate(project, { portal: portalId }),
        triggeredBy: owner,
        now: NOW
      });
      await generateReport(deps(memoryStore().store), id);
      return reportRow(id);
    };

    const portalReport = await generate(portal.id);
    assert.equal(portalReport.status, 'complete');
    assert.equal(portalReport.final, false);
    // The project's own figures aren't affected.
    assert.equal((await generate()).final, true);
  });

  it("reads a portal report's days not rolled up yet with its filter", async () => {
    const project = await seedProject();
    const [portal] = await insertPortals(db, {
      project,
      team: teamOf(project),
      name: 'Acme',
      slug: 'acme',
      metadataFilter: { customer: 'acme' }
    });
    const day = {
      date: '2026-10-01',
      dayStart: new Date('2026-09-30T23:00:00Z'),
      dayEnd: new Date('2026-10-01T23:00:00Z')
    };
    for (const customer of ['acme', 'acme', 'globex']) {
      const [{ id }] = await db
        .insert(traces)
        .values({
          project,
          name: `${customer}-sync`,
          metadata: { customer },
          durationMs: 10,
          dateCreated: new Date('2026-10-01T09:00:00Z'),
          dateExpires: new Date('2027-01-01T00:00:00Z')
        })
        .returning({ id: traces.id });
      await db.insert(spans).values([
        {
          trace: id,
          type: 'message',
          name: 'visible',
          order: 0,
          public: true,
          alerts: [{ status: 'warn', label: `${customer} slow` }]
        },
        {
          trace: id,
          type: 'message',
          name: 'hidden',
          order: 1,
          alerts: [{ status: 'error', label: 'Hidden failure' }]
        }
      ]);
    }
    const data = await loadLiveDays(db, project, [day], portal.id);
    assert.deepEqual(
      data.rollups.map((r) => [r.name, r.totalTraces, r.errorTraces]),
      [['acme-sync', 2, 0]]
    );
    // Only the alerts the portal can see, with the status they give.
    assert.deepEqual(
      data.exceptions.map((e) => [e.status, e.reasons]),
      [
        ['warn', [{ status: 'warn', reason: 'acme slow' }]],
        ['warn', [{ status: 'warn', reason: 'acme slow' }]]
      ]
    );
  });
});

// The first KPI tile (Runs) of a stored report's snapshot.
function runsTile(
  files: Map<string, Buffer>,
  row: { snapshotPath: string | null }
) {
  const snapshot = JSON.parse(
    files.get(row.snapshotPath!)!.toString()
  ) as ReportSnapshot;
  const kpis = snapshot.blocks.find((b) => b.type === 'kpis');
  assert.ok(kpis?.type === 'kpis');
  return { snapshot, tile: kpis.tiles[0] };
}

describe('days not rolled up yet', () => {
  it('reads them from their traces, and marks the report not final', async () => {
    const project = await seedProject();
    const rolled = { start: AUGUST.start, end: '2026-09-29' };
    await rollUp(project, rolled);
    // Three runs on 30 September (London), one of them failing.
    for (const [i, at] of [
      '2026-09-30T08:00:00Z',
      '2026-09-30T12:00:00Z',
      '2026-09-30T22:59:59Z'
    ].entries()) {
      const [{ id }] = await db
        .insert(traces)
        .values({
          project,
          name: 'Live workflow',
          environment: 'production',
          durationMs: 1000,
          dateCreated: new Date(at),
          dateExpires: new Date('2027-01-01T00:00:00Z')
        })
        .returning({ id: traces.id });
      if (i === 0) {
        await db.insert(spans).values({
          trace: id,
          type: 'message',
          name: 'call',
          alerts: [{ status: 'error', label: 'Upstream timeout' }],
          order: 0
        });
      }
    }
    // Past midnight London time: 1 October, so not in September.
    await db.insert(traces).values({
      project,
      name: 'Live workflow',
      dateCreated: new Date('2026-09-30T23:00:00Z'),
      dateExpires: new Date('2027-01-01T00:00:00Z')
    });

    const [id] = await createReports(db, {
      templateId: await seedTemplate(project),
      triggeredBy: owner,
      now: NOW
    });
    const { files, store } = memoryStore();
    assert.equal(await generateReport(deps(store), id), 'complete');

    const row = await reportRow(id);
    assert.equal(row.final, false);
    const { snapshot, tile } = runsTile(files, row);
    const rolledRuns = sampleData(rolled, 1)
      .rollups.filter((r) => r.date >= SEPTEMBER.start)
      .reduce((n, r) => n + r.totalTraces, 0);
    assert.equal(tile.value, rolledRuns + 3);
    const changes = snapshot.blocks.find((b) => b.type === 'changes');
    assert.ok(
      changes?.type === 'changes' &&
        changes.items.some(
          (i) => i.kind === 'error_reason' && i.name === 'Upstream timeout'
        )
    );
  });
});

describe('loadLiveDays', () => {
  it('refuses, before reading them, days with too many traces', async () => {
    const project = await seedProject();
    await db.insert(traces).values(
      [1, 2, 3].map(() => ({
        project,
        name: 'Busy',
        dateCreated: new Date('2026-09-30T12:00:00Z'),
        dateExpires: new Date('2027-01-01T00:00:00Z')
      }))
    );
    const day = {
      date: '2026-09-30',
      dayStart: new Date('2026-09-29T23:00:00Z'),
      dayEnd: new Date('2026-09-30T23:00:00Z')
    };
    await assert.rejects(
      loadLiveDays(db, project, [day], null, 2),
      (err: unknown) => err instanceof TooMuchLiveData && err.traces === 3
    );
    const data = await loadLiveDays(db, project, [day], null, 3);
    assert.equal(data.rollups[0].totalTraces, 3);
  });
});

describe('previous-period figures', () => {
  it('are copied from the report sent for that period', async () => {
    const project = await seedProject();
    await rollUp(project, { start: '2026-07-01', end: SEPTEMBER.end });
    const templateId = await seedTemplate(project);
    const { files, store } = memoryStore();

    const [augustId] = await createReports(db, {
      templateId,
      triggeredBy: owner,
      now: new Date('2026-09-01T06:00:00Z')
    });
    assert.equal(await generateReport(deps(store), augustId), 'complete');
    const august = runsTile(files, await reportRow(augustId));

    // August's rollups change after its report went out (late writes).
    await db
      .update(projectTraceSummaries)
      .set({ totalTraces: 100000 })
      .where(
        and(
          eq(projectTraceSummaries.project, project),
          eq(projectTraceSummaries.date, '2026-08-15')
        )
      );

    const [septemberId] = await createReports(db, {
      templateId,
      triggeredBy: owner,
      now: NOW
    });
    assert.equal(await generateReport(deps(store), septemberId), 'complete');
    const september = runsTile(files, await reportRow(septemberId));
    assert.deepEqual(september.snapshot.comparedWith, { reportId: augustId });
    assert.equal(september.tile.previous, august.tile.value);
    assert.equal(typeof september.snapshot.totals?.runs, 'number');

    // After the template changes, they're recalculated from the rollups.
    await db.insert(reportTemplateVersions).values({
      template: templateId,
      version: 2,
      definition: defaultTemplate('monthly_health').definition
    });
    await db
      .update(reportTemplates)
      .set({ currentVersion: 2 })
      .where(eq(reportTemplates.id, templateId));
    const [recalculatedId] = await createReports(db, {
      templateId,
      triggeredBy: owner,
      now: NOW
    });
    assert.equal(await generateReport(deps(store), recalculatedId), 'complete');
    const recalculated = runsTile(files, await reportRow(recalculatedId));
    assert.equal(recalculated.snapshot.comparedWith, null);
    assert.ok((recalculated.tile.previous as number) > 100000);
    // ...and "About this report" says the template changed, and when.
    const [version2] = await db
      .select({ dateCreated: reportTemplateVersions.dateCreated })
      .from(reportTemplateVersions)
      .where(
        and(
          eq(reportTemplateVersions.template, templateId),
          eq(reportTemplateVersions.version, 2)
        )
      );
    const recalculatedRow = await reportRow(recalculatedId);
    const comparison = await findSentPrevious(
      { db, store },
      recalculatedRow,
      {
        current: SEPTEMBER,
        previous: AUGUST
      },
      version2.dateCreated
    );
    assert.equal(comparison.sent, null);
    assert.equal(
      comparison.templateChangedOn,
      localDate(version2.dateCreated, TIMEZONE)
    );
  });

  it('are never copied from a report that wasn’t final', async () => {
    const project = await seedProject();
    await rollUp(project, { start: '2026-07-01', end: SEPTEMBER.end });
    const templateId = await seedTemplate(project);
    const { files, store } = memoryStore();
    const [augustId] = await createReports(db, {
      templateId,
      triggeredBy: owner,
      now: new Date('2026-09-01T06:00:00Z')
    });
    await generateReport(deps(store), augustId);
    await db
      .update(reports)
      .set({ final: false })
      .where(eq(reports.id, augustId));

    const [septemberId] = await createReports(db, {
      templateId,
      triggeredBy: owner,
      now: NOW
    });
    assert.equal(await generateReport(deps(store), septemberId), 'complete');
    const { snapshot } = runsTile(files, await reportRow(septemberId));
    assert.equal(snapshot.comparedWith, null);
  });
});

describe('report retention', () => {
  // For a team allowed `retention` (null: every period), from a template kept
  // for 7 years. Returns when it expires.
  async function expiryWith(retention: ReportRetention[] | null) {
    const project = await seedProject();
    await rollUp(project, { start: AUGUST.start, end: SEPTEMBER.end });
    const [{ team }] = await db
      .select({ team: projects.team })
      .from(projects)
      .where(eq(projects.id, project));
    await setTeamEntitlements(db, team, {
      ...UNLIMITED_ENTITLEMENTS,
      reportRetention: retention
    });
    const templateId = await seedTemplate(project);
    await db
      .update(reportTemplates)
      .set({ retention: '7y' })
      .where(eq(reportTemplates.id, templateId));
    const [id] = await createReports(db, {
      templateId,
      triggeredBy: owner,
      now: NOW
    });
    await generateReport(deps(memoryStore().store), id);
    return (await reportRow(id)).dateExpires?.toISOString();
  }

  it("is the template's when the team may keep it that long", async () => {
    assert.equal(await expiryWith(null), '2033-10-01T06:00:00.000Z');
  });

  it("is capped at the team's longest, for a template set up with more", async () => {
    assert.equal(
      await expiryWith(['90d', '6m', '1y', '2y']),
      '2028-10-01T06:00:00.000Z'
    );
  });
});

describe('regenerating', () => {
  it('makes a new report for the same period that supersedes the old', async () => {
    const project = await seedProject();
    await rollUp(project, { start: AUGUST.start, end: SEPTEMBER.end });
    const templateId = await seedTemplate(project);
    const [first] = await createReports(db, {
      templateId,
      triggeredBy: owner,
      now: NOW
    });

    // Not while it's still being generated.
    await assert.rejects(
      createReports(db, { templateId, triggeredBy: owner, regenerate: first }),
      (err: Error) =>
        err instanceof ReportCannotGenerate &&
        /still being generated/.test(err.message)
    );

    const { store } = memoryStore();
    await generateReport(deps(store), first);
    // A month later: still September, not October.
    const [second] = await createReports(db, {
      templateId,
      triggeredBy: owner,
      regenerate: first,
      now: new Date('2026-11-02T12:00:00Z')
    });
    const [a, b] = [await reportRow(first), await reportRow(second)];
    assert.equal(b.supersedes, first);
    assert.equal(b.periodStart.getTime(), a.periodStart.getTime());
    assert.equal(b.periodEnd.getTime(), a.periodEnd.getTime());
    assert.equal(await generateReport(deps(store), second), 'complete');

    // Not once the period kind has changed, even though September's dates also
    // fit "this month so far".
    await db.insert(reportTemplateVersions).values({
      template: templateId,
      version: 2,
      definition: {
        ...defaultTemplate('monthly_health').definition,
        period: { kind: 'this_month' }
      }
    });
    await db
      .update(reportTemplates)
      .set({ currentVersion: 2 })
      .where(eq(reportTemplates.id, templateId));
    await assert.rejects(
      createReports(db, { templateId, triggeredBy: owner, regenerate: first }),
      /period has changed/
    );

    await db
      .update(reports)
      .set({ dateDeleted: new Date() })
      .where(eq(reports.id, first));
    await assert.rejects(
      createReports(db, { templateId, triggeredBy: owner, regenerate: first }),
      /was deleted/
    );
  });

  it('refuses once the template goes to a different portal', async () => {
    const project = await seedProject();
    await rollUp(project, { start: AUGUST.start, end: SEPTEMBER.end });
    const [acme, globex] = await insertPortals(db, [
      { project, team: teamOf(project), name: 'Acme', slug: 'acme' },
      { project, team: teamOf(project), name: 'Globex', slug: 'globex' }
    ]);
    const templateId = await seedTemplate(project, { portal: acme.id });
    const [first] = await createReports(db, {
      templateId,
      triggeredBy: owner,
      now: NOW
    });
    await generateReport(deps(memoryStore().store), first);

    for (const portals of [[globex.id], []]) {
      await setTemplatePortals(db, templateId, { allPortals: false, portals });
      await assert.rejects(
        createReports(db, {
          templateId,
          triggeredBy: owner,
          regenerate: first
        }),
        /portals have changed/
      );
    }

    // For Acme again, among others: fine, and only Acme's is regenerated.
    await setTemplatePortals(db, templateId, {
      allPortals: false,
      portals: [globex.id, acme.id]
    });
    const regenerated = await createReports(db, {
      templateId,
      triggeredBy: owner,
      regenerate: first
    });
    assert.equal(regenerated.length, 1);
    assert.equal((await reportRow(regenerated[0])).portal, acme.id);
  });
});
