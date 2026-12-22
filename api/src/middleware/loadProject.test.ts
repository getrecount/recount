import { describe, test, expect, vi, beforeEach } from 'vitest';
import type { NextFunction, Request, Response } from 'express';

vi.mock('@/services/database', () => ({
  default: {},
  isUniqueViolation: vi.fn(() => false)
}));

import ApiError from '@/ApiError';
import { createLoadProjectMiddleware } from './loadProject';
import type { getProjectForUser } from '@/services/projects';

const mockGetProjectForUser = vi.fn(
  async (_teamSlug: string, _projectSlug: string, _userId: string) =>
    null as {
      team: unknown;
      project: unknown;
      role: 'owner' | 'admin' | 'developer' | 'member';
    } | null
);

const loadProject = createLoadProjectMiddleware(
  mockGetProjectForUser as unknown as typeof getProjectForUser
);

const user = { id: 'user-1' };
const team = { id: 'team-1' };
const project = { id: 'proj-1' };
const res: Partial<Response> = {};

describe('loadProject', () => {
  beforeEach(() => {
    mockGetProjectForUser.mockClear();
  });

  test('calls next with Unauthorized when recountUser is missing', async () => {
    const req: Partial<Request> = {
      params: { teamSlug: 'my-team', projectSlug: 'my-proj' }
    };
    const next: ReturnType<typeof vi.fn> = vi.fn();
    await loadProject(
      req as Request,
      res as Response,
      next as unknown as NextFunction
    );
    const err = next.mock.calls[0][0] as ApiError;
    expect(err).toBeInstanceOf(ApiError);
    expect(err.name).toBe('Unauthorized');
  });

  test('calls next with error when params are missing', async () => {
    const req: Partial<Request> = {
      recountUser: user as Request['recountUser'],
      params: {}
    };
    const next: ReturnType<typeof vi.fn> = vi.fn();
    await loadProject(
      req as Request,
      res as Response,
      next as unknown as NextFunction
    );
    expect(next).toHaveBeenCalledWith(expect.any(Error));
  });

  test('calls next with NotFound when project is not found', async () => {
    mockGetProjectForUser.mockResolvedValue(null);
    const req: Partial<Request> = {
      recountUser: user as Request['recountUser'],
      params: { teamSlug: 'my-team', projectSlug: 'my-proj' }
    };
    const next: ReturnType<typeof vi.fn> = vi.fn();
    await loadProject(
      req as Request,
      res as Response,
      next as unknown as NextFunction
    );
    const err = next.mock.calls[0][0] as ApiError;
    expect(err.name).toBe('NotFound');
  });

  test('sets req.recountTeam, project, role, calls next on success', async () => {
    mockGetProjectForUser.mockResolvedValue({
      team,
      project,
      role: 'developer'
    });
    const req: Partial<Request> = {
      recountUser: user as Request['recountUser'],
      params: { teamSlug: 'my-team', projectSlug: 'my-proj' }
    };
    const next: ReturnType<typeof vi.fn> = vi.fn();
    await loadProject(
      req as Request,
      res as Response,
      next as unknown as NextFunction
    );
    expect(req.recountTeam).toMatchObject(team);
    expect(req.recountProject).toMatchObject(project);
    expect(req.recountTeamRole).toBe('developer');
    expect(next).toHaveBeenCalledTimes(1);
    expect(next.mock.calls[0][0]).toBeUndefined();
  });
});
