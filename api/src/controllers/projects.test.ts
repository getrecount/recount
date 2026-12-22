import { describe, test, expect, vi, beforeEach } from 'vitest';
import type { NextFunction, Request, Response } from 'express';

import ApiError from '@/ApiError';

const mockCreateProject = vi.hoisted(() =>
  vi.fn(async () => ({ id: 'project-1', name: 'My Project' }))
);
const mockGetProjectsForTeam = vi.hoisted(() =>
  vi.fn<() => Promise<unknown[]>>(async () => [])
);
const mockGetProjectActivityForTeam = vi.hoisted(() =>
  vi.fn<() => Promise<unknown[]>>(async () => [])
);
const mockUpdateProject = vi.hoisted(() =>
  vi.fn(async () => ({ id: 'project-1', name: 'My Project' }))
);
const mockDeleteProject = vi.hoisted(() => vi.fn(async () => undefined));
const mockCountProjectsForTeam = vi.hoisted(() => vi.fn(async () => 0));
const mockIsUniqueViolation = vi.hoisted(() => vi.fn(() => false));
const mockGetTeamPlan = vi.hoisted(() =>
  vi.fn(async (_teamId?: string) => 'most')
);

vi.mock('@/services/database', () => ({
  default: {},
  isUniqueViolation: mockIsUniqueViolation
}));

vi.mock('@/services/projects', () => ({
  createProject: mockCreateProject,
  getProjectsForTeam: mockGetProjectsForTeam,
  getProjectActivityForTeam: mockGetProjectActivityForTeam,
  updateProject: mockUpdateProject,
  deleteProject: mockDeleteProject,
  countProjectsForTeam: mockCountProjectsForTeam
}));

vi.mock('@/services/entitlements', async () => {
  const { entitlementsFor } = await import('@/test/entitlementsFor');
  return {
    getEntitlements: vi.fn(async (teamId: string) =>
      entitlementsFor(await mockGetTeamPlan(teamId))
    )
  };
});

const {
  createController,
  listController,
  activityController,
  getController,
  deleteController
} = await import('./projects');

const team = { id: 'team-1', slug: 'acme' };
const project = { id: 'project-1', name: 'My Project', slug: 'my-project' };

function makeReqRes(overrides: Partial<Request> = {}) {
  const res = {
    json: vi.fn(),
    status: vi.fn(function (this: unknown) {
      return this;
    }),
    sendStatus: vi.fn()
  } as unknown as Partial<Response>;
  const next: ReturnType<typeof vi.fn> = vi.fn();
  const req: Partial<Request> = {
    recountTeam: team as Request['recountTeam'],
    recountProject: project as Request['recountProject'],
    recountTeamRole: 'owner',
    body: {},
    ...overrides
  };
  return { req, res, next };
}

