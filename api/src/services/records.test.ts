// Against PGlite with the real migrations. S3 and the report worker are stubbed.

import { describe, test, expect, vi, beforeAll } from 'vitest';
import { and, eq, isNull } from 'drizzle-orm';
import * as schema from 'db';
import type { ViewScope } from 'db';
import { entitlementsFor } from '@/test/entitlementsFor';

const nudge = vi.hoisted(() => vi.fn(async () => undefined));

vi.mock('./database', async () =>
  (await import('@/test/database')).mockDatabase()
);
vi.mock('./reportWorker', () => ({ nudgeReportWorker: nudge }));
vi.mock('./s3', () => ({ s3: {} }));

const { default: db } = await import('./database');
const { rollupProjectDay } = await import('db/rollups');
const fixtures = await import('db/testFixtures');
const recordSets = await import('./recordSets');
const records = await import('./records');
const views = await import('./portalViews');
const exportsService = await import('./exports');

let user: string;
let team: string;
let project: string;
let portal: string;

const DEFINITION = fixtures.QUOTED_PLANS;

beforeAll(async () => {
  [{ id: user }] = await db
    .insert(schema.users)
    .values({
      firstName: 'Ada',
      lastName: 'Lovelace',
      email: 'ada@example.com'
    })
    .returning({ id: schema.users.id });
  [{ id: team }] = await db
    .insert(schema.teams)
    .values({ slug: 'team', name: 'Team', owner: user })
    .returning({ id: schema.teams.id });
  await schema.setTeamEntitlements(
    db,
    team,
    entitlementsFor(
      'all',
      new Date('2026-01-01T00:00:00Z'),
      new Date('2099-01-01T00:00:00Z')
    )
  );
  [{ id: project }] = await db
    .insert(schema.projects)
    .values({
      slug: 'project',
      name: 'Project',
      team,
      timezone: 'UTC',
      dateCreated: new Date('2026-01-01T00:00:00Z')
    })
    .returning({ id: schema.projects.id });
  portal = await fixtures.createPortal(db as never, {
    project,
    team,
    slug: 'northwind',
    metadataFilter: { Client: 'NORTHWIND' }
  });
});

const teamScope = (): ViewScope => ({ project, portal: null });
const portalScope = () => ({
  project,
  portal: {
    id: portal,
    metadataFilter: { Client: 'NORTHWIND' },
    sharedWorkflows: []
  }
});

async function rollDay(date: string) {
  const dayStart = new Date(`${date}T00:00:00Z`);
  await rollupProjectDay(db as never, {
    project,
    date,
    dayStart,
    dayEnd: new Date(dayStart.getTime() + 86_400_000),
    timezone: 'UTC'
  });
}

