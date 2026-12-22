// Against PGlite with the real migrations, so the queries themselves are
// exercised. S3 and the report worker are stubbed.

import {
  describe,
  test,
  expect,
  vi,
  afterEach,
  beforeAll,
  beforeEach
} from 'vitest';
import { eq, sql } from 'drizzle-orm';
import * as schema from 'db';
import { insertPortals } from 'db/testFixtures';
import { entitlementsFor } from '@/test/entitlementsFor';

// A portal's team is its project's.
const teamOf = (project: string) =>
  sql<string>`(select team from projects where id = ${project})`;

const nudge = vi.hoisted(() => vi.fn(async () => undefined));

vi.mock('./database', async () =>
  (await import('@/test/database')).mockDatabase()
);
vi.mock('./reportWorker', () => ({ nudgeReportWorker: nudge }));
vi.mock('./s3', () => ({ s3: {}, presigningS3: {} }));
vi.mock('@aws-sdk/s3-request-presigner', () => ({
  getSignedUrl: vi.fn(async () => 'https://s3.example.com/signed')
}));

const { default: db } = await import('./database');
const svc = await import('./reports');
const { s3 } = await import('./s3');
const { templateDefinitionSchema } = await import('@/utils/reportDefinition');

let user: string;
let team: string;
let seq = 0;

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
      new Date('2027-01-01T00:00:00Z')
    )
  );
});

// Runs fn without audit records and with shorter retention, then puts
// everything back.
async function withLess(fn: () => Promise<void>) {
  const set = async (plan: 'most' | 'all') => {
    await schema.setTeamEntitlements(db, team, entitlementsFor(plan));
  };
  await set('most');
  try {
    await fn();
  } finally {
    await set('all');
  }
}

beforeEach(() => {
  nudge.mockClear();
});

async function seedProject() {
  seq += 1;
  const [project] = await db
    .insert(schema.projects)
    .values({
      slug: `project-${seq}`,
      name: `Project ${seq}`,
      team,
      timezone: 'UTC',
      dateCreated: new Date('2026-01-01T00:00:00Z')
    })
    .returning({ id: schema.projects.id });
  return project.id;
}

// Every day from the project's first up to yesterday, rolled up.
async function rollUpToYesterday(project: string) {
  const days: string[] = [];
  const end = new Date();
  end.setUTCDate(end.getUTCDate() - 1);
  for (
    const d = new Date('2026-01-01T00:00:00Z');
    d <= end;
    d.setUTCDate(d.getUTCDate() + 1)
  ) {
    days.push(d.toISOString().slice(0, 10));
  }
  await db.insert(schema.projectSummaryDays).values(
    days.map((date) => ({
      project,
      date,
      rollCount: 1,
      dateRolled: new Date(),
      timezone: 'UTC'
    }))
  );
}

async function newTemplate(project: string) {
  return svc.createTemplateFromDefault({
    projectId: project,
    userId: user,
    key: 'monthly_health'
  });
}

describe('templates', () => {
  test('are created from a default and listed with no report yet', async () => {
    const project = await seedProject();
    const created = await newTemplate(project);
    expect(created).toMatchObject({ name: 'Monthly health', version: 1 });

    const list = await svc.listTemplates(project);
    expect(list).toHaveLength(1);
    expect(list[0]).toMatchObject({
      id: created.id,
      period: { kind: 'previous_month' },
      lastReport: null
    });
  });

  test('keep their version when a save leaves the definition as it was', async () => {
    const project = await seedProject();
    const created = await newTemplate(project);
    // As the controller passes it: through the schema, which reorders keys.
    const definition = templateDefinitionSchema.parse(created.definition);

    const updated = await svc.updateTemplate({
      projectId: project,
      templateId: created.id,
      userId: user,
      name: 'Client health',
      definition
    });
    expect(updated).toMatchObject({ name: 'Client health', version: 1 });
  });

  test('save a changed definition as a new version', async () => {
    const project = await seedProject();
    const created = await newTemplate(project);
    const updated = await svc.updateTemplate({
      projectId: project,
      templateId: created.id,
      userId: user,
      definition: templateDefinitionSchema.parse({
        ...created.definition,
        period: { kind: 'previous_week' }
      })
    });
    expect(updated.version).toBe(2);
    expect(updated.definition.period).toEqual({ kind: 'previous_week' });
    const versions = await db
      .select()
      .from(schema.reportTemplateVersions)
      .where(eq(schema.reportTemplateVersions.template, created.id));
    expect(versions).toHaveLength(2);
  });

  test('list their versions newest first, with who saved each and its report count', async () => {
    const project = await seedProject();
    const created = await newTemplate(project);
    await svc.updateTemplate({
      projectId: project,
      templateId: created.id,
      userId: user,
      definition: templateDefinitionSchema.parse({
        ...created.definition,
        period: { kind: 'previous_week' }
      })
    });
    await db.insert(schema.reports).values(
      [1, 1].map((templateVersion) => ({
        project,
        template: created.id,
        templateVersion,
        scheduled: false,
        periodStart: new Date('2026-08-31T14:00:00Z'),
        periodEnd: new Date('2026-09-30T14:00:00Z'),
        timezone: 'UTC',
        resolvedFilter: {},
        final: false
      }))
    );

    const page = await svc.listTemplateVersions(project, created.id);
    expect(page).toMatchObject({ previousDefinition: null, next: null });
    expect(page.versions).toMatchObject([
      {
        version: 2,
        current: true,
        createdByName: 'Ada Lovelace',
        reportCount: 0,
        definition: { period: { kind: 'previous_week' } }
      },
      {
        version: 1,
        current: false,
        createdByName: 'Ada Lovelace',
        reportCount: 2,
        definition: { period: { kind: 'previous_month' } }
      }
    ]);
    expect(await svc.getTemplateVersion(project, created.id, 1)).toEqual(
      page.versions[1]
    );
  });

  test('list their versions a page at a time, with the definition before each page', async () => {
    const project = await seedProject();
    const created = await newTemplate(project);
    for (const days of [2, 3, 4, 5]) {
      await svc.updateTemplate({
        projectId: project,
        templateId: created.id,
        userId: user,
        definition: templateDefinitionSchema.parse({
          ...created.definition,
          period: { kind: 'last_n_days', days }
        })
      });
    }

    const first = await svc.listTemplateVersions(project, created.id, {
      limit: 2
    });
    expect(first.versions.map((v) => v.version)).toEqual([5, 4]);
    expect(first.next).toBe(4);
    expect(first.previousDefinition?.period).toEqual({
      kind: 'last_n_days',
      days: 3
    });

    const second = await svc.listTemplateVersions(project, created.id, {
      before: 4,
      limit: 2
    });
    expect(second.versions.map((v) => v.version)).toEqual([3, 2]);
    expect(second.next).toBe(2);

    const last = await svc.listTemplateVersions(project, created.id, {
      before: 2,
      limit: 2
    });
    expect(last).toMatchObject({ previousDefinition: null, next: null });
    expect(last.versions.map((v) => v.version)).toEqual([1]);
  });

  test("say when there's no such version", async () => {
    const project = await seedProject();
    const created = await newTemplate(project);
    await expect(
      svc.getTemplateVersion(project, created.id, 2)
    ).rejects.toMatchObject({ message: 'Template version not found' });
  });

  test("don't list a deleted template's versions, or another project's", async () => {
    const project = await seedProject();
    const other = await seedProject();
    const created = await newTemplate(project);
    await expect(
      svc.listTemplateVersions(other, created.id)
    ).rejects.toMatchObject({ message: 'Report template not found' });
    await expect(
      svc.getTemplateVersion(other, created.id, 1)
    ).rejects.toMatchObject({ message: 'Report template not found' });
    await svc.deleteTemplate(project, created.id);
    await expect(
      svc.listTemplateVersions(project, created.id)
    ).rejects.toMatchObject({ message: 'Report template not found' });
  });

  test('take records beside their blocks, not as a block', () => {
    const records = {
      id: 'quotes',
      title: 'Quotes',
      view: {
        recordSet: '00000000-0000-4000-8000-000000000001',
        columns: [{ field: 'plan_id' }],
        filters: [],
        sort: []
      },
      totals: ['annual_cost']
    };
    const base = {
      scope: [],
      period: { kind: 'previous_month' },
      blocks: [{ id: 'cover', type: 'cover', title: 'Audit pack' }]
    };
    expect(
      templateDefinitionSchema.parse({ ...base, records: [records] }).records
    ).toEqual([records]);
    expect(
      templateDefinitionSchema.safeParse({
        ...base,
        records: [records, records]
      }).success
    ).toBe(false);
    // Its ID names a file in storage.
    expect(
      templateDefinitionSchema.safeParse({
        ...base,
        records: [{ ...records, id: '../quotes' }]
      }).success
    ).toBe(false);
    expect(
      templateDefinitionSchema.safeParse({
        ...base,
        blocks: [...base.blocks, { ...records, type: 'records' }]
      }).success
    ).toBe(false);
  });

  test("can't be read, changed or deleted from another project", async () => {
    const project = await seedProject();
    const other = await seedProject();
    const created = await newTemplate(project);
    await expect(svc.getTemplate(other, created.id)).rejects.toMatchObject({
      name: 'NotFound'
    });
    await expect(
      svc.updateTemplate({
        projectId: other,
        templateId: created.id,
        userId: user,
        name: 'x'
      })
    ).rejects.toMatchObject({ name: 'NotFound' });
    await expect(svc.deleteTemplate(other, created.id)).rejects.toMatchObject({
      name: 'NotFound'
    });
  });

  test('are soft-deleted', async () => {
    const project = await seedProject();
    const created = await newTemplate(project);
    await svc.deleteTemplate(project, created.id);
    expect(await svc.listTemplates(project)).toHaveLength(0);
    await expect(svc.deleteTemplate(project, created.id)).rejects.toMatchObject(
      { name: 'NotFound' }
    );
  });
});

