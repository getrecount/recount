// The Portal API end to end against PGlite. Above all: a key sees its
// portal, through its filters, and nothing else.
import type { AddressInfo } from 'node:net';
import { afterAll, beforeAll, describe, expect, test, vi } from 'vitest';
import { eq } from 'drizzle-orm';
import * as schema from 'db';
import { entitlementsFor } from '@/test/entitlementsFor';

vi.mock('@/services/database', async () =>
  (await import('@/test/database')).mockDatabase()
);
vi.mock('@/services/reportWorker', () => ({
  nudgeReportWorker: async () => undefined
}));

const { default: db } = await import('@/services/database');
const { createRecordSet, insertTrace, QUOTED_PLANS } =
  await import('db/testFixtures');
const { createPortalApiKey, revokePortalApiKey } =
  await import('@/services/portalApiKeys');
const { listReports } = await import('@/services/reports');
const express = (await import('express')).default;
const { default: portalApiRouter } = await import('./portalApi');
const { default: errorResponse } = await import('@/middleware/errorResponse');

type TestDb = Parameters<typeof insertTrace>[0];
const raw = db as unknown as TestDb;

let base: string;
let close: () => void;
let owner: string;
let seq = 0;

beforeAll(async () => {
  [{ id: owner }] = await db
    .insert(schema.users)
    .values({ email: 'owner@northwind.com', firstName: 'Ada', lastName: 'L' })
    .returning({ id: schema.users.id });

  const app = express();
  app.use(express.json());
  app.use('/v1/portal', portalApiRouter);
  app.use(errorResponse);
  const server = app.listen(0);
  await new Promise((resolve) => server.once('listening', resolve));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  close = () => server.close();
});

afterAll(() => close());

// One project in two portals, each filtered to its client, with a trace each.
async function seed(plan: 'none' | 'most' | 'all' = 'all') {
  seq += 1;
  const [team] = await db
    .insert(schema.teams)
    .values({ slug: `team-${seq}`, name: `Team ${seq}`, owner })
    .returning();
  await schema.setTeamEntitlements(
    db,
    team.id,
    entitlementsFor(
      plan,
      new Date('2026-01-01T00:00:00Z'),
      new Date('2027-01-01T00:00:00Z')
    )
  );
  const [project] = await db
    .insert(schema.projects)
    .values({ slug: 'energy', name: 'Energy', team: team.id, timezone: 'UTC' })
    .returning();

  const portalFor = async (client: string) => {
    const [portal] = await db
      .insert(schema.portals)
      .values({ team: team.id, name: client, slug: client })
      .returning();
    const [link] = await db
      .insert(schema.portalProjects)
      .values({
        portal: portal.id,
        project: project.id,
        team: team.id,
        label: `${client} plans`,
        slug: `${client}-plans`,
        metadataFilter: { client }
      })
      .returning();
    const key = await createPortalApiKey({
      portalId: portal.id,
      name: `${client} site`,
      createdBy: owner
    });
    const trace = await insertTrace(raw, {
      project: project.id,
      name: `${client} comparison`,
      metadata: { client },
      dateCreated: new Date('2026-09-10T00:00:00Z'),
      spans: []
    });
    return { portal, link, key, trace };
  };

  return {
    team,
    project,
    acme: await portalFor('acme'),
    globex: await portalFor('globex')
  };
}

function get(path: string, key?: string) {
  return fetch(`${base}/v1/portal${path}`, {
    headers: key ? { 'x-api-key': key } : {}
  });
}

function post(path: string, key: string, body: unknown) {
  return fetch(`${base}/v1/portal${path}`, {
    method: 'POST',
    headers: { 'x-api-key': key, 'content-type': 'application/json' },
    body: JSON.stringify(body)
  });
}

