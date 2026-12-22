import { describe, test, expect, vi, beforeEach } from 'vitest';
import type { NextFunction, Request, Response } from 'express';

import type ApiError from '@/ApiError';

const mockList = vi.hoisted(() => vi.fn(async () => [] as unknown[]));
const mockCreate = vi.hoisted(() =>
  vi.fn(async () => ({ id: 'key-1', raw: 'portal_a.b' }) as unknown)
);
const mockRevoke = vi.hoisted(() => vi.fn(async () => true));
vi.mock('@/services/portalApiKeys', () => ({
  listPortalApiKeys: mockList,
  createPortalApiKey: mockCreate,
  revokePortalApiKey: mockRevoke
}));
const mockTeamPortal = vi.hoisted(() =>
  vi.fn(async () => ({ id: 'portal-1' }) as unknown)
);
vi.mock('@/controllers/projectMembers', () => ({
  teamPortalFromParams: mockTeamPortal
}));

const {
  createPortalApiKeyController,
  listPortalApiKeysController,
  revokePortalApiKeyController
} = await import('./portalApiKeys');

const KEY_ID = '00000000-0000-4000-8000-000000000009';

function call(
  controller: (req: Request, res: Response, next: NextFunction) => unknown,
  overrides: Partial<Request> = {}
) {
  const res = {
    json: vi.fn(),
    sendStatus: vi.fn(),
    status: vi.fn(function (this: unknown) {
      return this;
    })
  } as unknown as Response;
  const next = vi.fn();
  const req = {
    recountUser: { id: 'user-1' },
    recountTeamRole: 'admin',
    params: { portalId: 'portal-1' },
    body: {},
    ...overrides
  } as unknown as Request;
  return Promise.resolve(controller(req, res, next)).then(() => ({
    res,
    next,
    err: next.mock.calls[0]?.[0] as ApiError | undefined
  }));
}

beforeEach(() => {
  vi.clearAllMocks();
});

describe("managing a portal's API keys", () => {
  test.each([
    ['list', listPortalApiKeysController],
    ['create', createPortalApiKeyController],
    ['revoke', revokePortalApiKeyController]
  ])('is for owners and admins only (%s)', async (_, controller) => {
    const { err } = await call(controller, {
      recountTeamRole: 'developer',
      body: { name: 'Site' },
      params: { portalId: 'portal-1', keyId: KEY_ID }
    });
    expect(err?.name).toBe('Forbidden');
    expect(mockList).not.toHaveBeenCalled();
    expect(mockCreate).not.toHaveBeenCalled();
    expect(mockRevoke).not.toHaveBeenCalled();
  });

  test('makes a key for the portal, by whoever asked', async () => {
    const { res, err } = await call(createPortalApiKeyController, {
      body: { name: '  Client site  ' }
    });
    expect(err).toBeUndefined();
    expect(mockCreate).toHaveBeenCalledWith({
      portalId: 'portal-1',
      name: 'Client site',
      createdBy: 'user-1'
    });
    expect(res.status).toHaveBeenCalledWith(201);
  });

  test('needs a name for a key', async () => {
    const { err } = await call(createPortalApiKeyController, {
      body: { name: '   ' }
    });
    expect(err).toBeDefined();
    expect(mockCreate).not.toHaveBeenCalled();
  });

  test("says so when there's no such key to revoke", async () => {
    mockRevoke.mockResolvedValueOnce(false);
    const { err } = await call(revokePortalApiKeyController, {
      params: { portalId: 'portal-1', keyId: KEY_ID }
    });
    expect(err?.name).toBe('NotFound');
  });

  test('revokes a key', async () => {
    const { res, err } = await call(revokePortalApiKeyController, {
      params: { portalId: 'portal-1', keyId: KEY_ID }
    });
    expect(err).toBeUndefined();
    expect(mockRevoke).toHaveBeenCalledWith('portal-1', KEY_ID);
    expect(res.sendStatus).toHaveBeenCalledWith(204);
  });
});