describe('requestReport', () => {
  test('refuses while the period is not summarised', async () => {
    const project = await seedProject();
    const created = await newTemplate(project);
    await expect(
      svc.requestReport({
        projectId: project,
        templateId: created.id,
        userId: user
      })
    ).rejects.toMatchObject({ name: 'BadRequest' });
    expect(nudge).not.toHaveBeenCalled();
  });

  test('queues a report and shows it as the latest', async () => {
    const project = await seedProject();
    await rollUpToYesterday(project);
    const created = await newTemplate(project);

    const { report } = await svc.requestReport({
      projectId: project,
      templateId: created.id,
      userId: user
    });
    expect(report).toMatchObject({
      status: 'pending',
      templateName: 'Monthly health',
      triggeredByName: 'Ada Lovelace',
      expired: false
    });
    expect(nudge).toHaveBeenCalledOnce();

    const [template] = await svc.listTemplates(project);
    expect(template.lastReport?.id).toBe(report.id);
    expect(
      await svc.listReports(project, { templateId: created.id })
    ).toHaveLength(1);
  });

  test('queues the report even when the worker could not be started', async () => {
    const project = await seedProject();
    await rollUpToYesterday(project);
    const created = await newTemplate(project);
    nudge.mockRejectedValueOnce(new Error('Lambda unavailable'));

    const { report } = await svc.requestReport({
      projectId: project,
      templateId: created.id,
      userId: user
    });
    // Its next scheduled run picks it up.
    expect(report.status).toBe('pending');
  });

  test('allows 20 an hour per project', async () => {
    const project = await seedProject();
    await rollUpToYesterday(project);
    const created = await newTemplate(project);
    const request = () =>
      svc.requestReport({
        projectId: project,
        templateId: created.id,
        userId: user
      });
    for (let i = 0; i < 20; i++) {
      await request();
    }
    await expect(request()).rejects.toMatchObject({ name: 'BadRequest' });
  });

  test('makes one per portal, each counted against the hourly limit', async () => {
    const project = await seedProject();
    await rollUpToYesterday(project);
    const portals = await Promise.all(
      ['acme', 'globex', 'initech'].map((name) => seedPortal(project, name))
    );
    const created = await newTemplate(project);
    await svc.updateTemplate({
      projectId: project,
      templateId: created.id,
      userId: user,
      portals
    });
    const request = () =>
      svc.requestReport({
        projectId: project,
        templateId: created.id,
        userId: user
      });
    const { report } = await request();
    // The first portal's, by name.
    expect(report.portalName).toBe('acme');
    expect(
      (await svc.listReports(project, { templateId: created.id }))
        .map((r) => r.portalName)
        .sort()
    ).toEqual(['acme', 'globex', 'initech']);
    // 18 of 20 used: three more would pass the limit.
    for (let i = 0; i < 5; i++) {
      await request();
    }
    await expect(request()).rejects.toMatchObject({
      name: 'BadRequest',
      message: expect.stringMatching(/this template makes 3/)
    });
  });
});

describe('reports', () => {
  test("can't be read from another project", async () => {
    const project = await seedProject();
    const other = await seedProject();
    await rollUpToYesterday(project);
    const created = await newTemplate(project);
    const { report } = await svc.requestReport({
      projectId: project,
      templateId: created.id,
      userId: user
    });
    const input = { projectId: other, reportId: report.id };
    await expect(svc.viewReport(input)).rejects.toMatchObject({
      name: 'NotFound'
    });
    await expect(svc.getReportDownloadUrl(input)).rejects.toMatchObject({
      name: 'NotFound'
    });
  });

  test("aren't viewable or downloadable until generated", async () => {
    const project = await seedProject();
    await rollUpToYesterday(project);
    const created = await newTemplate(project);
    const { report } = await svc.requestReport({
      projectId: project,
      templateId: created.id,
      userId: user
    });
    const input = { projectId: project, reportId: report.id };

    expect(await svc.viewReport(input)).toMatchObject({
      snapshot: null,
      deliveries: []
    });
    await expect(svc.getReportDownloadUrl(input)).rejects.toMatchObject({
      name: 'BadRequest'
    });
  });
});

