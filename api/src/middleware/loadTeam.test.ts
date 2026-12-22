import { describe, test, expect, vi, beforeEach } from 'vitest';
import type { NextFunction, Request, Response } from 'express';

vi.mock('@/services/database', () => ({
  default: {},
  isUniqueViolation: vi.fn(() => false)
}));

import ApiError from '@/ApiError';
import { createLoadTeamMiddleware } from './loadTeam';
import type { getTeamForUser } from '@/services/teams';

const mockGetTeamForUser = vi.fn(
  async (_teamSlug: string, _userId: string) =>
    null as {
      team: unknown;
      role: string;
    } | null
);

const loadTeam = createLoadTeamMiddleware(
  mockGetTeamForUser as unknown as typeof getTeamForUser
);

const user = { id: 'user-1' };
const team = { id: 'team-1', slug: 'my-team' };
const res: Partial<Response> = {};

describe('loadTeam', () => {
  beforeEach(() => {
    mockGetTeamForUser.mockClear();
  });

  test('calls next with Unauthorized when recountUser is missing', async () => {
    const req: Partial<Request> = { params: { teamSlug: 'my-team' } };
    const next: ReturnType<typeof vi.fn> = vi.fn();
    await loadTeam(
      req as Request,
      res as Response,
      next as unknown as NextFunction
    );
    const err = next.mock.calls[0][0] as ApiError;
    expect(err).toBeInstanceOf(ApiError);
    expect(err.name).toBe('Unauthorized');
  });

  test('calls next with error when teamSlug param is missing', async () => {
    const req: Partial<Request> = {
      recountUser: user as Request['recountUser'],
      params: {}
    };
    const next: ReturnType<typeof vi.fn> = vi.fn();
    await loadTeam(
      req as Request,
      res as Response,
      next as unknown as NextFunction
    );
    expect(next).toHaveBeenCalledWith(expect.any(Error));
  });

  test('calls next with NotFound when team is not found', async () => {
    mockGetTeamForUser.mockResolvedValue(null);
    const req: Partial<Request> = {
      recountUser: user as Request['recountUser'],
      params: { teamSlug: 'my-team' }
    };
    const next: ReturnType<typeof vi.fn> = vi.fn();
    await loadTeam(
      req as Request,
      res as Response,
      next as unknown as NextFunction
    );
    const err = next.mock.calls[0][0] as ApiError;
    expect(err.name).toBe('NotFound');
  });

  test('sets req.recountTeam and role, calls next on success', async () => {
    mockGetTeamForUser.mockResolvedValue({ team, role: 'owner' });
    const req: Partial<Request> = {
      recountUser: user as Request['recountUser'],
      params: { teamSlug: 'my-team' }
    };
    const next: ReturnType<typeof vi.fn> = vi.fn();
    await loadTeam(
      req as Request,
      res as Response,
      next as unknown as NextFunction
    );
    expect(req.recountTeam).toMatchObject(team);
    expect(req.recountTeamRole).toBe('owner');
    expect(next).toHaveBeenCalledTimes(1);
    expect(next.mock.calls[0][0]).toBeUndefined();
  });
});
