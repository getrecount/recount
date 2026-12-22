import { describe, test, expect, vi, beforeEach } from 'vitest';
import type { NextFunction, Request, Response } from 'express';

import ApiError from '@/ApiError';

const mockCreateApiKey = vi.hoisted(() =>
  vi.fn(async () => ({ id: 'key-1', name: 'My Key' }))
);
const mockGetProjectApiKeys = vi.hoisted(() => vi.fn(async () => []));
const mockRevokeApiKey = vi.hoisted(() =>
  vi.fn(async () => ({ id: 'key-1', name: 'My Key' }))
);

vi.mock('@/services/database', () => ({
  default: {},
  isUniqueViolation: vi.fn(() => false)
}));

vi.mock('@/services/keys', () => ({
  createApiKey: mockCreateApiKey,
  getProjectApiKeys: mockGetProjectApiKeys,
  revokeApiKey: mockRevokeApiKey
}));

const { createController, listController, revokeController } =
  await import('./keys');

const project = { id: 'project-1', name: 'My Project' };
const key = { id: 'key-1', name: 'My Key' };
const KEY_ID = 'a1b2c3d4-e5f6-7890-abcd-ef1234567890';

function makeReqRes(overrides: Partial<Request> = {}) {
  const res = {
    json: vi.fn(),
    status: vi.fn(function (this: unknown) {
      return this;
    })
  } as unknown as Partial<Response>;
  const next: ReturnType<typeof vi.fn> = vi.fn();
  const req: Partial<Request> = {
    recountProject: project as Request['recountProject'],
    recountTeamRole: 'owner',
    params: {},
    body: {},
    ...overrides
  };
  return { req, res, next };
}

describe('createController', () => {
  beforeEach(() => {
    mockCreateApiKey.mockClear();
    mockCreateApiKey.mockResolvedValue(key as never);
  });

  test('creates key and returns 201', async () => {
    const { req, res, next } = makeReqRes({
      body: { name: 'My Key', sandbox: false }
    });
    await createController(
      req as Request,
      res as Response,
      next as NextFunction
    );
    expect(mockCreateApiKey).toHaveBeenCalledWith('project-1', 'My Key', false);
    expect(res.status).toHaveBeenCalledWith(201);
    expect(next).not.toHaveBeenCalled();
  });

  test('creates sandbox key', async () => {
    const { req, res, next } = makeReqRes({
      body: { name: 'My Key', sandbox: true }
    });
    await createController(
      req as Request,
      res as Response,
      next as NextFunction
    );
    expect(mockCreateApiKey).toHaveBeenCalledWith('project-1', 'My Key', true);
  });

  test('rejects name shorter than 3 characters', async () => {
    const { req, res, next } = makeReqRes({
      body: { name: 'ab', sandbox: false }
    });
    await createController(
      req as Request,
      res as Response,
      next as NextFunction
    );
    expect(next).toHaveBeenCalled();
    expect(mockCreateApiKey).not.toHaveBeenCalled();
  });

  test('rejects name longer than 100 characters', async () => {
    const { req, res, next } = makeReqRes({
      body: { name: 'a'.repeat(101), sandbox: false }
    });
    await createController(
      req as Request,
      res as Response,
      next as NextFunction
    );
    expect(next).toHaveBeenCalled();
    expect(mockCreateApiKey).not.toHaveBeenCalled();
  });

  test('rejects missing sandbox field', async () => {
    const { req, res, next } = makeReqRes({ body: { name: 'My Key' } });
    await createController(
      req as Request,
      res as Response,
      next as NextFunction
    );
    expect(next).toHaveBeenCalled();
    expect(mockCreateApiKey).not.toHaveBeenCalled();
  });

  test('calls next on service error', async () => {
    mockCreateApiKey.mockRejectedValue(new Error('db error'));
    const { req, res, next } = makeReqRes({
      body: { name: 'My Key', sandbox: false }
    });
    await createController(
      req as Request,
      res as Response,
      next as NextFunction
    );
    expect(next).toHaveBeenCalledWith(expect.any(Error));
  });

  test('forbids member from creating key', async () => {
    const { req, res, next } = makeReqRes({
      body: { name: 'My Key', sandbox: false },
      recountTeamRole: 'member'
    });
    await createController(
      req as Request,
      res as Response,
      next as NextFunction
    );
    expect(next).toHaveBeenCalledWith(expect.any(ApiError));
    const err = (next as ReturnType<typeof vi.fn>).mock.calls[0][0] as ApiError;
    expect(err.name).toBe('Forbidden');
    expect(mockCreateApiKey).not.toHaveBeenCalled();
  });
});