// A complete report, as the worker would leave it.
async function seedCompleteReport(
  project: string,
  opts: {
    dateExpires?: Date | null;
    pdfHash?: string;
    portal?: string;
    status?: 'pending' | 'complete' | 'failed';
    kind?: 'summary' | 'export';
    attempts?: number;
  } = {}
) {
  const created = await newTemplate(project);
  const [row] = await db
    .insert(schema.reports)
    .values({
      project,
      template: created.id,
      templateVersion: 1,
      portal: opts.portal ?? null,
      kind: opts.kind,
      // Exports carry a name in place of a template version.
      definition: opts.kind === 'export' ? { name: 'Export' } : undefined,
      attempts: opts.attempts,
      status: opts.status ?? 'complete',
      scheduled: false,
      periodStart: new Date('2026-08-31T14:00:00Z'),
      periodEnd: new Date('2026-09-30T14:00:00Z'),
      timezone: 'Australia/Brisbane',
      resolvedFilter: {},
      final: true,
      snapshotPath: `reports/${project}/snapshot.json`,
      pdfPath: `reports/${project}/report.pdf`,
      pdfHash: opts.pdfHash ?? crypto.randomUUID(),
      dateExpires:
        opts.dateExpires === undefined
          ? new Date(Date.now() + 86_400_000)
          : opts.dateExpires
    })
    .returning();
  return row;
}

describe('getRetainedReports', () => {
  test('counts unexpired reports and when the last one expires', async () => {
    const project = await seedProject();
    expect(await svc.getRetainedReports(project)).toEqual({
      count: 0,
      keptForever: false,
      latestExpiry: null
    });

    const later = new Date('2099-01-01T00:00:00Z');
    await seedCompleteReport(project, { dateExpires: later });
    await seedCompleteReport(project);
    await seedCompleteReport(project, {
      dateExpires: new Date(Date.now() - 1000)
    });
    expect(await svc.getRetainedReports(project)).toEqual({
      count: 2,
      keptForever: false,
      latestExpiry: later
    });

    await seedCompleteReport(project, { dateExpires: null });
    expect(await svc.getRetainedReports(project)).toMatchObject({
      count: 3,
      keptForever: true,
      latestExpiry: null
    });
  });

  test("counts only a portal's reports when asked", async () => {
    const project = await seedProject();
    const [portal] = await insertPortals(db, {
      project,
      team: teamOf(project),
      name: 'Acme',
      slug: `acme-${seq}`
    });
    await seedCompleteReport(project);
    await seedCompleteReport(project, { portal: portal.id });
    expect(
      (await svc.getRetainedReports(project, { portalId: portal.id })).count
    ).toBe(1);
  });
});

describe('labels', () => {
  async function seedSeen(project: string) {
    const today = new Date().toISOString().slice(0, 10);
    await db.insert(schema.projectTraceSummaries).values(
      ['invoice-v2', 'email'].map((name) => ({
        project,
        date: today,
        environment: 'production',
        name,
        totalTraces: 1,
        errorTraces: 0,
        warnTraces: 0,
        durationSumMs: 1,
        durations: [1],
        errorReasons: {}
      }))
    );
    await db.insert(schema.projectExceptionLog).values({
      trace: crypto.randomUUID(),
      project,
      date: today,
      dateCreated: new Date(),
      name: 'invoice-v2',
      environment: 'production',
      status: 'error',
      reasons: [
        { status: 'error', reason: 'Supplier not found' },
        { status: 'warn', reason: 'Slow' }
      ],
      portalReasons: {}
    });
  }

  test('list what was seen recently, with any labels', async () => {
    const project = await seedProject();
    await seedSeen(project);
    await svc.setLabel({
      projectId: project,
      kind: 'workflow',
      raw: 'invoice-v2',
      label: 'Invoice processing'
    });
    // Labelled but not seen lately: still listed, so it can be cleared.
    await svc.setLabel({
      projectId: project,
      kind: 'reason',
      raw: 'Old error',
      label: 'Something old'
    });

    expect(await svc.listLabels(project)).toEqual({
      workflows: [
        { raw: 'email', label: null, seen: true },
        { raw: 'invoice-v2', label: 'Invoice processing', seen: true }
      ],
      reasons: [
        { raw: 'Old error', label: 'Something old', seen: false },
        { raw: 'Slow', label: null, seen: true },
        { raw: 'Supplier not found', label: null, seen: true }
      ]
    });
  });

  test('are replaced when set again and removed when cleared', async () => {
    const project = await seedProject();
    const set = (label: string | null) =>
      svc.setLabel({
        projectId: project,
        kind: 'workflow',
        raw: 'email',
        label
      });
    await set('Email');
    await set('Email triage');
    expect((await svc.listLabels(project)).workflows).toEqual([
      { raw: 'email', label: 'Email triage', seen: false }
    ]);
    await set(null);
    expect((await svc.listLabels(project)).workflows).toEqual([]);
  });
});

describe('label cap', () => {
  test('refuses a new label past 1,000 but still changes and clears existing ones', async () => {
    const project = await seedProject();
    await db.insert(schema.reportLabels).values(
      Array.from({ length: 1000 }, (_, i) => ({
        project,
        kind: 'workflow' as const,
        raw: `wf-${i}`,
        label: `Workflow ${i}`
      }))
    );
    const set = (raw: string, label: string | null) =>
      svc.setLabel({ projectId: project, kind: 'workflow', raw, label });

    await expect(set('wf-new', 'New')).rejects.toMatchObject({
      name: 'BadRequest'
    });
    await set('wf-0', 'Renamed');
    await set('wf-1', null);
    // Clearing one made room.
    await set('wf-new', 'New');
    const labels = (await svc.listLabels(project)).workflows;
    expect(labels.find((l) => l.raw === 'wf-0')?.label).toBe('Renamed');
    expect(labels.find((l) => l.raw === 'wf-new')?.label).toBe('New');
    expect(labels).toHaveLength(1000);
  });
});

