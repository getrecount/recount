import { describe, test, expect, vi, beforeEach } from 'vitest';
import type { NextFunction, Request, Response } from 'express';

import ApiError from '@/ApiError';
import type { getSessionUser } from '@/services/session';

const user = { id: 'user-1', email: 'test@test.com' };
const mockGetSessionUser = vi.fn(
  async (_req: Request) => null as typeof user | null
);

const { createAuthUserMiddleware } = await import('./authUser');

const authUser = createAuthUserMiddleware(
  mockGetSessionUser as unknown as typeof getSessionUser
);

const res: Partial<Response> = {};

describe('authUser', () => {
  beforeEach(() => {
    mockGetSessionUser.mockReset();
  });

  test('calls next with Unauthorized when nobody is signed in', async () => {
    mockGetSessionUser.mockResolvedValue(null);
    const req: Partial<Request> = {};
    const next: ReturnType<typeof vi.fn> = vi.fn();
    await authUser(
      req as Request,
      res as Response,
      next as unknown as NextFunction
    );
    const err = next.mock.calls[0][0] as ApiError;
    expect(err).toBeInstanceOf(ApiError);
    expect(err.name).toBe('Unauthorized');
    expect(req.recountUser).toBeUndefined();
  });

  test('sets req.recountUser and calls next on success', async () => {
    mockGetSessionUser.mockResolvedValue(user);
    const req: Partial<Request> = {};
    const next: ReturnType<typeof vi.fn> = vi.fn();
    await authUser(
      req as Request,
      res as Response,
      next as unknown as NextFunction
    );
    expect(mockGetSessionUser).toHaveBeenCalledWith(req);
    expect(req.recountUser).toMatchObject(user);
    expect(next).toHaveBeenCalledTimes(1);
    expect(next.mock.calls[0][0]).toBeUndefined();
  });

  test('propagates unexpected errors from the session lookup', async () => {
    const dbError = new Error('db error');
    mockGetSessionUser.mockRejectedValue(dbError);
    const req: Partial<Request> = {};
    const next: ReturnType<typeof vi.fn> = vi.fn();
    await authUser(
      req as Request,
      res as Response,
      next as unknown as NextFunction
    );
    expect(next.mock.calls[0][0]).toBe(dbError);
  });
});