describe('a Portal API key', () => {
  test('is needed, and has to be a live one', async () => {
    const { acme } = await seed();
    expect((await get('/')).status).toBe(401);
    expect((await get('/', 'portal_nope.nope')).status).toBe(401);
    // Right id, wrong secret.
    const [, id] = /^portal_([^.]+)\./.exec(acme.key.raw)!;
    expect((await get('/', `portal_${id}.${'0'.repeat(64)}`)).status).toBe(401);
    // A project ingest key isn't a portal key.
    expect((await get('/', 'live_abc.def')).status).toBe(401);

    expect((await get('/', acme.key.raw)).status).toBe(200);
    await revokePortalApiKey(acme.portal.id, acme.key.id);
    expect((await get('/', acme.key.raw)).status).toBe(401);
  });

  test('reads its own portal and the projects it shows', async () => {
    const { acme } = await seed();
    const res = await get('/', acme.key.raw);
    expect(await res.json()).toEqual({
      data: {
        id: acme.portal.id,
        name: 'acme',
        slug: 'acme',
        description: null,
        projects: [
          {
            slug: 'acme-plans',
            name: 'acme plans',
            description: null,
            timezone: 'UTC'
          }
        ]
      }
    });
  });

  test('sees only the traces its portal shows', async () => {
    const { acme, globex } = await seed();

    const list = await get('/projects/acme-plans/traces', acme.key.raw);
    expect(list.status).toBe(200);
    const { data } = (await list.json()) as { data: { id: string }[] };
    expect(data.map((t) => t.id)).toEqual([acme.trace]);

    expect(
      (await get(`/projects/acme-plans/traces/${acme.trace}`, acme.key.raw))
        .status
    ).toBe(200);
    // Another client's trace in the same project.
    expect(
      (await get(`/projects/acme-plans/traces/${globex.trace}`, acme.key.raw))
        .status
    ).toBe(404);
    expect(
      (await get('/projects/globex-plans/traces', acme.key.raw)).status
    ).toBe(404);
  });

  test('never reaches sandbox traces', async () => {
    const { acme, project } = await seed();
    await db.insert(schema.sandboxTraces).values({
      project: project.id,
      name: 'Someone else in development',
      metadata: { client: 'globex' },
      durationMs: 1,
      dateExpires: new Date('2099-01-01T00:00:00Z')
    });
    const res = await get(
      '/projects/acme-plans/traces?sandbox=1',
      acme.key.raw
    );
    const { data } = (await res.json()) as { data: { id: string }[] };
    expect(data.map((t) => t.id)).toEqual([acme.trace]);
  });

  test("goes only as far as the team's entitlements", async () => {
    const none = await seed('none');
    expect((await get('/', none.acme.key.raw)).status).toBe(403);

    // Has portals and reports, but not records or their exports.
    const most = await seed('most');
    const key = most.acme.key.raw;
    expect((await get('/projects/acme-plans/traces', key)).status).toBe(200);
    expect((await get('/projects/acme-plans/reports', key)).status).toBe(200);
    expect((await get('/projects/acme-plans/records', key)).status).toBe(403);
    expect(
      (
        await post('/projects/acme-plans/exports', key, {
          view: {},
          range: { start: '2026-09-01', end: '2026-09-30' }
        })
      ).status
    ).toBe(403);
  });
});