describe('verifyIssuedFile', () => {
  test('matches an issued PDF, says only what the page shows, and logs it', async () => {
    const project = await seedProject();
    const hash = 'ab'.repeat(32);
    const report = await seedCompleteReport(project, { pdfHash: hash });

    const result = await svc.verifyIssuedFile(hash);
    const issued = {
      id: report.id,
      periodStart: '2026-09-01',
      periodEnd: '2026-09-30',
      timezone: 'Australia/Brisbane',
      teamName: 'Team',
      dateCreated: report.dateCreated,
      dateExpires: report.dateExpires,
      dateDeleted: null,
      expired: false
    };
    expect(result).toEqual({
      match: true,
      kind: 'pdf',
      report: issued,
      reports: [issued]
    });
  });

  test('matches a file issued with a report, listing every report that issued it', async () => {
    const project = await seedProject();
    const hash = '12'.repeat(32);
    const older = await seedCompleteReport(project);
    const newer = await seedCompleteReport(project);
    for (const report of [older, newer]) {
      await db.insert(schema.reportFiles).values({
        report: report.id,
        kind: 'csv',
        block: 'quotes',
        path: `reports/${project}/${report.id}/quotes.csv`,
        sha256: hash,
        bytes: 10
      });
    }
    const result = await svc.verifyIssuedFile(hash);
    expect(result).toMatchObject({ match: true, kind: 'csv' });
    expect(result.match && result.reports.map((r) => r.id)).toEqual([
      newer.id,
      older.id
    ]);
  });

  test('still matches once the report has expired', async () => {
    const project = await seedProject();
    const hash = 'cd'.repeat(32);
    await seedCompleteReport(project, {
      pdfHash: hash,
      dateExpires: new Date(Date.now() - 1000)
    });
    expect(await svc.verifyIssuedFile(hash)).toMatchObject({
      match: true,
      report: { expired: true }
    });
  });

  test("doesn't match an unknown hash", async () => {
    expect(await svc.verifyIssuedFile('ef'.repeat(32))).toEqual({
      match: false
    });
  });
});

describe('viewReport', () => {
  afterEach(() => {
    vi.unstubAllEnvs();
    delete (s3 as { send?: unknown }).send;
  });

  test('lists who it was emailed to, and how each email went', async () => {
    vi.stubEnv('ASSETS_BUCKET', 'assets');
    Object.assign(s3, {
      send: vi.fn(async () => ({
        Body: { transformToString: async () => '{"blocks":[]}' }
      }))
    });
    const project = await seedProject();
    const report = await seedCompleteReport(project);
    const sent = new Date('2026-10-01T02:01:00Z');
    await db.insert(schema.reportDeliveries).values([
      {
        report: report.id,
        audience: 'team',
        user,
        email: 'ada@example.com',
        payload: {},
        status: 'sent',
        dateSent: sent
      },
      {
        report: report.id,
        audience: 'portal',
        email: 'pam@example.com',
        payload: {},
        status: 'failed'
      }
    ]);

    const viewed = await svc.viewReport({
      projectId: project,
      reportId: report.id
    });
    expect(viewed.deliveries).toEqual([
      {
        email: 'ada@example.com',
        name: 'Ada Lovelace',
        audience: 'team',
        status: 'sent',
        dateSent: sent
      },
      {
        email: 'pam@example.com',
        name: null,
        audience: 'portal',
        status: 'failed',
        dateSent: null
      }
    ]);
  });
});

describe('deleteReport', () => {
  test('keeps the row and its hashes, drops its files, and records who', async () => {
    const project = await seedProject();
    const hash = '12'.repeat(32);
    const report = await seedCompleteReport(project, { pdfHash: hash });
    const input = { projectId: project, reportId: report.id, userId: user };

    await svc.deleteReport(input);

    const [row] = await db
      .select()
      .from(schema.reports)
      .where(eq(schema.reports.id, report.id));
    expect(row).toMatchObject({
      deletedBy: user,
      snapshotPath: null,
      pdfPath: null,
      pdfHash: hash
    });
    expect(row.dateDeleted).toBeInstanceOf(Date);
    const viewed = await svc.viewReport(input);
    expect(viewed).toMatchObject({
      deletedByName: 'Ada Lovelace',
      snapshot: null
    });
    await expect(svc.getReportDownloadUrl(input)).rejects.toThrow(
      'This report was deleted'
    );
    expect((await svc.getRetainedReports(project)).count).toBe(0);
    // Still genuine, and says so.
    expect(await svc.verifyIssuedFile(hash)).toMatchObject({
      match: true,
      report: { id: report.id, dateDeleted: row.dateDeleted }
    });
    await expect(svc.deleteReport(input)).rejects.toThrow('already deleted');
  });

  test("leaves files S3 couldn't delete to the purge job", async () => {
    const project = await seedProject();
    const report = await seedCompleteReport(project);
    const input = { projectId: project, reportId: report.id, userId: user };
    // S3 is a stub without send(), so deleting the files fails.
    vi.stubEnv('ASSETS_BUCKET', 'assets');
    try {
      await svc.deleteReport(input);
    } finally {
      vi.unstubAllEnvs();
    }
    const [row] = await db
      .select()
      .from(schema.reports)
      .where(eq(schema.reports.id, report.id));
    expect(row.dateDeleted).toBeInstanceOf(Date);
    expect(row.pdfPath).toBe(report.pdfPath);
    // Unreadable all the same.
    expect((await svc.viewReport(input)).snapshot).toBeNull();
  });

  test("refuses while it's being generated, or from another project", async () => {
    const project = await seedProject();
    const other = await seedProject();
    const pending = await seedCompleteReport(project, { status: 'pending' });
    await expect(
      svc.deleteReport({
        projectId: project,
        reportId: pending.id,
        userId: user
      })
    ).rejects.toThrow('still being generated');
    const done = await seedCompleteReport(project);
    await expect(
      svc.deleteReport({ projectId: other, reportId: done.id, userId: user })
    ).rejects.toMatchObject({ name: 'NotFound' });
  });
});

describe('regenerateReport', () => {
  test('queues a report for the same period that supersedes it', async () => {
    const project = await seedProject();
    await rollUpToYesterday(project);
    const created = await newTemplate(project);
    const { report: first } = await svc.requestReport({
      projectId: project,
      templateId: created.id,
      userId: user
    });
    await db
      .update(schema.reports)
      .set({ status: 'failed' })
      .where(eq(schema.reports.id, first.id));

    const { report: second } = await svc.regenerateReport({
      projectId: project,
      reportId: first.id,
      userId: user
    });
    expect(second).toMatchObject({
      status: 'pending',
      supersedes: first.id,
      periodStart: first.periodStart,
      periodEnd: first.periodEnd
    });
    expect(nudge).toHaveBeenCalledTimes(2);
  });

  test("refuses one that's still being generated", async () => {
    const project = await seedProject();
    await rollUpToYesterday(project);
    const created = await newTemplate(project);
    const { report } = await svc.requestReport({
      projectId: project,
      templateId: created.id,
      userId: user
    });
    await expect(
      svc.regenerateReport({
        projectId: project,
        reportId: report.id,
        userId: user
      })
    ).rejects.toMatchObject({ name: 'BadRequest' });
  });
});