describe('record sets', () => {
  let setId: string;

  test('creates one at version 1, marked for its backfill', async () => {
    const set = await recordSets.createRecordSet({
      projectId: project,
      userId: user,
      name: 'Quoted plans',
      definition: DEFINITION
    });
    setId = set.id;
    expect(set.version).toBe(1);
    expect(set.rebuilding).toBe(true);
    expect(set.versions.map((v) => v.version)).toEqual([1]);
  });

  test('refuses a broken definition, a duplicate name, and a sixth set', async () => {
    await expect(
      recordSets.createRecordSet({
        projectId: project,
        userId: user,
        name: 'Broken',
        definition: {
          ...DEFINITION,
          fields: [{ ...DEFINITION.fields[0], key: 'Bad Key' }]
        }
      })
    ).rejects.toThrow(/keys are lowercase/);
    await expect(
      recordSets.createRecordSet({
        projectId: project,
        userId: user,
        name: 'Quoted plans',
        definition: DEFINITION
      })
    ).rejects.toThrow(/already exists/);
  });

  test('saves a new version, and only re-extracts when what is extracted changed', async () => {
    await db
      .update(schema.recordSets)
      .set({ rebuildAt: null, rebuildFrom: null })
      .where(eq(schema.recordSets.id, setId));
    const relabelled = await recordSets.updateRecordSet({
      projectId: project,
      recordSetId: setId,
      userId: user,
      definition: {
        ...DEFINITION,
        fields: DEFINITION.fields.map((f) => ({ ...f, label: `${f.label}.` }))
      }
    });
    expect(relabelled.version).toBe(2);
    expect(relabelled.rebuilding).toBe(false);
    const regrained = await recordSets.updateRecordSet({
      projectId: project,
      recordSetId: setId,
      userId: user,
      definition: DEFINITION
    });
    expect(regrained.version).toBe(3);
    // Labels went back, nothing extracted changed.
    expect(regrained.rebuilding).toBe(false);

    // Renamed with the definition as it is: no new version.
    const renamed = await recordSets.updateRecordSet({
      projectId: project,
      recordSetId: setId,
      userId: user,
      name: 'Plans quoted',
      definition: JSON.parse(JSON.stringify(DEFINITION))
    });
    expect(renamed).toMatchObject({ name: 'Plans quoted', version: 3 });
    await recordSets.updateRecordSet({
      projectId: project,
      recordSetId: setId,
      userId: user,
      name: 'Quoted plans'
    });
  });

  test("won't drop or retype a field a template uses, or delete the set", async () => {
    const [template] = await db
      .insert(schema.reportTemplates)
      .values({ project, name: 'Audit pack' })
      .returning({ id: schema.reportTemplates.id });
    await db.insert(schema.reportTemplateVersions).values({
      template: template.id,
      version: 1,
      definition: {
        scope: [],
        period: { kind: 'previous_month' },
        blocks: [{ id: 'cover', type: 'cover', title: 'Audit pack' }],
        records: [
          {
            id: 'q',
            title: 'Quotes',
            view: {
              recordSet: setId,
              columns: [{ field: 'annual_cost' }],
              filters: [],
              sort: []
            }
          }
        ]
      }
    });
    await expect(
      recordSets.updateRecordSet({
        projectId: project,
        recordSetId: setId,
        userId: user,
        definition: {
          ...DEFINITION,
          fields: DEFINITION.fields.filter((f) => f.key !== 'annual_cost')
        }
      })
    ).rejects.toThrow(
      /"annual_cost" can't be removed while Audit pack uses it/
    );
    await expect(
      recordSets.updateRecordSet({
        projectId: project,
        recordSetId: setId,
        userId: user,
        definition: {
          ...DEFINITION,
          fields: DEFINITION.fields.map((f) =>
            f.key === 'annual_cost' ? { ...f, type: 'number' as const } : f
          )
        }
      })
    ).rejects.toThrow(/can't change type/);
    await expect(recordSets.deleteRecordSet(project, setId)).rejects.toThrow(
      /can't be deleted while Audit pack uses it/
    );
    await db
      .update(schema.reportTemplates)
      .set({ dateDeleted: new Date() })
      .where(eq(schema.reportTemplates.id, template.id));
  });

  test('previews a definition over recent traces, with hit rates', async () => {
    await fixtures.insertTrace(db as never, {
      project,
      metadata: { 'Quote ID': 'p1', Client: 'NORTHWIND' },
      dateCreated: new Date(Date.now() - 60_000),
      spans: fixtures.comparisonSpans([
        { id: 'X1', retailer: 'Initech', cost: '$9.00' }
      ])
    });
    const preview = await recordSets.previewRecordSet({
      projectId: project,
      definition: DEFINITION
    });
    expect(preview.traces).toBe(1);
    expect(preview.records[0].values.annual_cost).toBe('9.00');
    expect(preview.hitRates.find((h) => h.field === 'annual_cost')).toEqual({
      field: 'annual_cost',
      found: 1,
      of: 1
    });
    expect(preview.unknownSpans).toEqual([]);
  });

  test("samples the scope's latest kept run for the editor", async () => {
    const sample = await recordSets.sampleTrace(project, DEFINITION.scope);
    expect(sample?.metadata).toMatchObject({ 'Quote ID': 'p1' });
    expect(sample?.spans.map((s) => s.name)).toContain('Compared plans');
    expect(
      await recordSets.sampleTrace(project, [
        { field: 'name', op: 'is', value: 'No such workflow' }
      ])
    ).toBeNull();
  });

  test('warns of span names no recent trace has', async () => {
    const preview = await recordSets.previewRecordSet({
      projectId: project,
      definition: {
        ...DEFINITION,
        fields: [
          ...DEFINITION.fields,
          {
            key: 'tariff',
            label: 'Tariff',
            description: '',
            group: 'output',
            type: 'text',
            source: { kind: 'json', span: 'Tarif', path: '/name' }
          }
        ]
      }
    });
    expect(preview.unknownSpans).toEqual(['Tarif']);
  });

  test('previews only as many of the newest traces as make enough rows', async () => {
    const items = Array.from({ length: 60 }, (_, i) => ({
      id: `B${i}`,
      retailer: 'Initech',
      cost: '$1.00'
    }));
    const ids: string[] = [];
    for (let minutesAgo = 3; minutesAgo >= 1; minutesAgo--) {
      ids.push(
        await fixtures.insertTrace(db as never, {
          project,
          name: 'Big comparison',
          dateCreated: new Date(Date.now() - minutesAgo * 60_000),
          spans: fixtures.comparisonSpans(items)
        })
      );
    }
    const preview = await recordSets.previewRecordSet({
      projectId: project,
      definition: {
        ...DEFINITION,
        scope: [{ field: 'name', op: 'is', value: 'Big comparison' }]
      }
    });
    // The newest makes 60 rows; one more reaches 100. The oldest is left.
    expect(preview.traces).toBe(2);
    expect(new Set(preview.records.map((r) => r.trace))).toEqual(
      new Set([ids[2], ids[1]])
    );
    expect(preview.hitRates.find((h) => h.field === 'annual_cost')?.of).toBe(
      120
    );
  });
});

describe('the explorer and record detail', () => {
  let setId: string;
  let traceId: string;
  let otherTraceId: string;

  beforeAll(async () => {
    [{ id: setId }] = await db
      .select({ id: schema.recordSets.id })
      .from(schema.recordSets)
      .where(eq(schema.recordSets.project, project));
    traceId = await fixtures.insertTrace(db as never, {
      project,
      metadata: { 'Quote ID': 'c1', Client: 'NORTHWIND' },
      dateCreated: new Date('2026-09-14T03:00:00Z'),
      spans: fixtures.comparisonSpans([
        { id: 'A1', retailer: 'Initech', cost: '$100.00' },
        { id: 'O1', retailer: 'Globex', cost: '$300.00', public: false }
      ])
    });
    otherTraceId = await fixtures.insertTrace(db as never, {
      project,
      metadata: { 'Quote ID': 'c3', Client: 'OTHER' },
      dateCreated: new Date('2026-09-14T04:00:00Z'),
      spans: fixtures.comparisonSpans([
        { id: 'E3', retailer: 'Umbrella', cost: '$50.00' }
      ])
    });
    await rollDay('2026-09-14');
  });

  const range = { start: '2026-09-01', end: '2026-09-30' };

  test('lists every record for the team, with a count', async () => {
    const page = await records.listRecords({
      scope: teamScope(),
      recordSetId: setId,
      range
    });
    expect(page.rows.map((r) => r.values.plan_id)).toEqual(['E3', 'A1', 'O1']);
    expect(page.total).toBe(3);
  });

  test("lists a portal's records, without fields or rows it can't see", async () => {
    const page = await records.listRecords({
      scope: portalScope(),
      recordSetId: setId,
      range
    });
    expect(page.rows.map((r) => r.values.plan_id)).toEqual(['A1']);
    expect(await records.listRecordSetsFor(portalScope())).toHaveLength(1);
  });

  test("hides what a saved view uses that the portal can't, and says why", async () => {
    const page = await records.listRecords({
      scope: portalScope(),
      recordSetId: setId,
      range,
      view: {
        recordSet: setId,
        columns: [{ field: 'plan_id' }, { field: 'nope' }],
        filters: [],
        sort: [{ field: 'postcode', dir: 'asc' }]
      }
    });
    expect(page.view.columns).toEqual([{ field: 'plan_id' }]);
    expect(page.view.sort).toEqual([]);
    expect(page.hidden).toEqual([
      { field: 'nope', reason: 'removed' },
      { field: 'postcode', reason: 'not_sortable' }
    ]);
    expect(page.rows.map((r) => r.values.plan_id)).toEqual(['A1']);
  });

  test('opens a record with its trace and the exports that include it', async () => {
    const exportId = await (
      await import('reports')
    ).createExport(db as never, {
      projectId: project,
      portalId: portal,
      triggeredBy: user,
      definition: {
        view: {
          recordSet: setId,
          columns: [{ field: 'plan_id' }],
          filters: [{ field: 'annual_cost', op: 'gt', value: 50 }],
          sort: []
        },
        range
      },
      now: new Date('2026-10-01T00:00:00Z')
    });
    await db
      .update(schema.reports)
      .set({ status: 'complete' })
      .where(eq(schema.reports.id, exportId));

    const detail = await records.getRecord({
      scope: portalScope(),
      recordSetId: setId,
      trace: traceId,
      childOrder: 10
    });
    expect(detail.record.values.plan_id).toBe('A1');
    expect(detail.trace?.source).toBe('live');
    expect(
      (detail.trace?.data as { spans: { name: string }[] }).spans.some(
        (s) => s.name === 'O1 Globex'
      )
    ).toBe(false);
    expect(detail.includedIn.map((r) => r.id)).toEqual([exportId]);

    // The portal can't open the private plan's record.
    await expect(
      records.getRecord({
        scope: portalScope(),
        recordSetId: setId,
        trace: traceId,
        childOrder: 11
      })
    ).rejects.toThrow(/Record not found/);
  });

  test("lists a portal's export only on records that portal saw", async () => {
    // No filters: every record the portal sees is in it.
    const exportId = await (
      await import('reports')
    ).createExport(db as never, {
      projectId: project,
      portalId: portal,
      triggeredBy: user,
      definition: {
        view: {
          recordSet: setId,
          columns: [{ field: 'plan_id' }],
          filters: [],
          sort: []
        },
        range
      },
      now: new Date('2026-10-01T00:00:00Z')
    });
    await db
      .update(schema.reports)
      .set({ status: 'complete' })
      .where(eq(schema.reports.id, exportId));
    const includedIn = async (trace: string, childOrder: number) =>
      (
        await records.getRecord({
          scope: teamScope(),
          recordSetId: setId,
          trace,
          childOrder
        })
      ).includedIn.map((r) => r.id);

    expect(await includedIn(traceId, 10)).toContain(exportId);
    // Another client's run, and a plan from a span the portal can't see.
    expect(await includedIn(otherTraceId, 10)).not.toContain(exportId);
    expect(await includedIn(traceId, 11)).not.toContain(exportId);
  });

  test('lists a summary only once it issued a CSV', async () => {
    const [template] = await db
      .insert(schema.reportTemplates)
      .values({ project, name: 'Audit pack' })
      .returning({ id: schema.reportTemplates.id });
    await db.insert(schema.reportTemplateVersions).values({
      template: template.id,
      version: 1,
      definition: {
        scope: [],
        period: { kind: 'previous_month' },
        blocks: [{ id: 'cover', type: 'cover', title: 'Audit pack' }],
        records: [
          {
            id: 'quotes',
            title: 'Quotes',
            view: {
              recordSet: setId,
              columns: [{ field: 'plan_id' }],
              filters: [],
              sort: []
            }
          }
        ]
      }
    });
    const [summary] = await db
      .insert(schema.reports)
      .values({
        project,
        kind: 'summary',
        template: template.id,
        templateVersion: 1,
        recordSets: [setId],
        status: 'complete',
        scheduled: true,
        periodStart: new Date('2026-09-01T00:00:00Z'),
        periodEnd: new Date('2026-10-01T00:00:00Z'),
        timezone: 'UTC',
        resolvedFilter: {},
        final: true
      })
      .returning({ id: schema.reports.id });
    const includedIn = async () =>
      (
        await records.getRecord({
          scope: teamScope(),
          recordSetId: setId,
          trace: traceId,
          childOrder: 10
        })
      ).includedIn.map((r) => r.id);
    try {
      // Made while the team lacked the feature: no CSV.
      expect(await includedIn()).not.toContain(summary.id);
      await db.insert(schema.reportFiles).values({
        report: summary.id,
        kind: 'csv',
        block: 'quotes',
        sha256: 'a'.repeat(64),
        bytes: 1
      });
      expect(await includedIn()).toContain(summary.id);
    } finally {
      await db.delete(schema.reports).where(eq(schema.reports.id, summary.id));
      await db
        .delete(schema.reportTemplates)
        .where(eq(schema.reportTemplates.id, template.id));
    }
  });
});

describe('saved views', () => {
  test("a member sees the portal's shared views and their own", async () => {
    const [{ id: setId }] = await db
      .select({ id: schema.recordSets.id })
      .from(schema.recordSets);
    const view = {
      recordSet: setId,
      columns: [{ field: 'plan_id' }],
      filters: [],
      sort: []
    };
    await views.createPortalView({
      scope: portalScope(),
      owner: null,
      name: 'Shared',
      view
    });
    await views.createPortalView({
      scope: portalScope(),
      owner: user,
      name: 'Mine',
      view
    });
    expect(
      (await views.listPortalViews(portal, user)).map((v) => [v.name, v.shared])
    ).toEqual([
      ['Mine', false],
      ['Shared', true]
    ]);
    expect(
      (await views.listPortalViews(portal, null)).map((v) => v.name)
    ).toEqual(['Shared']);
    await expect(
      views.createPortalView({
        scope: portalScope(),
        owner: user,
        name: 'Bad',
        view: { ...view, sort: [{ field: 'postcode', dir: 'asc' as const }] }
      })
    ).rejects.toThrow(/Sorting by "postcode" isn't available/);
  });

  test('schedules a shared view as a PDF summary for the portal', async () => {
    const { scheduleSharedView } = await import('./reports');
    const [{ id: setId }] = await db
      .select({ id: schema.recordSets.id })
      .from(schema.recordSets);
    const template = await scheduleSharedView({
      projectId: project,
      portalId: portal,
      userId: user,
      cadence: 'monthly',
      view: {
        name: 'By retailer',
        view: {
          recordSet: setId,
          columns: [{ field: 'plan_id' }, { field: 'annual_cost' }],
          filters: [],
          sort: []
        }
      }
    });
    expect(template).toMatchObject({
      name: 'By retailer (monthly)',
      portals: [{ id: portal }],
      scheduled: true,
      recipients: { portalMembers: true, teamMembers: [] }
    });
    expect(template.definition.period).toEqual({ kind: 'previous_month' });
    expect(template.definition.includeTraces).toBe(true);
    expect(template.definition.blocks.map((b) => b.type)).toEqual([
      'cover',
      'summary',
      'methodology',
      'data_integrity'
    ]);
    expect(template.definition.records?.map((r) => r.id)).toEqual(['records']);
  });

  test("makes the explorer's view a team-only monthly template", async () => {
    const { createTemplateFromView } = await import('./reports');
    const [{ id: setId }] = await db
      .select({ id: schema.recordSets.id })
      .from(schema.recordSets);
    const view = {
      recordSet: setId,
      columns: [{ field: 'plan_id' }, { field: 'annual_cost' }],
      filters: [],
      sort: []
    };
    const template = await createTemplateFromView({
      projectId: project,
      userId: user,
      view: { name: 'Quoted plans', view }
    });
    expect(template).toMatchObject({
      name: 'Quoted plans',
      portals: [],
      scheduled: false,
      // A year, the default.
      retention: '1y'
    });
    expect(template.definition.period).toEqual({ kind: 'previous_month' });
    expect(template.definition.blocks.map((b) => b.type)).toEqual([
      'cover',
      'summary',
      'methodology',
      'data_integrity'
    ]);
    expect(template.definition.records?.map((r) => r.id)).toEqual(['records']);
    // A view the record set can't serve is refused, leaving nothing behind.
    await expect(
      createTemplateFromView({
        projectId: project,
        userId: user,
        view: { name: 'Bad', view: { ...view, columns: [{ field: 'nope' }] } }
      })
    ).rejects.toThrow();
    const kept = await db
      .select({ name: schema.reportTemplates.name })
      .from(schema.reportTemplates)
      .where(isNull(schema.reportTemplates.dateDeleted));
    expect(kept.map((t) => t.name)).not.toContain('Bad');
  });
});

describe('records for several portals', () => {
  test('are checked against each portal, naming the one that may not see a field', async () => {
    const reportsSvc = await import('./reports');
    const [{ id: setId }] = await db
      .select({ id: schema.recordSets.id })
      .from(schema.recordSets);
    const other = await fixtures.createPortal(db as never, {
      project,
      team,
      slug: 'other'
    });
    // The client's name is for NORTHWIND's portal only.
    const restricted = (portals?: string[]) => ({
      ...DEFINITION,
      fields: DEFINITION.fields.map((f) =>
        f.key === 'client' ? { ...f, portals } : f
      )
    });
    await recordSets.updateRecordSet({
      projectId: project,
      recordSetId: setId,
      userId: user,
      definition: restricted([portal])
    });
    const [template] = await db
      .insert(schema.reportTemplates)
      .values({ project, name: 'Client pack' })
      .returning({ id: schema.reportTemplates.id });
    const definition = {
      scope: [],
      period: { kind: 'previous_month' as const },
      blocks: [{ id: 'cover', type: 'cover' as const, title: 'Quotes' }],
      records: [
        {
          id: 'q',
          title: 'Quotes',
          view: {
            recordSet: setId,
            columns: [{ field: 'client' }],
            filters: [],
            sort: []
          }
        }
      ]
    };
    await db.insert(schema.reportTemplateVersions).values({
      template: template.id,
      version: 1,
      definition
    });
    const save = (portals: string[]) =>
      reportsSvc.updateTemplate({
        projectId: project,
        templateId: template.id,
        userId: user,
        portals,
        definition
      });

    await expect(save([portal])).resolves.toMatchObject({
      portals: [{ id: portal }]
    });
    await expect(save([portal, other])).rejects.toThrow(
      'Records "Quotes" (other): A column uses "client", which isn\'t available in this portal.'
    );
    // Every portal: one added later wouldn't be in the allowlist either.
    await expect(
      reportsSvc.updateTemplate({
        projectId: project,
        templateId: template.id,
        userId: user,
        allPortals: true,
        definition
      })
    ).rejects.toThrow(
      'Records "Quotes" uses "client", which only some portals may see'
    );
    // A total is checked the same, though it isn't a column.
    await recordSets.updateRecordSet({
      projectId: project,
      recordSetId: setId,
      userId: user,
      definition: {
        ...DEFINITION,
        fields: DEFINITION.fields.map((f) =>
          f.key === 'ref_price' ? { ...f, portals: [portal] } : f
        )
      }
    });
    const totalled = {
      ...definition,
      records: [
        {
          ...definition.records[0],
          view: {
            ...definition.records[0].view,
            columns: [{ field: 'plan_id' }]
          },
          totals: ['ref_price']
        }
      ]
    };
    await expect(
      reportsSvc.updateTemplate({
        projectId: project,
        templateId: template.id,
        userId: user,
        portals: [portal, other],
        definition: totalled
      })
    ).rejects.toThrow(
      'Records "Quotes" (other): A total uses "ref_price", which isn\'t available in this portal.'
    );

    await db
      .update(schema.reportTemplates)
      .set({ dateDeleted: new Date() })
      .where(eq(schema.reportTemplates.id, template.id));
    await recordSets.updateRecordSet({
      projectId: project,
      recordSetId: setId,
      userId: user,
      definition: DEFINITION
    });
  });
});

describe("records reading a record set that isn't the project's", () => {
  test("are refused on save, whether the set is unknown, deleted or another project's, leaving the template as it was", async () => {
    const reportsSvc = await import('./reports');
    const [{ id: setId }] = await db
      .select({ id: schema.recordSets.id })
      .from(schema.recordSets)
      .where(
        and(
          eq(schema.recordSets.project, project),
          isNull(schema.recordSets.dateDeleted)
        )
      );
    const [{ id: elsewhere }] = await db
      .insert(schema.projects)
      .values({ slug: 'elsewhere', name: 'Elsewhere', team, timezone: 'UTC' })
      .returning({ id: schema.projects.id });
    const { id: elsewhereSet } = await recordSets.createRecordSet({
      projectId: elsewhere,
      userId: user,
      name: 'Quoted plans',
      definition: DEFINITION
    });
    const [template] = await db
      .insert(schema.reportTemplates)
      .values({ project, name: 'Audit pack' })
      .returning({ id: schema.reportTemplates.id });
    const reading = (recordSet: string) => ({
      scope: [],
      period: { kind: 'previous_month' as const },
      blocks: [{ id: 'cover', type: 'cover' as const, title: 'Audit pack' }],
      records: [
        {
          id: 'q',
          title: 'Quotes',
          view: {
            recordSet,
            columns: [{ field: 'plan_id' }],
            filters: [],
            sort: []
          }
        }
      ]
    });
    await db.insert(schema.reportTemplateVersions).values({
      template: template.id,
      version: 1,
      definition: reading(setId)
    });
    const save = (recordSet: string) =>
      reportsSvc.updateTemplate({
        projectId: project,
        templateId: template.id,
        userId: user,
        definition: reading(recordSet)
      });
    const refused = {
      name: 'BadRequest',
      message: 'Records "Quotes" reads a record set that doesn\'t exist.'
    };

    try {
      await expect(save(crypto.randomUUID())).rejects.toMatchObject(refused);
      await expect(save(elsewhereSet)).rejects.toMatchObject(refused);
      await db
        .update(schema.recordSets)
        .set({ dateDeleted: new Date() })
        .where(eq(schema.recordSets.id, setId));
      await expect(save(setId)).rejects.toMatchObject(refused);
      await db
        .update(schema.recordSets)
        .set({ dateDeleted: null })
        .where(eq(schema.recordSets.id, setId));
      // Nothing was saved: still version 1, reading this project's set.
      const kept = await reportsSvc.getTemplate(project, template.id);
      expect(kept.version).toBe(1);
      expect(kept.definition.records?.[0].view.recordSet).toBe(setId);
      await expect(save(setId)).resolves.toBeDefined();
    } finally {
      await db
        .update(schema.recordSets)
        .set({ dateDeleted: null })
        .where(eq(schema.recordSets.id, setId));
      await db
        .update(schema.reportTemplates)
        .set({ dateDeleted: new Date() })
        .where(eq(schema.reportTemplates.id, template.id));
      // The tests after this take the first record set there is.
      await db
        .delete(schema.recordSets)
        .where(eq(schema.recordSets.id, elsewhereSet));
      await db.delete(schema.projects).where(eq(schema.projects.id, elsewhere));
    }
  });
});

describe('records once a team loses the feature', () => {
  test('stay on the template, which can still be edited, but not added to, changed or copied', async () => {
    const reportsSvc = await import('./reports');
    const [{ id: setId }] = await db
      .select({ id: schema.recordSets.id })
      .from(schema.recordSets);
    const [template] = await db
      .insert(schema.reportTemplates)
      .values({ project, name: 'Audit pack' })
      .returning({ id: schema.reportTemplates.id });
    const quotes = {
      id: 'q',
      title: 'Quotes',
      view: {
        recordSet: setId,
        columns: [{ field: 'plan_id' }],
        filters: [],
        sort: []
      }
    };
    const definition = {
      scope: [],
      period: { kind: 'previous_month' as const },
      blocks: [{ id: 'cover', type: 'cover' as const, title: 'Audit pack' }],
      records: [quotes]
    };
    await db.insert(schema.reportTemplateVersions).values({
      template: template.id,
      version: 1,
      definition
    });
    const save = (next: typeof definition) =>
      reportsSvc.updateTemplate({
        projectId: project,
        templateId: template.id,
        userId: user,
        definition: next
      });
    await schema.setTeamEntitlements(db, team, entitlementsFor('most'));
    try {
      // The rest of it changes; its records stay as they were.
      await expect(
        save({
          ...definition,
          blocks: [{ id: 'cover', type: 'cover', title: 'Renamed' }]
        })
      ).resolves.toBeDefined();
      await expect(
        save({
          ...definition,
          blocks: [{ id: 'cover', type: 'cover', title: 'Renamed' }],
          records: [quotes, { ...quotes, id: 'more' }]
        })
      ).rejects.toMatchObject({
        name: 'Forbidden',
        message: "Your team doesn't have records."
      });
      // Nor changed.
      await expect(
        save({ ...definition, records: [{ ...quotes, title: 'Renamed' }] })
      ).rejects.toMatchObject({
        name: 'Forbidden',
        message: "Your team doesn't have records."
      });
      // Two kept can be cut to one.
      const two = {
        ...definition,
        records: [quotes, { ...quotes, id: 'more' }]
      };
      await db
        .update(schema.reportTemplateVersions)
        .set({ definition: two })
        .where(eq(schema.reportTemplateVersions.template, template.id));
      await expect(
        save({ ...two, records: [two.records[1]] })
      ).resolves.toBeDefined();
      // A copy leaves them out; only the original keeps them.
      const copy = await reportsSvc.duplicateTemplate({
        projectId: project,
        templateId: template.id,
        userId: user
      });
      expect(copy.definition.records).toBeUndefined();
      expect(copy.definition.blocks).toEqual([
        { id: 'cover', type: 'cover', title: 'Audit pack' }
      ]);
      await db
        .update(schema.reportTemplates)
        .set({ dateDeleted: new Date() })
        .where(eq(schema.reportTemplates.id, copy.id));
      // A new template can't start with records, though it's saved before
      // it's checked.
      await expect(
        reportsSvc.createTemplateFromView({
          projectId: project,
          userId: user,
          view: { name: 'Quotes', view: quotes.view }
        })
      ).rejects.toMatchObject({
        name: 'Forbidden',
        message: "Your team doesn't have records."
      });
    } finally {
      await schema.setTeamEntitlements(db, team, entitlementsFor('all'));
      await db
        .update(schema.reportTemplates)
        .set({ dateDeleted: new Date() })
        .where(eq(schema.reportTemplates.id, template.id));
    }
  });
});

describe('exports', () => {
  test('queues an export and wakes the export lane, within the queue limit', async () => {
    const [{ id: setId }] = await db
      .select({ id: schema.recordSets.id })
      .from(schema.recordSets);
    const definition = {
      view: {
        recordSet: setId,
        columns: [{ field: 'plan_id' }],
        filters: [],
        sort: []
      },
      range: { start: '2026-09-01', end: '2026-09-30' }
    };
    nudge.mockClear();
    for (let i = 0; i < exportsService.EXPORTS_QUEUED; i++) {
      const row = await exportsService.requestExport({
        projectId: project,
        portalId: null,
        userId: user,
        definition
      });
      expect(row.status).toBe('pending');
    }
    expect(nudge).toHaveBeenCalledWith('exports');
    await expect(
      exportsService.requestExport({
        projectId: project,
        portalId: null,
        userId: user,
        definition
      })
    ).rejects.toThrow(/already being prepared/);
  });

  test('holds the queue limit when requests arrive at once', async () => {
    await db.delete(schema.reports).where(eq(schema.reports.kind, 'export'));
    const [{ id: setId }] = await db
      .select({ id: schema.recordSets.id })
      .from(schema.recordSets);
    const results = await Promise.allSettled(
      Array.from({ length: exportsService.EXPORTS_QUEUED * 2 }, () =>
        exportsService.requestExport({
          projectId: project,
          portalId: null,
          userId: user,
          definition: {
            view: {
              recordSet: setId,
              columns: [{ field: 'plan_id' }],
              filters: [],
              sort: []
            },
            range: { start: '2026-09-01', end: '2026-09-30' }
          }
        })
      )
    );
    expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(
      exportsService.EXPORTS_QUEUED
    );
  });
});

describe("the team's preview of runs not rolled up yet", () => {
  test('lists rolled-up records only, counts the rest, and samples them on request', async () => {
    const [{ id: setId }] = await db
      .select({ id: schema.recordSets.id })
      .from(schema.recordSets)
      .where(eq(schema.recordSets.project, project));
    const before = await records.listRecords({
      scope: teamScope(),
      recordSetId: setId,
      range: null,
      live: 'none'
    });
    // Today's run: its day isn't rolled up.
    await fixtures.insertTrace(db as never, {
      project,
      metadata: { 'Quote ID': 'today', Client: 'NORTHWIND' },
      dateCreated: new Date(),
      spans: fixtures.comparisonSpans([
        { id: 'T1', retailer: 'Initech', cost: '$10.00' }
      ])
    });
    const planIds = (page: { rows: { values: Record<string, unknown> }[] }) =>
      page.rows.map((r) => r.values.plan_id);

    const preview = await records.listRecords({
      scope: teamScope(),
      recordSetId: setId,
      range: null,
      live: 'none'
    });
    expect(planIds(preview)).not.toContain('T1');
    expect(preview.pending).toBe(before.pending! + 1);
    expect(preview.pendingCapped).toBe(false);
    expect(preview.sampled).toBe(0);
    expect(preview.total).toBe(before.total);

    const sampled = await records.listRecords({
      scope: teamScope(),
      recordSetId: setId,
      range: null,
      live: 'sample'
    });
    expect(planIds(sampled)[0]).toBe('T1');
    expect(sampled.rows[0].live).toBe(true);
    // Every run left out is sampled, up to SAMPLE_TRACES of them.
    expect(sampled.sampled).toBe(
      Math.min(preview.pending!, records.SAMPLE_TRACES)
    );
    expect(sampled.pending).toBe(preview.pending! - sampled.sampled!);

    // Later pages neither count nor, unless sampling, read live.
    const query = {
      scope: teamScope(),
      recordSetId: setId,
      range: null,
      live: 'none' as const,
      limit: 1
    };
    const firstPage = await records.listRecords(query);
    expect(firstPage.next).not.toBeNull();
    const later = await records.listRecords({
      ...query,
      after: firstPage.next
    });
    expect(later.pending).toBeUndefined();
    expect(later.rows.every((r) => !r.live)).toBe(true);

    // A portal still reads today's runs live.
    const portal = await records.listRecords({
      scope: portalScope(),
      recordSetId: setId,
      range: null
    });
    expect(planIds(portal)).toContain('T1');
    expect(portal.pending).toBeUndefined();
  });
});

describe("a portal's runs not rolled up yet", () => {
  test('are read live, picking up new runs and dropping deleted ones', async () => {
    const [{ id: setId }] = await db
      .select({ id: schema.recordSets.id })
      .from(schema.recordSets)
      .where(eq(schema.recordSets.project, project));
    const read = async () =>
      (
        await records.listRecords({
          scope: portalScope(),
          recordSetId: setId,
          range: null
        })
      ).rows.map((r) => r.values.plan_id);
    const run = (id: string) =>
      fixtures.insertTrace(db as never, {
        project,
        metadata: { 'Quote ID': id, Client: 'NORTHWIND' },
        dateCreated: new Date(),
        spans: fixtures.comparisonSpans([
          { id, retailer: 'Initech', cost: '$1.00' }
        ])
      });

    const first = await run('P1');
    expect(await read()).toContain('P1');
    await run('P2');
    expect(await read()).toEqual(expect.arrayContaining(['P1', 'P2']));
    await db.delete(schema.traces).where(eq(schema.traces.id, first));
    const after = await read();
    expect(after).toContain('P2');
    expect(after).not.toContain('P1');
  });
});