describe('createController', () => {
  beforeEach(() => {
    mockCreateProject.mockClear();
    mockCreateProject.mockResolvedValue({
      id: 'project-1',
      name: 'My Project'
    });
    mockIsUniqueViolation.mockReturnValue(false);
    mockGetTeamPlan.mockClear();
    mockGetTeamPlan.mockResolvedValue('most');
    mockCountProjectsForTeam.mockClear();
    mockCountProjectsForTeam.mockResolvedValue(0);
  });

  test('creates project and returns 201', async () => {
    const { req, res, next } = makeReqRes({ body: { name: 'My Project' } });
    await createController(
      req as Request,
      res as Response,
      next as NextFunction
    );
    expect(mockCreateProject).toHaveBeenCalledWith(
      'My Project',
      'team-1',
      undefined
    );
    expect(res.status).toHaveBeenCalledWith(201);
    expect(next).not.toHaveBeenCalled();
  });

  test('passes timezone through when provided', async () => {
    const { req, res, next } = makeReqRes({
      body: { name: 'My Project', timezone: 'Australia/Sydney' }
    });
    await createController(
      req as Request,
      res as Response,
      next as NextFunction
    );
    expect(mockCreateProject).toHaveBeenCalledWith(
      'My Project',
      'team-1',
      'Australia/Sydney'
    );
    expect(next).not.toHaveBeenCalled();
  });

  test('rejects an unrecognized timezone', async () => {
    const { req, res, next } = makeReqRes({
      body: { name: 'My Project', timezone: 'Not/AZone' }
    });
    await createController(
      req as Request,
      res as Response,
      next as NextFunction
    );
    expect(next).toHaveBeenCalledWith(expect.any(Error));
    expect(mockCreateProject).not.toHaveBeenCalled();
  });

  test('forbids member from creating project', async () => {
    const { req, res, next } = makeReqRes({
      body: { name: 'My Project' },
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
    expect(mockCreateProject).not.toHaveBeenCalled();
  });

  test('forbids developer from creating project', async () => {
    const { req, res, next } = makeReqRes({
      body: { name: 'My Project' },
      recountTeamRole: 'developer'
    });
    await createController(
      req as Request,
      res as Response,
      next as NextFunction
    );
    expect(next).toHaveBeenCalledWith(expect.any(ApiError));
    const err = (next as ReturnType<typeof vi.fn>).mock.calls[0][0] as ApiError;
    expect(err.name).toBe('Forbidden');
    expect(mockCreateProject).not.toHaveBeenCalled();
  });

  test('rejects name shorter than 3 characters', async () => {
    const { req, res, next } = makeReqRes({ body: { name: 'ab' } });
    await createController(
      req as Request,
      res as Response,
      next as NextFunction
    );
    expect(next).toHaveBeenCalled();
    expect(mockCreateProject).not.toHaveBeenCalled();
  });

  test('rejects name longer than 100 characters', async () => {
    const { req, res, next } = makeReqRes({ body: { name: 'a'.repeat(101) } });
    await createController(
      req as Request,
      res as Response,
      next as NextFunction
    );
    expect(next).toHaveBeenCalled();
    expect(mockCreateProject).not.toHaveBeenCalled();
  });

  test('rejects name with special characters', async () => {
    const { req, res, next } = makeReqRes({ body: { name: 'my-project!' } });
    await createController(
      req as Request,
      res as Response,
      next as NextFunction
    );
    expect(next).toHaveBeenCalled();
    expect(mockCreateProject).not.toHaveBeenCalled();
  });

  test('returns Forbidden when project limit reached', async () => {
    mockGetTeamPlan.mockResolvedValue('none');
    mockCountProjectsForTeam.mockResolvedValue(2);
    const { req, res, next } = makeReqRes({ body: { name: 'My Project' } });
    await createController(
      req as Request,
      res as Response,
      next as NextFunction
    );
    expect(next).toHaveBeenCalledWith(expect.any(ApiError));
    const err = (next as ReturnType<typeof vi.fn>).mock.calls[0][0] as ApiError;
    expect(err.name).toBe('Forbidden');
    expect(mockCreateProject).not.toHaveBeenCalled();
  });

  test('calls next with Conflict ApiError on unique violation', async () => {
    mockIsUniqueViolation.mockReturnValue(true);
    mockCreateProject.mockRejectedValue(new Error('unique violation'));
    const { req, res, next } = makeReqRes({ body: { name: 'My Project' } });
    await createController(
      req as Request,
      res as Response,
      next as NextFunction
    );
    expect(next).toHaveBeenCalledWith(expect.any(ApiError));
    const err = (next as ReturnType<typeof vi.fn>).mock.calls[0][0] as ApiError;
    expect(err.name).toBe('Conflict');
  });
});

describe('listController', () => {
  test('returns projects for team', async () => {
    mockGetProjectsForTeam.mockResolvedValue([project]);
    const { req, res, next } = makeReqRes();
    await listController(req as Request, res as Response, next as NextFunction);
    expect(res.json).toHaveBeenCalledWith({ data: [project] });
    expect(next).not.toHaveBeenCalled();
  });

  test('calls next on service error', async () => {
    mockGetProjectsForTeam.mockRejectedValue(new Error('db error'));
    const { req, res, next } = makeReqRes();
    await listController(req as Request, res as Response, next as NextFunction);
    expect(next).toHaveBeenCalledWith(expect.any(Error));
  });
});

describe('activityController', () => {
  test("returns the team's project activity", async () => {
    const activity = [{ projectId: 'project-1', lastTraceAt: null, days: [] }];
    mockGetProjectActivityForTeam.mockResolvedValue(activity);
    const { req, res, next } = makeReqRes();
    await activityController(
      req as Request,
      res as Response,
      next as NextFunction
    );
    expect(mockGetProjectActivityForTeam).toHaveBeenCalledWith(team.id);
    expect(res.json).toHaveBeenCalledWith({ data: activity });
    expect(next).not.toHaveBeenCalled();
  });

  test('calls next on service error', async () => {
    mockGetProjectActivityForTeam.mockRejectedValue(new Error('db error'));
    const { req, res, next } = makeReqRes();
    await activityController(
      req as Request,
      res as Response,
      next as NextFunction
    );
    expect(next).toHaveBeenCalledWith(expect.any(Error));
  });
});

describe('getController', () => {
  test('returns the project from req', async () => {
    const { req, res, next } = makeReqRes();
    await getController(req as Request, res as Response, next as NextFunction);
    expect(res.json).toHaveBeenCalledWith({ data: project });
    expect(next).not.toHaveBeenCalled();
  });
});

describe('deleteController', () => {
  beforeEach(() => {
    mockDeleteProject.mockClear();
  });

  test('deletes project and returns 204 for owner', async () => {
    const { req, res, next } = makeReqRes({ recountTeamRole: 'owner' });
    await deleteController(
      req as Request,
      res as Response,
      next as NextFunction
    );
    expect(mockDeleteProject).toHaveBeenCalledWith('project-1');
    expect(res.sendStatus).toHaveBeenCalledWith(204);
    expect(next).not.toHaveBeenCalled();
  });

  test('allows admin to delete project', async () => {
    const { req, res, next } = makeReqRes({ recountTeamRole: 'admin' });
    await deleteController(
      req as Request,
      res as Response,
      next as NextFunction
    );
    expect(mockDeleteProject).toHaveBeenCalled();
    expect(next).not.toHaveBeenCalled();
  });

  test('forbids member from deleting project', async () => {
    const { req, res, next } = makeReqRes({ recountTeamRole: 'member' });
    await deleteController(
      req as Request,
      res as Response,
      next as NextFunction
    );
    expect(next).toHaveBeenCalledWith(expect.any(ApiError));
    const err = (next as ReturnType<typeof vi.fn>).mock.calls[0][0] as ApiError;
    expect(err.name).toBe('Forbidden');
    expect(mockDeleteProject).not.toHaveBeenCalled();
  });

  test('calls next on service error', async () => {
    mockDeleteProject.mockRejectedValue(new Error('db error'));
    const { req, res, next } = makeReqRes({ recountTeamRole: 'owner' });
    await deleteController(
      req as Request,
      res as Response,
      next as NextFunction
    );
    expect(next).toHaveBeenCalledWith(expect.any(Error));
  });
});