// Named as given; the slug made unique, since every project here shares
// one team.
async function seedPortal(project: string, name = 'acme') {
  seq += 1;
  const [portal] = await insertPortals(db, {
    project,
    team: teamOf(project),
    name,
    slug: `${name}-${seq}`
  });
  return portal.id;
}

describe('who a template is for', () => {
  test("scopes a template to one of its project's portals, and back to team-only", async () => {
    const project = await seedProject();
    const portal = await seedPortal(project);
    const created = await newTemplate(project);

    const scoped = await svc.updateTemplate({
      projectId: project,
      templateId: created.id,
      userId: user,
      portals: [portal]
    });
    expect(scoped).toMatchObject({
      portals: [{ id: portal, name: 'acme' }],
      allPortals: false,
      version: 1
    });
    expect((await svc.listTemplates(project))[0]).toMatchObject({
      portals: [{ id: portal, name: 'acme' }]
    });
    // The one portal is kept on the template too.
    const [row] = await db
      .select({ portal: schema.reportTemplates.portal })
      .from(schema.reportTemplates)
      .where(eq(schema.reportTemplates.id, created.id));
    expect(row.portal).toBe(portal);

    // Left out: unchanged.
    await svc.updateTemplate({
      projectId: project,
      templateId: created.id,
      userId: user,
      name: 'Renamed'
    });
    expect((await svc.getTemplate(project, created.id)).portals).toEqual([
      { id: portal, name: 'acme' }
    ]);

    const unscoped = await svc.updateTemplate({
      projectId: project,
      templateId: created.id,
      userId: user,
      portals: []
    });
    expect(unscoped).toMatchObject({ portals: [], allPortals: false });
  });

  test('is for several portals, or every portal, now and later', async () => {
    const project = await seedProject();
    const globex = await seedPortal(project, 'globex');
    const acme = await seedPortal(project, 'acme');
    const created = await newTemplate(project);

    const several = await svc.updateTemplate({
      projectId: project,
      templateId: created.id,
      userId: user,
      portals: [globex, acme]
    });
    expect(several.portals.map((p) => p.name)).toEqual(['acme', 'globex']);
    const [row] = await db
      .select({ portal: schema.reportTemplates.portal })
      .from(schema.reportTemplates)
      .where(eq(schema.reportTemplates.id, created.id));
    expect(row.portal).toBeNull();
    for (const portal of [acme, globex]) {
      expect(
        (await svc.listPortalReports(project, portal)).scopedTemplates
      ).toBe(1);
    }

    const every = await svc.updateTemplate({
      projectId: project,
      templateId: created.id,
      userId: user,
      allPortals: true
    });
    expect(every.allPortals).toBe(true);
    const initech = await seedPortal(project, 'initech');
    expect(
      (await svc.getTemplate(project, created.id)).portals.map((p) => p.name)
    ).toEqual(['acme', 'globex', 'initech']);
    expect(
      (await svc.listPortalReports(project, initech)).scopedTemplates
    ).toBe(1);
  });

  test('forgets a portal that is deleted', async () => {
    const project = await seedProject();
    const acme = await seedPortal(project, 'acme');
    const globex = await seedPortal(project, 'globex');
    const created = await newTemplate(project);
    await svc.updateTemplate({
      projectId: project,
      templateId: created.id,
      userId: user,
      portals: [acme, globex]
    });
    await db
      .delete(schema.portalProjects)
      .where(eq(schema.portalProjects.id, globex));
    expect((await svc.getTemplate(project, created.id)).portals).toEqual([
      { id: acme, name: 'acme' }
    ]);
  });

  test("refuses another project's portal", async () => {
    const project = await seedProject();
    const other = await seedProject();
    const theirs = await seedPortal(other);
    const created = await newTemplate(project);
    await expect(
      svc.updateTemplate({
        projectId: project,
        templateId: created.id,
        userId: user,
        portals: [theirs]
      })
    ).rejects.toMatchObject({
      name: 'BadRequest',
      message: 'Portal not found'
    });
    expect((await svc.getTemplate(project, created.id)).portals).toEqual([]);
  });

  test("never moves the reports it's already produced", async () => {
    const project = await seedProject();
    const portal = await seedPortal(project);
    const report = await seedCompleteReport(project);
    await svc.updateTemplate({
      projectId: project,
      templateId: report.template!,
      userId: user,
      portals: [portal]
    });
    const [row] = await db
      .select({ portal: schema.reports.portal })
      .from(schema.reports)
      .where(eq(schema.reports.id, report.id));
    expect(row.portal).toBeNull();
  });
});

describe('listReportPortals', () => {
  test("lists the project's portals by name, nothing else", async () => {
    const project = await seedProject();
    const other = await seedProject();
    const globex = await seedPortal(project, 'globex');
    const acme = await seedPortal(project, 'acme');
    await seedPortal(other, 'initech');
    expect(await svc.listReportPortals(project)).toEqual([
      { id: acme, name: 'acme' },
      { id: globex, name: 'globex' }
    ]);
  });
});

describe('duplicateTemplate', () => {
  test("copies the template's settings, team-only, as a new version 1", async () => {
    const project = await seedProject();
    const portal = await seedPortal(project);
    const created = await newTemplate(project);
    const definition = {
      ...created.definition,
      period: { kind: 'previous_week' as const }
    };
    await svc.updateTemplate({
      projectId: project,
      templateId: created.id,
      userId: user,
      retention: '2y',
      portals: [portal],
      definition
    });

    const copy = await svc.duplicateTemplate({
      projectId: project,
      templateId: created.id,
      userId: user
    });
    expect(copy).toMatchObject({
      name: 'Monthly health (copy)',
      description: created.description,
      retention: '2y',
      portals: [],
      allPortals: false,
      version: 1,
      definition: { period: { kind: 'previous_week' } }
    });
    expect(copy.id).not.toBe(created.id);
    expect(await svc.listTemplates(project)).toHaveLength(2);
  });

  test('keeps within the template cap', async () => {
    const project = await seedProject();
    const created = await newTemplate(project);
    for (let i = 1; i < 25; i++) {
      await newTemplate(project);
    }
    await expect(
      svc.duplicateTemplate({
        projectId: project,
        templateId: created.id,
        userId: user
      })
    ).rejects.toThrow('at most 25');
  });

  test("can't copy another project's template", async () => {
    const project = await seedProject();
    const other = await seedProject();
    const theirs = await newTemplate(other);
    await expect(
      svc.duplicateTemplate({
        projectId: project,
        templateId: theirs.id,
        userId: user
      })
    ).rejects.toMatchObject({ name: 'NotFound' });
  });
});