describe('listController', () => {
  beforeEach(() => {
    mockGetProjectApiKeys.mockClear();
    mockGetProjectApiKeys.mockResolvedValue([]);
  });

  test('returns keys for project', async () => {
    mockGetProjectApiKeys.mockResolvedValue([key] as never);
    const { req, res, next } = makeReqRes();
    await listController(req as Request, res as Response, next as NextFunction);
    expect(mockGetProjectApiKeys).toHaveBeenCalledWith('project-1');
    expect(res.json).toHaveBeenCalledWith({ data: [key] });
    expect(next).not.toHaveBeenCalled();
  });

  test('calls next on service error', async () => {
    mockGetProjectApiKeys.mockRejectedValue(new Error('db error'));
    const { req, res, next } = makeReqRes();
    await listController(req as Request, res as Response, next as NextFunction);
    expect(next).toHaveBeenCalledWith(expect.any(Error));
  });

  test('forbids member from listing keys', async () => {
    const { req, res, next } = makeReqRes({ recountTeamRole: 'member' });
    await listController(req as Request, res as Response, next as NextFunction);
    expect(next).toHaveBeenCalledWith(expect.any(ApiError));
    const err = (next as ReturnType<typeof vi.fn>).mock.calls[0][0] as ApiError;
    expect(err.name).toBe('Forbidden');
    expect(mockGetProjectApiKeys).not.toHaveBeenCalled();
  });
});

describe('revokeController', () => {
  beforeEach(() => {
    mockRevokeApiKey.mockClear();
    mockRevokeApiKey.mockResolvedValue(key as never);
  });

  test('revokes key and returns it', async () => {
    const { req, res, next } = makeReqRes({ params: { keyId: KEY_ID } });
    await revokeController(
      req as Request,
      res as Response,
      next as NextFunction
    );
    expect(mockRevokeApiKey).toHaveBeenCalledWith(KEY_ID, 'project-1');
    expect(res.json).toHaveBeenCalledWith({ data: key });
    expect(next).not.toHaveBeenCalled();
  });

  test('calls next with NotFound ApiError when key missing', async () => {
    mockRevokeApiKey.mockResolvedValue(null as never);
    const { req, res, next } = makeReqRes({ params: { keyId: KEY_ID } });
    await revokeController(
      req as Request,
      res as Response,
      next as NextFunction
    );
    expect(next).toHaveBeenCalledWith(expect.any(ApiError));
    const err = (next as ReturnType<typeof vi.fn>).mock.calls[0][0] as ApiError;
    expect(err.name).toBe('NotFound');
  });

  test('rejects non-uuid keyId', async () => {
    const { req, res, next } = makeReqRes({ params: { keyId: 'not-a-uuid' } });
    await revokeController(
      req as Request,
      res as Response,
      next as NextFunction
    );
    expect(next).toHaveBeenCalled();
    expect(mockRevokeApiKey).not.toHaveBeenCalled();
  });

  test('calls next on service error', async () => {
    mockRevokeApiKey.mockRejectedValue(new Error('db error'));
    const { req, res, next } = makeReqRes({ params: { keyId: KEY_ID } });
    await revokeController(
      req as Request,
      res as Response,
      next as NextFunction
    );
    expect(next).toHaveBeenCalledWith(expect.any(Error));
  });

  test('forbids member from revoking key', async () => {
    const { req, res, next } = makeReqRes({
      params: { keyId: KEY_ID },
      recountTeamRole: 'member'
    });
    await revokeController(
      req as Request,
      res as Response,
      next as NextFunction
    );
    expect(next).toHaveBeenCalledWith(expect.any(ApiError));
    const err = (next as ReturnType<typeof vi.fn>).mock.calls[0][0] as ApiError;
    expect(err.name).toBe('Forbidden');
    expect(mockRevokeApiKey).not.toHaveBeenCalled();
  });
});
