// Auth is stubbed to the role the request names; the service is mocked.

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

const service = vi.hoisted(() => ({
  overview: vi.fn(async () => ({ environments: ['staging'], purges: [] })),
  preview: vi.fn(async () => ({ traces: 12, capped: false })),
  requestPurge: vi.fn(async () => ({
    id: 'purge-1',
    email: 'avery@example.com',
    dateCodeExpires: new Date('2026-11-01T00:10:00Z')
  })),
  confirmPurge: vi.fn(async () => ({ id: 'purge-1' }))
}));
const kickEnvironmentPurges = vi.hoisted(() => vi.fn());
vi.mock('@/services/environmentPurges', () => ({
  environmentPurgesService: service,
  kickEnvironmentPurges
}));

vi.mock('@/middleware/authUser', () => ({
  default: (req: Request, _res: Response, next: NextFunction) => {
    req.recountUser = {
      id: 'user-1',
      email: 'avery@example.com'
    } as Request['recountUser'];
    next();
  }
}));
vi.mock('@/middleware/loadProject', () => ({
  default: (req: Request, _res: Response, next: NextFunction) => {
    req.recountTeam = {
      id: 'team-1',
      name: 'Northwind'
    } as Request['recountTeam'];
    req.recountTeamRole = req.header('x-role') as Request['recountTeamRole'];
    req.recountProject = {
      id: 'project-1',
      name: 'Invoices'
    } as Request['recountProject'];
    next();
  }
}));

const { default: ApiError } = await import('@/ApiError');
const express = (await import('express')).default;
const { default: errorResponse } = await import('@/middleware/errorResponse');
const { default: router } = await import('./environmentPurges');

const PURGE_ID = 'a1b2c3d4-e5f6-4890-abcd-ef1234567890';
let base: string;
let close: () => void;

beforeAll(async () => {
  const app = express();
  app.use(express.json());
  app.use('/teams/:teamSlug/projects/:projectSlug/environment-purges', router);
  app.use(errorResponse);
  const server = app.listen(0);
  await new Promise((resolve) => server.once('listening', resolve));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/teams/northwind/projects/invoices/environment-purges`;
  close = () => server.close();
});

afterAll(() => close());

beforeEach(() => {
  vi.clearAllMocks();
});

function call(
  path: string,
  role: string,
  init: { method?: string; body?: unknown } = {}
) {
  return fetch(`${base}${path}`, {
    method: init.method ?? 'GET',
    headers: { 'content-type': 'application/json', 'x-role': role },
    body: init.body === undefined ? undefined : JSON.stringify(init.body)
  });
}

describe('environment purge routes', () => {
  test.each(['developer', 'member'])('are closed to a %s', async (role) => {
    for (const [path, method, body] of [
      ['', 'GET'],
      ['/preview?environment=staging', 'GET'],
      ['', 'POST', { environment: 'staging' }],
      [`/${PURGE_ID}/confirm`, 'POST', { code: '123456' }]
    ] as const) {
      const res = await call(path, role, { method, body });
      expect(res.status).toBe(403);
      expect((await res.json()).error.message).toBe(
        'Only owners and admins can purge environments'
      );
    }
    expect(service.requestPurge).not.toHaveBeenCalled();
    expect(service.confirmPurge).not.toHaveBeenCalled();
  });

  test.each(['owner', 'admin'])('are open to an %s', async (role) => {
    const res = await call('', role);
    expect(res.status).toBe(200);
    expect((await res.json()).data).toEqual({
      environments: ['staging'],
      purges: []
    });
    expect(service.overview).toHaveBeenCalledWith('project-1');
  });

  test('previews an environment named in the query', async () => {
    const res = await call('/preview?environment=staging', 'admin');
    expect((await res.json()).data).toEqual({ traces: 12, capped: false });
    expect(service.preview).toHaveBeenCalledWith('project-1', 'staging');

    expect((await call('/preview', 'admin')).status).toBe(400);
  });

  test('asks for a code for the project, in the name of whoever asked', async () => {
    const res = await call('', 'admin', {
      method: 'POST',
      body: { environment: 'staging' }
    });
    expect(res.status).toBe(201);
    expect(service.requestPurge).toHaveBeenCalledWith({
      project: { id: 'project-1', name: 'Invoices', teamName: 'Northwind' },
      environment: 'staging',
      requester: { id: 'user-1', email: 'avery@example.com' }
    });
  });

  test('takes an environment named exactly as ingest took it', async () => {
    for (const environment of [' staging ', 'e'.repeat(256)]) {
      const res = await call('', 'admin', {
        method: 'POST',
        body: { environment }
      });
      expect(res.status).toBe(201);
      expect(service.requestPurge).toHaveBeenLastCalledWith(
        expect.objectContaining({ environment })
      );
    }
    for (const environment of ['', 'e'.repeat(257)]) {
      const res = await call('', 'admin', {
        method: 'POST',
        body: { environment }
      });
      expect(res.status).toBe(400);
    }
  });

  test('confirms with the code, and starts the purge at once', async () => {
    const res = await call(`/${PURGE_ID}/confirm`, 'owner', {
      method: 'POST',
      body: { code: '123456' }
    });
    expect(res.status).toBe(200);
    expect(service.confirmPurge).toHaveBeenCalledWith({
      projectId: 'project-1',
      purgeId: PURGE_ID,
      requesterId: 'user-1',
      code: '123456'
    });
    expect(kickEnvironmentPurges).toHaveBeenCalledTimes(1);
  });

  test("doesn't start anything when the code is refused", async () => {
    service.confirmPurge.mockRejectedValueOnce(
      new ApiError(
        'BadRequest',
        "That code isn't right. Check it and try again."
      )
    );
    const res = await call(`/${PURGE_ID}/confirm`, 'admin', {
      method: 'POST',
      body: { code: '123456' }
    });
    expect(res.status).toBe(400);
    expect(kickEnvironmentPurges).not.toHaveBeenCalled();
  });

  test.each([{ code: '12345' }, { code: 'abcdef' }, {}])(
    'takes only a six-digit code (%o)',
    async (body) => {
      const res = await call(`/${PURGE_ID}/confirm`, 'admin', {
        method: 'POST',
        body
      });
      expect(res.status).toBe(400);
      expect(service.confirmPurge).not.toHaveBeenCalled();
    }
  );
});