describe('listReports by portal', () => {
  test("filters to a portal's reports, or the team-only ones", async () => {
    const project = await seedProject();
    const portal = await seedPortal(project);
    const forPortal = await seedCompleteReport(project, { portal });
    const teamOnly = await seedCompleteReport(project);

    const ids = async (opts: { portal?: string | null }) =>
      (await svc.listReports(project, opts)).map((r) => r.id);
    expect(await ids({ portal })).toEqual([forPortal.id]);
    expect(await ids({ portal: null })).toEqual([teamOnly.id]);
    expect((await ids({})).sort()).toEqual([forPortal.id, teamOnly.id].sort());
    expect((await svc.listReports(project, { portal }))[0].portalName).toBe(
      'acme'
    );
  });
});

describe("a portal's reports", () => {
  const snapshot = { blocks: [], attentionCount: 0 };
  beforeEach(() => {
    vi.stubEnv('ASSETS_BUCKET', 'assets');
    Object.assign(s3, {
      send: vi.fn(async () => ({
        Body: { transformToString: async () => JSON.stringify(snapshot) }
      }))
    });
  });
  afterEach(() => {
    vi.unstubAllEnvs();
    delete (s3 as { send?: unknown }).send;
  });

  test('lists only its complete, undeleted reports, newest first', async () => {
    const project = await seedProject();
    const portal = await seedPortal(project);
    const otherPortal = await seedPortal(project, 'globex');
    const older = await seedCompleteReport(project, { portal });
    const newer = await seedCompleteReport(project, { portal });
    await seedCompleteReport(project, { portal, status: 'failed' });
    await seedCompleteReport(project, { portal, status: 'pending' });
    const deleted = await seedCompleteReport(project, { portal });
    await db
      .update(schema.reports)
      .set({ dateDeleted: new Date() })
      .where(eq(schema.reports.id, deleted.id));
    await seedCompleteReport(project, { portal: otherPortal });
    await seedCompleteReport(project);

    const { reports } = await svc.listPortalReports(project, portal);
    expect(reports.map((r) => r.id)).toEqual([newer.id, older.id]);
    // Nothing about who made it or how.
    expect(Object.keys(reports[0]).sort()).toEqual(
      [
        'attentionCount',
        'dateCreated',
        'dateExpires',
        'expired',
        'final',
        'id',
        'kind',
        'pdfHash',
        'periodEnd',
        'periodStart',
        'replacedBy',
        'snapshotHash',
        'status',
        'templateName',
        'timezone'
      ].sort()
    );
    expect(reports[0].status).toBe('complete');
  });

  // Shared, not each member's own: every member sees the same data.
  test("lists its members' exports from the moment they're asked for", async () => {
    const project = await seedProject();
    const portal = await seedPortal(project);
    const failed = await seedCompleteReport(project, {
      portal,
      kind: 'export',
      status: 'failed'
    });
    const generating = await seedCompleteReport(project, {
      portal,
      kind: 'export',
      status: 'pending',
      attempts: 1
    });
    const queued = await seedCompleteReport(project, {
      portal,
      kind: 'export',
      status: 'pending'
    });
    // The team's summaries still only once they're issued.
    await seedCompleteReport(project, { portal, status: 'pending' });

    const { reports } = await svc.listPortalReports(project, portal);
    expect(reports.map((r) => [r.id, r.status])).toEqual([
      [queued.id, 'queued'],
      [generating.id, 'generating'],
      [failed.id, 'failed']
    ]);
    // Only an issued one can be opened.
    await expect(
      svc.viewPortalReport({
        projectId: project,
        portalId: portal,
        reportId: queued.id
      })
    ).rejects.toThrow('Report not found');
  });

  test('marks a report replaced by a complete regeneration', async () => {
    const project = await seedProject();
    const portal = await seedPortal(project);
    const original = await seedCompleteReport(project, { portal });
    const failedRetry = await seedCompleteReport(project, {
      portal,
      status: 'failed'
    });
    await db
      .update(schema.reports)
      .set({ supersedes: original.id })
      .where(eq(schema.reports.id, failedRetry.id));
    const byId = async () =>
      new Map(
        (await svc.listPortalReports(project, portal)).reports.map((r) => [
          r.id,
          r.replacedBy
        ])
      );
    // A failed regeneration replaces nothing, nor does one that went to
    // another portal.
    const elsewhere = await seedCompleteReport(project, {
      portal: await seedPortal(project, 'globex')
    });
    await db
      .update(schema.reports)
      .set({ supersedes: original.id })
      .where(eq(schema.reports.id, elsewhere.id));
    expect((await byId()).get(original.id)).toBeNull();

    const replacement = await seedCompleteReport(project, { portal });
    await db
      .update(schema.reports)
      .set({ supersedes: original.id })
      .where(eq(schema.reports.id, replacement.id));
    expect((await byId()).get(original.id)).toBe(replacement.id);
  });

  test('gives the latest few its members would open, however many others there are', async () => {
    const project = await seedProject();
    const portal = await seedPortal(project);
    const kept = [];
    for (let i = 0; i < 3; i += 1) {
      kept.push(await seedCompleteReport(project, { portal }));
    }
    const original = await seedCompleteReport(project, { portal });
    const regenerated = await seedCompleteReport(project, { portal });
    await db
      .update(schema.reports)
      .set({ supersedes: original.id })
      .where(eq(schema.reports.id, regenerated.id));
    // Newer than all of those and none openable, beyond any fixed over-fetch.
    for (let i = 0; i < 12; i += 1) {
      await seedCompleteReport(project, { portal, kind: 'export' });
    }
    await seedCompleteReport(project, {
      portal,
      dateExpires: new Date(Date.now() - 1000)
    });
    await seedCompleteReport(project, { portal, status: 'pending' });
    await seedCompleteReport(project, { portal, status: 'failed' });
    await seedCompleteReport(project, {
      portal: await seedPortal(project, 'globex')
    });

    const latest = await svc.latestPortalReports(project, portal, 2);
    expect(latest.map((r) => r.id)).toEqual([regenerated.id, kept[2].id]);
    expect(Object.keys(latest[0]).sort()).toEqual(
      [
        'dateCreated',
        'final',
        'id',
        'periodEnd',
        'periodStart',
        'templateName'
      ].sort()
    );
  });

  test('counts the templates scoped to it, so the tab can stay hidden', async () => {
    const project = await seedProject();
    const portal = await seedPortal(project);
    expect(await svc.listPortalReports(project, portal)).toEqual({
      reports: [],
      scopedTemplates: 0
    });
    const created = await newTemplate(project);
    await svc.updateTemplate({
      projectId: project,
      templateId: created.id,
      userId: user,
      portals: [portal]
    });
    expect((await svc.listPortalReports(project, portal)).scopedTemplates).toBe(
      1
    );
    await svc.deleteTemplate(project, created.id);
    expect((await svc.listPortalReports(project, portal)).scopedTemplates).toBe(
      0
    );
  });

  test('views and downloads within the portal', async () => {
    const project = await seedProject();
    const portal = await seedPortal(project);
    const report = await seedCompleteReport(project, { portal });
    const input = {
      projectId: project,
      portalId: portal,
      reportId: report.id
    };

    const viewed = await svc.viewPortalReport(input);
    expect(viewed).toMatchObject({ id: report.id, snapshot });
    expect(viewed).not.toHaveProperty('triggeredByName');
    expect(viewed).not.toHaveProperty('deliveries');
    expect(await svc.getPortalReportDownloadUrl(input)).toBe(
      'https://s3.example.com/signed'
    );
  });

  test("can't reach another portal's, a team-only, or an unfinished report", async () => {
    const project = await seedProject();
    const portal = await seedPortal(project);
    const otherPortal = await seedPortal(project, 'globex');
    const reports = [
      await seedCompleteReport(project, { portal: otherPortal }),
      await seedCompleteReport(project),
      await seedCompleteReport(project, { portal, status: 'pending' }),
      await seedCompleteReport(project, { portal, status: 'failed' })
    ];
    for (const report of reports) {
      const input = {
        projectId: project,
        portalId: portal,
        reportId: report.id,
        userId: user
      };
      await expect(svc.viewPortalReport(input)).rejects.toMatchObject({
        name: 'NotFound'
      });
      await expect(svc.getPortalReportDownloadUrl(input)).rejects.toMatchObject(
        { name: 'NotFound' }
      );
    }
  });

  test('shows an expired report as expired, with nothing to view or download', async () => {
    const project = await seedProject();
    const portal = await seedPortal(project);
    const report = await seedCompleteReport(project, {
      portal,
      dateExpires: new Date(Date.now() - 1000)
    });
    const input = {
      projectId: project,
      portalId: portal,
      reportId: report.id
    };
    expect(await svc.viewPortalReport(input)).toMatchObject({
      expired: true,
      snapshot: null
    });
    await expect(svc.getPortalReportDownloadUrl(input)).rejects.toThrow(
      'This report has expired'
    );
  });
});