describe('exports through the Portal API', () => {
  test('are asked for, watched, and the key that asked is kept', async () => {
    const { acme, globex, project } = await seed();
    const recordSet = await createRecordSet(
      raw,
      project.id,
      'Quoted plans',
      QUOTED_PLANS
    );

    const res = await post('/projects/acme-plans/exports', acme.key.raw, {
      view: {
        recordSet,
        columns: [{ field: 'comparison_id' }],
        filters: [],
        sort: []
      },
      range: { start: '2026-09-01', end: '2026-09-30' },
      name: 'September'
    });
    expect(res.status).toBe(202);
    const { data: created } = (await res.json()) as {
      data: { id: string; status: string; files: unknown[] };
    };
    expect(created).toMatchObject({ status: 'queued', files: [] });

    const [row] = await db
      .select()
      .from(schema.reports)
      .where(eq(schema.reports.id, created.id));
    expect(row).toMatchObject({
      kind: 'export',
      portal: acme.link.id,
      scheduled: false,
      triggeredBy: null,
      triggeredByApiKey: acme.key.id
    });

    const watched = await get(
      `/projects/acme-plans/exports/${created.id}`,
      acme.key.raw
    );
    expect(await watched.json()).toMatchObject({
      data: { id: created.id, status: 'queued', error: null }
    });

    // Not another portal's to watch.
    expect(
      (
        await get(
          `/projects/globex-plans/exports/${created.id}`,
          globex.key.raw
        )
      ).status
    ).toBe(404);

    const listed = async (slug: string, key: string) => {
      const res = await get(`/projects/${slug}/reports`, key);
      const { data } = (await res.json()) as {
        data: { reports: { id: string }[] };
      };
      return data.reports.map((r) => r.id);
    };
    expect(await listed('acme-plans', acme.key.raw)).toEqual([created.id]);
    expect(await listed('globex-plans', globex.key.raw)).toEqual([]);

    // History names the requesting key until it's revoked.
    const requester = async () => {
      const [report] = await listReports(project.id);
      return {
        triggeredByName: report.triggeredByName,
        triggeredByApiKeyName: report.triggeredByApiKeyName
      };
    };
    expect(await requester()).toEqual({
      triggeredByName: null,
      triggeredByApiKeyName: 'acme site'
    });
    await revokePortalApiKey(acme.portal.id, acme.key.id);
    expect(await requester()).toEqual({
      triggeredByName: null,
      triggeredByApiKeyName: null
    });
  });

  test('are watched through to complete, failed or gone', async () => {
    const { acme, project } = await seed();
    const recordSet = await createRecordSet(
      raw,
      project.id,
      'Quoted plans',
      QUOTED_PLANS
    );
    const res = await post('/projects/acme-plans/exports', acme.key.raw, {
      view: {
        recordSet,
        columns: [{ field: 'comparison_id' }],
        filters: [],
        sort: []
      },
      range: { start: '2026-09-01', end: '2026-09-30' }
    });
    const { data: created } = (await res.json()) as { data: { id: string } };
    const at = `/projects/acme-plans/exports/${created.id}`;
    const watch = async () =>
      ((await (await get(at, acme.key.raw)).json()) as { data: unknown }).data;
    const FILE = '00000000-0000-4000-8000-0000000000f1';
    const download = async () => {
      const res = await get(`${at}/files/${FILE}/download`, acme.key.raw);
      return {
        status: res.status,
        message: ((await res.json()) as { error?: { message: string } }).error
          ?.message
      };
    };
    const set = (values: Partial<typeof schema.reports.$inferInsert>) =>
      db
        .update(schema.reports)
        .set(values)
        .where(eq(schema.reports.id, created.id));

    await set({ attempts: 1 });
    expect(await watch()).toMatchObject({ status: 'generating', files: [] });
    expect(await download()).toEqual({
      status: 400,
      message: "This export isn't ready yet"
    });

    await set({ status: 'failed', errorMessage: 'No such field "nope"' });
    expect(await download()).toEqual({
      status: 400,
      message: 'This export failed, so it has no files'
    });
    expect(await watch()).toMatchObject({
      status: 'failed',
      error: 'No such field "nope"',
      files: []
    });

    // Files listed, never their storage location.
    await set({ status: 'complete', errorMessage: null });
    await db.insert(schema.reportFiles).values({
      report: created.id,
      kind: 'csv',
      sha256: 'abc',
      bytes: 10,
      rows: 2,
      path: 'secret/path.csv'
    });
    const complete = await watch();
    expect(complete).toMatchObject({
      status: 'complete',
      error: null,
      files: [{ kind: 'csv', sha256: 'abc', bytes: 10, rows: 2 }]
    });
    expect(JSON.stringify(complete)).not.toContain('secret/path.csv');

    // Past 90 days: still listed, files gone.
    await set({ dateExpires: new Date('2026-01-01T00:00:00Z') });
    expect(await watch()).toMatchObject({ status: 'complete', expired: true });
    expect(await download()).toEqual({
      status: 400,
      message: 'This export has expired'
    });

    await set({ dateDeleted: new Date() });
    expect((await get(at, acme.key.raw)).status).toBe(404);
  });

  test("are refused a view this portal can't use", async () => {
    const { acme } = await seed();
    const res = await post('/projects/acme-plans/exports', acme.key.raw, {
      view: {
        recordSet: '00000000-0000-4000-8000-000000000000',
        columns: [],
        filters: [],
        sort: []
      },
      range: { start: '2026-09-01', end: '2026-09-30' }
    });
    expect(res.status).toBe(400);
  });
});
