// Which router each project path reaches, and with which slugs.

import type { AddressInfo } from 'node:net';
import { describe, test, expect, vi, beforeAll, afterAll } from 'vitest';

async function stubRouter(name: string) {
  const { Router } = await import('express');
  const router = Router({ mergeParams: true });
  router.use((req, res) => {
    res.json({ name, params: req.params, path: req.path });
  });
  return { default: router };
}

vi.mock('@/routes/keys', () => stubRouter('keys'));
vi.mock('@/routes/traces', () => stubRouter('traces'));
vi.mock('@/routes/ingestFailures', () => stubRouter('ingest-failures'));
vi.mock('@/routes/reports', () => stubRouter('reports'));
vi.mock('@/routes/sharedViews', () => stubRouter('shared-views'));
vi.mock('@/routes/environmentPurges', () => stubRouter('environment-purges'));
vi.mock('@/routes/lookups', () => stubRouter('lookups'));
vi.mock('@/routes/issues', () => stubRouter('issues'));
vi.mock('@/routes/alertRules', () => stubRouter('alert-rules'));
vi.mock('@/routes/records', async () => ({
  recordSetsRouter: (await stubRouter('record-sets')).default,
  recordsRouter: (await stubRouter('records')).default
}));

const express = (await import('express')).default;
const { default: projectRouter } = await import('./project');

let base: string;
let close: () => void;

beforeAll(async () => {
  const app = express();
  app.use('/teams/:teamSlug/projects/:projectSlug', projectRouter);
  const server = app.listen(0);
  await new Promise((resolve) => server.once('listening', resolve));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  close = () => server.close();
});

afterAll(() => close());

async function reached(path: string) {
  return (await fetch(`${base}${path}`)).json() as Promise<{
    name: string;
    params: Record<string, string>;
    path: string;
  }>;
}

describe('project routes', () => {
  test.each([
    'keys',
    'traces',
    'ingest-failures',
    'reports',
    'record-sets',
    'records',
    'environment-purges',
    'issues',
    'alert-rules',
    'lookups'
  ])('reach the project %s router', async (name) => {
    expect(await reached(`/teams/acme/projects/alpha/${name}/x`)).toMatchObject(
      {
        name,
        params: { teamSlug: 'acme', projectSlug: 'alpha' }
      }
    );
  });

  test("reach a portal's shared views", async () => {
    expect(
      await reached('/teams/acme/projects/alpha/portals/p-1/views/v-1')
    ).toMatchObject({
      name: 'shared-views',
      params: { teamSlug: 'acme', projectSlug: 'alpha', portalId: 'p-1' },
      path: '/v-1'
    });
  });

  // The project itself falls through to the projects router.
  test.each(['GET', 'PATCH', 'DELETE'])(
    'leave %s of the project itself to the next router',
    async (method) => {
      const res = await fetch(`${base}/teams/acme/projects/alpha`, { method });
      expect(res.status).toBe(404);
    }
  );

  test.each([
    '/teams/acme/projects/alpha/portal/client/traces',
    '/teams/acme/projects/alpha/client/traces'
  ])('reach no portal at %s', async (path) => {
    expect((await fetch(`${base}${path}`)).status).toBe(404);
  });
});