describe('template schedules', () => {
  async function teammate(project: string, email: string) {
    const [project_] = await db
      .select({ team: schema.projects.team })
      .from(schema.projects)
      .where(eq(schema.projects.id, project));
    const [member] = await db
      .insert(schema.users)
      .values({
        firstName: 'Team',
        lastName: 'Mate',
        email
      })
      .returning({ id: schema.users.id });
    await db
      .insert(schema.teamMembers)
      .values({ team: project_.team, user: member.id, role: 'developer' });
    return member.id;
  }

  test('turn on for a monthly template, from now', async () => {
    const project = await seedProject();
    const created = await newTemplate(project);
    const before = new Date();
    await svc.updateTemplate({
      projectId: project,
      templateId: created.id,
      userId: user,
      scheduled: true
    });
    const [row] = await db
      .select()
      .from(schema.reportTemplates)
      .where(eq(schema.reportTemplates.id, created.id));
    expect(row.scheduled).toBe(true);
    expect(row.dateScheduled!.getTime()).toBeGreaterThanOrEqual(
      before.getTime()
    );

    // Saving again leaves when it started alone.
    await svc.updateTemplate({
      projectId: project,
      templateId: created.id,
      userId: user,
      scheduled: true,
      name: 'Renamed'
    });
    const [again] = await db
      .select()
      .from(schema.reportTemplates)
      .where(eq(schema.reportTemplates.id, created.id));
    expect(again.dateScheduled).toEqual(row.dateScheduled);
  });

  test("can't follow a period other than the previous week or month", async () => {
    const project = await seedProject();
    const created = await newTemplate(project);
    const rolling = {
      ...created.definition,
      period: { kind: 'last_n_days' as const, days: 30 }
    };
    await expect(
      svc.updateTemplate({
        projectId: project,
        templateId: created.id,
        userId: user,
        scheduled: true,
        definition: rolling
      })
    ).rejects.toThrow('previous week or previous month');

    // Nor can a scheduled template's period change to one.
    await svc.updateTemplate({
      projectId: project,
      templateId: created.id,
      userId: user,
      scheduled: true
    });
    await expect(
      svc.updateTemplate({
        projectId: project,
        templateId: created.id,
        userId: user,
        definition: rolling
      })
    ).rejects.toThrow('previous week or previous month');
  });

  test('email team members on the team, the owner included', async () => {
    const project = await seedProject();
    const created = await newTemplate(project);
    const mate = await teammate(project, `mate-${project}@example.com`);
    const updated = await svc.updateTemplate({
      projectId: project,
      templateId: created.id,
      userId: user,
      // The seeded user owns the team.
      recipients: { portalMembers: true, teamMembers: [mate, user, mate] }
    });
    expect(updated.recipients).toEqual({
      portalMembers: true,
      teamMembers: [mate, user]
    });
  });

  test('keep only recipients who are on the team', async () => {
    const project = await seedProject();
    const created = await newTemplate(project);
    // On another team.
    const [otherTeam] = await db
      .insert(schema.teams)
      .values({ slug: `other-${project}`, name: 'Other', owner: user })
      .returning({ id: schema.teams.id });
    const [stranger] = await db
      .insert(schema.users)
      .values({
        firstName: 'Stranger',
        lastName: 'Danger',
        email: `stranger-${project}@example.com`
      })
      .returning({ id: schema.users.id });
    await db
      .insert(schema.teamMembers)
      .values({ team: otherTeam.id, user: stranger.id, role: 'admin' });
    // Someone who has left (or never joined) is dropped, not refused, so a
    // template chosen before they left still saves.
    const updated = await svc.updateTemplate({
      projectId: project,
      templateId: created.id,
      userId: user,
      recipients: { portalMembers: false, teamMembers: [stranger.id, user] }
    });
    expect(updated.recipients).toEqual({
      portalMembers: false,
      teamMembers: [user]
    });
  });
});

