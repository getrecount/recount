// Lookup routes through Express, as the team and as a portal member. Auth
// is stubbed; services are mocked.

import type { AddressInfo } from 'node:net';
import {
  afterAll,
  beforeAll,
  beforeEach,
  describe,
  expect,
  test,
  vi
} from 'vitest';
import type { NextFunction, Request, Response } from 'express';

const LOOKUP_ID = 'a1b2c3d4-e5f6-4890-abcd-ef1234567890';
const TRACE_ID = 'b1b2c3d4-e5f6-4890-abcd-ef1234567890';

const lookup = {
  id: LOOKUP_ID,
  kind: 'fetch',
  label: 'View order',
  metadataKey: 'Order ID',
  url: 'https://api.example.com/orders',
  portalVisible: false,
  audience: `rlk_${LOOKUP_ID}`,
  environmentUrls: []
};
const traceRow = {
  id: TRACE_ID,
  name: 'Order review',
  environment: null,
  metadata: { 'Order ID': 'ord_123' },
  dateCreated: new Date('2026-12-03T14:32:08Z')
};

const service = vi.hoisted(() => ({
  listLookups: vi.fn(),
  createLookup: vi.fn(),
  updateLookup: vi.fn(),
  deleteLookup: vi.fn(),
  testLookup: vi.fn(),
  lookupsForTrace: vi.fn(),
  requestLookup: vi.fn()
}));
vi.mock('@/services/lookups', () => service);
const getTraceForLookup = vi.hoisted(() => vi.fn());
vi.mock('@/services/traces', () => ({ getTraceForLookup }));
// The traces router's other dependencies, never reached here.
vi.mock('@/services/database', () => ({ default: {} }));

function signIn(req: Request) {
  req.recountUser = {
    id: req.header('x-user') ?? 'user-1',
    email: 'avery@example.com'
  } as Request['recountUser'];
  req.recountTeam = { id: 'team-1' } as Request['recountTeam'];
  req.recountTeamRole = req.header('x-role') as Request['recountTeamRole'];
  req.recountProject = { id: 'project-1' } as Request['recountProject'];
}
vi.mock('@/middleware/authUser', () => ({
  default: (req: Request, _res: Response, next: NextFunction) => {
    signIn(req);
    next();
  }
}));
vi.mock('@/middleware/loadProject', () => ({
  default: (_req: Request, _res: Response, next: NextFunction) => next()
}));
vi.mock('@/middleware/loadProjectAccess', () => ({
  default: (req: Request, _res: Response, next: NextFunction) => {
    signIn(req);
    if (req.header('x-portal')) {
      req.recountProjectMember = {
        metadataFilter: { Client: 'Acme' },
        sharedWorkflows: [],
        portal: 'portal-1'
      } as unknown as Request['recountProjectMember'];
    }
    next();
  }
}));

const express = (await import('express')).default;
const { default: errorResponse } = await import('@/middleware/errorResponse');
const { default: lookupsRouter } = await import('./lookups');
const { default: tracesRouter } = await import('./traces');
const { jwksController } = await import('@/controllers/lookups');

let base: string;
let close: () => void;