describe('portal labels', () => {
  test("list what the portal has seen, its overrides beside the project's labels", async () => {
    const project = await seedProject();
    const portal = await seedPortal(project);
    const today = new Date().toISOString().slice(0, 10);
    // The portal sees one workflow; the project sees two.
    await db.insert(schema.projectTraceSummaries).values(
      [
        { name: 'invoice-v2', portal },
        { name: 'invoice-v2', portal: null },
        { name: 'internal-sync', portal: null }
      ].map(({ name, portal: p }) => ({
        project,
        portal: p,
        date: today,
        environment: 'production',
        name,
        totalTraces: 1,
        errorTraces: 0,
        warnTraces: 0,
        durationSumMs: 1,
        durations: [1],
        errorReasons: {}
      }))
    );
    await db.insert(schema.projectExceptionLog).values({
      trace: crypto.randomUUID(),
      project,
      date: today,
      dateCreated: new Date(),
      name: 'invoice-v2',
      environment: 'production',
      status: 'error',
      reasons: [
        { status: 'error', reason: 'Hidden stack trace' },
        { status: 'warn', reason: 'Slow' }
      ],
      portalReasons: { [portal]: [{ status: 'warn', reason: 'Slow' }] }
    });
    await svc.setLabel({
      projectId: project,
      kind: 'workflow',
      raw: 'invoice-v2',
      label: 'Invoice processing'
    });
    await svc.setLabel({
      projectId: project,
      portal,
      kind: 'reason',
      raw: 'Slow',
      label: 'Running slowly'
    });

    expect(await svc.listLabels(project, { portalId: portal })).toEqual({
      workflows: [
        {
          raw: 'invoice-v2',
          label: null,
          projectLabel: 'Invoice processing',
          seen: true
        }
      ],
      reasons: [
        {
          raw: 'Slow',
          label: 'Running slowly',
          projectLabel: null,
          seen: true
        }
      ]
    });
    // The project's own view is unchanged by the portal's override.
    const own = await svc.listLabels(project);
    expect(own.reasons.find((r) => r.raw === 'Slow')).toEqual({
      raw: 'Slow',
      label: null,
      seen: true
    });
  });

  test("clear a portal's override without touching the project's label", async () => {
    const project = await seedProject();
    const portal = await seedPortal(project);
    const set = (p: string | null, label: string | null) =>
      svc.setLabel({
        projectId: project,
        portal: p,
        kind: 'workflow',
        raw: 'email',
        label
      });
    await set(null, 'Email triage');
    await set(portal, 'Inbox');
    await set(portal, null);
    const rows = await db
      .select({
        portal: schema.reportLabels.portal,
        label: schema.reportLabels.label
      })
      .from(schema.reportLabels)
      .where(eq(schema.reportLabels.project, project));
    expect(rows).toEqual([{ portal: null, label: 'Email triage' }]);
  });

  test("refuse another project's portal", async () => {
    const project = await seedProject();
    const theirs = await seedPortal(await seedProject());
    await expect(svc.listLabels(project, { portalId: theirs })).rejects.toThrow(
      'Portal not found'
    );
    await expect(
      svc.setLabel({
        projectId: project,
        portal: theirs,
        kind: 'workflow',
        raw: 'email',
        label: 'Inbox'
      })
    ).rejects.toThrow('Portal not found');
  });
});

describe('reports with fewer entitlements', () => {
  test('can be scheduled, and kept up to 2 years', async () => {
    const project = await seedProject();
    const created = await newTemplate(project);
    await withLess(async () => {
      expect(
        (
          await svc.updateTemplate({
            projectId: project,
            templateId: created.id,
            userId: user,
            scheduled: true,
            retention: '2y'
          })
        ).retention
      ).toBe('2y');
      // Longer than the team may keep reports.
      await expect(
        svc.updateTemplate({
          projectId: project,
          templateId: created.id,
          userId: user,
          retention: '7y'
        })
      ).rejects.toMatchObject({
        name: 'Forbidden',
        message: "Your team can't keep reports for that long."
      });
    });
  });

  test('starts a new template at a year', async () => {
    const project = await seedProject();
    await withLess(async () => {
      expect((await newTemplate(project)).retention).toBe('1y');
    });
  });

  test('still saves a template set up with everything, schedule and all', async () => {
    const project = await seedProject();
    const created = await newTemplate(project);
    await svc.updateTemplate({
      projectId: project,
      templateId: created.id,
      userId: user,
      scheduled: true,
      retention: '7y'
    });
    await withLess(async () => {
      // As the dashboard saves it: every setting, unchanged ones included.
      const saved = await svc.updateTemplate({
        projectId: project,
        templateId: created.id,
        userId: user,
        name: 'Renamed',
        scheduled: true,
        retention: '7y'
      });
      expect(saved).toMatchObject({
        name: 'Renamed',
        scheduled: true,
        retention: '7y'
      });
      // Its copy is kept no longer than is now allowed.
      const copy = await svc.duplicateTemplate({
        projectId: project,
        templateId: created.id,
        userId: user
      });
      expect(copy.retention).toBe('2y');
    });
  });
});

describe('deleting a template', () => {
  // A complete report from `template`, as the worker would leave it.
  async function reportFrom(
    project: string,
    template: string,
    status: 'complete' | 'pending' = 'complete'
  ) {
    const [row] = await db
      .insert(schema.reports)
      .values({
        project,
        template,
        templateVersion: 1,
        status,
        scheduled: false,
        periodStart: new Date('2026-09-01T00:00:00Z'),
        periodEnd: new Date('2026-10-01T00:00:00Z'),
        timezone: 'UTC',
        resolvedFilter: {},
        final: true,
        pdfHash: crypto.randomUUID(),
        dateExpires: new Date('2027-10-01T00:00:00Z')
      })
      .returning({ id: schema.reports.id });
    return row.id;
  }

  test('keeps its reports, marked as from a deleted template', async () => {
    const project = await seedProject();
    const created = await newTemplate(project);
    const report = await reportFrom(project, created.id);
    expect(
      await svc.getRetainedReports(project, { templateId: created.id })
    ).toMatchObject({ count: 1 });

    await svc.deleteTemplate(project, created.id);
    const [listed] = await svc.listReports(project);
    expect(listed).toMatchObject({
      id: report,
      templateDeleted: true,
      dateDeleted: null
    });
  });

  test('deletes its reports too when an admin asks, each on record', async () => {
    const project = await seedProject();
    const created = await newTemplate(project);
    const report = await reportFrom(project, created.id);
    const other = await reportFrom(project, (await newTemplate(project)).id);

    await svc.deleteTemplate(project, created.id, { reportsDeletedBy: user });
    const byId = new Map(
      (await svc.listReports(project)).map((r) => [r.id, r])
    );
    expect(byId.get(report)).toMatchObject({ deletedByName: 'Ada Lovelace' });
    expect(byId.get(report)?.dateDeleted).toBeInstanceOf(Date);
    // Another template's report is untouched.
    expect(byId.get(other)?.dateDeleted).toBeNull();
  });

  test('refuses, deleting nothing, while one of its reports is being generated', async () => {
    const project = await seedProject();
    const created = await newTemplate(project);
    const done = await reportFrom(project, created.id);
    await reportFrom(project, created.id, 'pending');

    await expect(
      svc.deleteTemplate(project, created.id, { reportsDeletedBy: user })
    ).rejects.toThrow('still being generated');
    expect(await svc.listTemplates(project)).toHaveLength(1);
    const [row] = await db
      .select({ dateDeleted: schema.reports.dateDeleted })
      .from(schema.reports)
      .where(eq(schema.reports.id, done));
    expect(row.dateDeleted).toBeNull();
  });
});