beforeAll(async () => {
  const app = express();
  app.use(express.json());
  app.use('/teams/:teamSlug/projects/:projectSlug/lookups', lookupsRouter);
  app.use('/teams/:teamSlug/projects/:projectSlug/traces', tracesRouter);
  app.get('/.well-known/jwks.json', jwksController);
  app.use(errorResponse);
  const server = app.listen(0);
  await new Promise((resolve) => server.once('listening', resolve));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/teams/northwind/projects/shop`;
  close = () => server.close();
});

afterAll(() => close());

beforeEach(() => {
  vi.clearAllMocks();
  service.listLookups.mockResolvedValue([lookup]);
  service.createLookup.mockResolvedValue(lookup);
  service.updateLookup.mockResolvedValue(lookup);
  service.deleteLookup.mockResolvedValue(true);
  service.testLookup.mockResolvedValue({ trace: null, request: null });
  service.lookupsForTrace.mockResolvedValue([]);
  service.requestLookup.mockResolvedValue({
    url: 'https://api.example.com/orders/ord_1',
    token: 'signed'
  });
  getTraceForLookup.mockResolvedValue(traceRow);
});

function call(
  path: string,
  {
    method = 'GET',
    role = 'admin',
    body,
    portal = false,
    user
  }: {
    method?: string;
    role?: string;
    body?: unknown;
    portal?: boolean;
    user?: string;
  } = {}
) {
  return fetch(`${base}${path}`, {
    method,
    headers: {
      'content-type': 'application/json',
      'x-role': role,
      ...(portal && { 'x-portal': '1' }),
      ...(user && { 'x-user': user })
    },
    body:
      body === undefined || method === 'GET' ? undefined : JSON.stringify(body)
  });
}

describe('managing lookups', () => {
  test.each(['developer', 'member'])('is refused to a %s', async (role) => {
    for (const [method, path] of [
      ['GET', '/lookups'],
      ['POST', '/lookups'],
      ['DELETE', `/lookups/${LOOKUP_ID}`]
    ]) {
      const res = await call(path, {
        method,
        role,
        body: method === 'POST' ? {} : undefined
      });
      expect(res.status).toBe(403);
    }
    expect(service.listLookups).not.toHaveBeenCalled();
    expect(service.deleteLookup).not.toHaveBeenCalled();
  });

  test.each(['owner', 'admin'])('is open to an %s', async (role) => {
    const res = await call('/lookups', { role });
    expect(res.status).toBe(200);
    expect((await res.json()).data).toEqual([lookup]);
    expect(service.listLookups).toHaveBeenCalledWith('project-1');
  });

  test('creates, sending no other keys, shared with no portals and with no environment URLs unless asked', async () => {
    const res = await call('/lookups', {
      method: 'POST',
      body: {
        kind: 'fetch',
        label: '  View order ',
        metadataKey: 'Order ID',
        url: 'https://api.example.com/orders'
      }
    });
    expect(res.status).toBe(201);
    expect(service.createLookup).toHaveBeenCalledWith(
      'project-1',
      {
        kind: 'fetch',
        label: 'View order',
        metadataKey: 'Order ID',
        otherKeys: [],
        url: 'https://api.example.com/orders',
        portalVisible: false,
        environmentUrls: []
      },
      'user-1'
    );
  });

  test.each([
    ['no label', { label: '' }],
    ['a long label', { label: 'x'.repeat(41) }],
    ['an unknown kind', { kind: 'webhook' }],
    ['a long key', { metadataKey: 'k'.repeat(65) }],
    [
      'an environment URL with no environment',
      {
        environmentUrls: [
          { environment: '', url: 'https://crm.example.com/{value}' }
        ]
      }
    ],
    [
      'an environment URL with no URL',
      { environmentUrls: [{ environment: 'staging', url: ' ' }] }
    ]
  ])('refuses one with %s', async (_name, change) => {
    const res = await call('/lookups', {
      method: 'POST',
      body: {
        kind: 'link',
        label: 'Open',
        metadataKey: 'Client',
        url: 'https://crm.example.com/{value}',
        ...change
      }
    });
    expect(res.status).toBe(400);
    expect(service.createLookup).not.toHaveBeenCalled();
  });

  test('updates only what it is sent', async () => {
    const res = await call(`/lookups/${LOOKUP_ID}`, {
      method: 'PATCH',
      body: { portalVisible: true }
    });
    expect(res.status).toBe(200);
    expect(service.updateLookup).toHaveBeenCalledWith('project-1', LOOKUP_ID, {
      portalVisible: true
    });
  });

  test('refuses an update with nothing in it', async () => {
    const res = await call(`/lookups/${LOOKUP_ID}`, {
      method: 'PATCH',
      body: {}
    });
    expect(res.status).toBe(400);
  });

  test('answers 404 for a lookup that is not there', async () => {
    service.updateLookup.mockResolvedValue(null);
    service.deleteLookup.mockResolvedValue(false);
    service.testLookup.mockResolvedValue(null);
    for (const [method, path] of [
      ['PATCH', `/lookups/${LOOKUP_ID}`],
      ['DELETE', `/lookups/${LOOKUP_ID}`],
      ['POST', `/lookups/${LOOKUP_ID}/test`]
    ]) {
      const res = await call(path, { method, body: { label: 'x' } });
      expect(res.status).toBe(404);
    }
  });

  test('deletes', async () => {
    const res = await call(`/lookups/${LOOKUP_ID}`, { method: 'DELETE' });
    expect(res.status).toBe(204);
    expect(service.deleteLookup).toHaveBeenCalledWith('project-1', LOOKUP_ID);
  });

  test('tests against the trace it is given, as the signed-in person', async () => {
    const res = await call(`/lookups/${LOOKUP_ID}/test`, {
      method: 'POST',
      body: { traceId: TRACE_ID }
    });
    expect(res.headers.get('cache-control')).toBe('no-store');
    expect(service.testLookup).toHaveBeenCalledWith({
      projectId: 'project-1',
      lookupId: LOOKUP_ID,
      traceId: TRACE_ID,
      viewer: { id: 'user-1', email: 'avery@example.com' }
    });
  });

  test('refuses a test of both a trace and an environment', async () => {
    const res = await call(`/lookups/${LOOKUP_ID}/test`, {
      method: 'POST',
      body: { traceId: TRACE_ID, environment: 'staging' }
    });
    expect(res.status).toBe(400);
    expect(service.testLookup).not.toHaveBeenCalled();
  });

  test("tests an environment's URL", async () => {
    await call(`/lookups/${LOOKUP_ID}/test`, {
      method: 'POST',
      body: { environment: 'staging' }
    });
    expect(service.testLookup).toHaveBeenCalledWith(
      expect.objectContaining({ environment: 'staging' })
    );
  });
});

describe("a trace's lookups", () => {
  test('lists those the team can use', async () => {
    const res = await call(`/traces/${TRACE_ID}/lookups`, { role: 'member' });
    expect(res.status).toBe(200);
    expect(getTraceForLookup).toHaveBeenCalledWith(
      'project-1',
      TRACE_ID,
      false,
      undefined
    );
    expect(service.lookupsForTrace).toHaveBeenCalledWith(
      'project-1',
      traceRow,
      { portal: false }
    );
  });

  test("keeps a portal member to their portal's traces and lookups", async () => {
    await call(`/traces/${TRACE_ID}/lookups?sandbox=1`, { portal: true });
    expect(getTraceForLookup).toHaveBeenCalledWith(
      'project-1',
      TRACE_ID,
      // A portal never reads sandbox traces.
      false,
      {
        metadataFilter: { Client: 'Acme' },
        sharedWorkflows: [],
        portal: 'portal-1'
      }
    );
    expect(service.lookupsForTrace).toHaveBeenCalledWith(
      'project-1',
      traceRow,
      { portal: true }
    );
  });

  test('reads sandbox traces for the team when asked', async () => {
    await call(`/traces/${TRACE_ID}/lookups?sandbox=1`);
    expect(getTraceForLookup).toHaveBeenCalledWith(
      'project-1',
      TRACE_ID,
      true,
      undefined
    );
  });

  test('answers 404 for a trace the viewer cannot see', async () => {
    getTraceForLookup.mockResolvedValue(null);
    expect((await call(`/traces/${TRACE_ID}/lookups`)).status).toBe(404);
    expect(
      (await call(`/traces/${TRACE_ID}/lookups/${LOOKUP_ID}`)).status
    ).toBe(404);
    expect(service.requestLookup).not.toHaveBeenCalled();
  });

  test("signs the request for the signed-in person's browser to send", async () => {
    const res = await call(`/traces/${TRACE_ID}/lookups/${LOOKUP_ID}`, {
      portal: true
    });
    expect(res.status).toBe(200);
    expect(res.headers.get('cache-control')).toBe('no-store');
    expect((await res.json()).data).toEqual({
      url: 'https://api.example.com/orders/ord_1',
      token: 'signed'
    });
    expect(service.requestLookup).toHaveBeenCalledWith({
      projectId: 'project-1',
      lookupId: LOOKUP_ID,
      trace: traceRow,
      viewer: { id: 'user-1', email: 'avery@example.com' },
      portal: true
    });
  });

  test('answers 404 for a lookup the viewer has none of', async () => {
    service.requestLookup.mockResolvedValue(null);
    const res = await call(`/traces/${TRACE_ID}/lookups/${LOOKUP_ID}`);
    expect(res.status).toBe(404);
  });
});

describe('sending lookups', () => {
  test('is limited per person, from trace views and tests alike', async () => {
    const record = `/traces/${TRACE_ID}/lookups/${LOOKUP_ID}`;
    const test = `/lookups/${LOOKUP_ID}/test`;
    for (let i = 0; i < 15; i++) {
      expect((await call(record, { user: 'busy' })).status).toBe(200);
      expect(
        (await call(test, { method: 'POST', body: {}, user: 'busy' })).status
      ).toBe(200);
    }

    const refused = await call(record, { user: 'busy' });
    expect(refused.status).toBe(429);
    expect(refused.headers.get('retry-after')).toMatch(/^\d+$/);
    expect(
      (await call(test, { method: 'POST', body: {}, user: 'busy' })).status
    ).toBe(429);
    expect(service.requestLookup).toHaveBeenCalledTimes(15);
    expect(service.testLookup).toHaveBeenCalledTimes(15);

    // Listing lookups isn't limited, and limits are per person.
    expect(
      (await call(`/traces/${TRACE_ID}/lookups`, { user: 'busy' })).status
    ).toBe(200);
    expect((await call(record, { user: 'someone-else' })).status).toBe(200);
  });
});

describe('the published keys', () => {
  test('are open to anyone, cached for an hour, with no private part', async () => {
    const res = await fetch(`${new URL(base).origin}/.well-known/jwks.json`);
    expect(res.status).toBe(200);
    expect(res.headers.get('cache-control')).toBe('public, max-age=3600');
    const { keys } = await res.json();
    expect(keys).toEqual([
      expect.objectContaining({ kty: 'RSA', alg: 'RS256', use: 'sig' })
    ]);
    expect(keys[0]).not.toHaveProperty('d');
  });
});
