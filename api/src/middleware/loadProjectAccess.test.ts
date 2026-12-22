import { describe, test, expect, vi, beforeEach } from 'vitest';
import type { NextFunction, Request, Response } from 'express';

vi.mock('@/services/database', () => ({
  default: {},
  isUniqueViolation: vi.fn(() => false)
}));

import ApiError from '@/ApiError';
import {
  createLoadPortalAccessMiddleware,
  createLoadProjectAccessMiddleware
} from './loadProjectAccess';

type DbQueryChain = {
  from: () => {
    where: () => {
      limit: () => Promise<unknown[]>;
    };
  };
};

const mockDbSelect = vi.fn((): DbQueryChain => ({
  from: vi.fn(() => ({
    where: vi.fn(() => ({
      limit: vi.fn(async (): Promise<unknown[]> => [])
    }))
  }))
}));

const sessionUser = { id: 'user-1', email: 'user@example.com' };
const mockGetSessionUser = vi.fn(async () => null as typeof sessionUser | null);
const mockGetProjectForUser = vi.fn(async () => null as unknown);
const mockGetPortalMemberForUser = vi.fn(async () => null as unknown);
const mockGetTeamForUser = vi.fn(async () => null as unknown);
const mockGetTeamPortalBySlug = vi.fn(async () => null as unknown);

const deps = {
  getSessionUser: mockGetSessionUser,
  getProjectForUser: mockGetProjectForUser,
  getPortalMemberForUser: mockGetPortalMemberForUser,
  getTeamForUser: mockGetTeamForUser,
  getTeamPortalBySlug: mockGetTeamPortalBySlug,
  db: { select: mockDbSelect }
} as unknown as Parameters<typeof createLoadProjectAccessMiddleware>[0];

const loadProjectAccess = createLoadProjectAccessMiddleware(deps);
const loadPortalAccess = createLoadPortalAccessMiddleware(deps);

const team = { id: 'team-1', slug: 'my-team' };
const project = { id: 'proj-1', slug: 'my-proj' };
const otherProject = { id: 'proj-2', slug: 'their-proj' };
const portal = { id: 'portal-1', slug: 'acme-auditors' };
const bookingLink = {
  id: 'link-1',
  portal: portal.id,
  project: project.id,
  slug: 'booking',
  label: 'Your booking app',
  metadataFilter: { env: 'prod' },
  sharedWorkflows: ['refresh']
};
const paymentsLink = {
  ...bookingLink,
  id: 'link-2',
  project: otherProject.id,
  slug: 'payments',
  label: 'Payments platform',
  metadataFilter: null,
  sharedWorkflows: []
};
const found = {
  portal,
  team,
  projects: [bookingLink, paymentsLink],
  projectRows: new Map([
    [project.id, project],
    [otherProject.id, otherProject]
  ])
};
const portalMember = { id: 'member-1', user: 'user-1', portal: portal.id };
const res: Partial<Response> = {};
const params = { teamSlug: 'my-team', projectSlug: 'my-proj' };
const portalParams = { teamSlug: 'my-team', portalSlug: 'acme-auditors' };
const portalProjectParams = (portalProjectSlug: string) => ({
  ...portalParams,
  portalProjectSlug
});

function setupEntitlements(rows: unknown[]) {
  mockDbSelect.mockImplementation((): DbQueryChain => ({
    from: vi.fn(() => ({
      where: vi.fn(() => ({
        limit: vi.fn(async (): Promise<unknown[]> => rows)
      }))
    }))
  }));
}

beforeEach(() => {
  for (const mock of [
    mockGetProjectForUser,
    mockGetPortalMemberForUser,
    mockGetTeamForUser,
    mockGetTeamPortalBySlug
  ]) {
    mock.mockReset();
    mock.mockResolvedValue(null);
  }
  mockGetSessionUser.mockReset();
  mockGetSessionUser.mockResolvedValue(sessionUser);
  setupEntitlements([]);
});

async function run(
  middleware: typeof loadProjectAccess,
  reqParams: Record<string, string>
) {
  const next = vi.fn();
  const req = { headers: {}, params: reqParams } as unknown as Request;
  await middleware(req, res as Response, next as unknown as NextFunction);
  return { req, err: next.mock.calls[0]?.[0] as ApiError | undefined, next };
}

describe('loadProjectAccess - unauthenticated', () => {
  test('calls next with Unauthorized when nobody is signed in', async () => {
    mockGetSessionUser.mockResolvedValue(null);
    const { err } = await run(loadProjectAccess, params);
    expect(err).toBeInstanceOf(ApiError);
    expect(err!.name).toBe('Unauthorized');
  });
});

describe('loadProjectAccess - a project by its own URL', () => {
  test('calls next with NotFound when user has no access', async () => {
    const { err } = await run(loadProjectAccess, params);
    expect(err!.name).toBe('NotFound');
  });

  test('sets recountUser, team, project, role on team member success', async () => {
    mockGetProjectForUser.mockResolvedValue({ team, project, role: 'admin' });
    const { req, err, next } = await run(loadProjectAccess, params);
    expect(req.recountUser).toMatchObject({ id: 'user-1' });
    expect(req.recountTeam).toMatchObject(team);
    expect(req.recountProject).toMatchObject(project);
    expect(req.recountTeamRole).toBe('admin');
    expect(req.recountProjectMember).toBeUndefined();
    expect(next).toHaveBeenCalledTimes(1);
    expect(err).toBeUndefined();
  });

  // Portal members only reach a project through a portal's link to it.
  test('is NotFound to a portal member', async () => {
    mockGetPortalMemberForUser.mockResolvedValue(portalMember);
    const { err } = await run(loadProjectAccess, params);
    expect(err!.name).toBe('NotFound');
    expect(mockGetTeamPortalBySlug).not.toHaveBeenCalled();
  });
});

describe("loadProjectAccess - one of a portal's projects", () => {
  test('returns NotFound when the team has no portal with that slug', async () => {
    const { err } = await run(
      loadProjectAccess,
      portalProjectParams('booking')
    );
    expect(mockGetTeamPortalBySlug).toHaveBeenCalledWith(
      'my-team',
      'acme-auditors'
    );
    expect(err!.message).toBe('Portal not found');
  });

  test('returns NotFound to someone neither in the team nor the portal', async () => {
    mockGetTeamPortalBySlug.mockResolvedValue(found);
    const { err } = await run(
      loadProjectAccess,
      portalProjectParams('booking')
    );
    expect(mockGetPortalMemberForUser).toHaveBeenCalledWith(
      portal.id,
      'user-1'
    );
    expect(err!.message).toBe('Portal not found');
  });

  test("returns NotFound for a project the portal doesn't show", async () => {
    mockGetTeamPortalBySlug.mockResolvedValue(found);
    mockGetPortalMemberForUser.mockResolvedValue(portalMember);
    const { err } = await run(loadProjectAccess, portalProjectParams('nope'));
    expect(err!.message).toBe('Portal not found');
  });

  test("scopes a portal member to that project through the portal's link to it", async () => {
    mockGetTeamPortalBySlug.mockResolvedValue(found);
    mockGetPortalMemberForUser.mockResolvedValue(portalMember);
    const { req, err } = await run(
      loadProjectAccess,
      portalProjectParams('payments')
    );
    expect(err).toBeUndefined();
    expect(req.recountProject).toMatchObject(otherProject);
    expect(req.recountPortal).toMatchObject(portal);
    expect(req.recountProjectMember).toEqual({
      id: 'member-1',
      portal: 'link-2',
      project: otherProject.id,
      metadataFilter: null,
      sharedWorkflows: []
    });
    expect(req.recountPortalPreview).toBeUndefined();
    expect(req.recountTeamRole).toBeUndefined();
  });

  test('is Forbidden to a portal member when the team has no portals', async () => {
    mockGetTeamPortalBySlug.mockResolvedValue(found);
    mockGetPortalMemberForUser.mockResolvedValue(portalMember);
    setupEntitlements([{ portals: false }]);
    const { err } = await run(
      loadProjectAccess,
      portalProjectParams('booking')
    );
    expect(err!.name).toBe('Forbidden');
  });

  test('gives a team member a preview, scoped as a member would be', async () => {
    mockGetTeamPortalBySlug.mockResolvedValue(found);
    mockGetTeamForUser.mockResolvedValue({ team, role: 'owner' });
    const { req, err } = await run(
      loadProjectAccess,
      portalProjectParams('booking')
    );
    expect(err).toBeUndefined();
    expect(req.recountTeamRole).toBe('owner');
    expect(req.recountPortalPreview).toBe(true);
    expect(req.recountProject).toMatchObject(project);
    expect(req.recountProjectMember).toMatchObject({
      portal: 'link-1',
      metadataFilter: { env: 'prod' },
      sharedWorkflows: ['refresh']
    });
  });

  test('prefers the real membership when the user is both', async () => {
    mockGetTeamPortalBySlug.mockResolvedValue(found);
    mockGetTeamForUser.mockResolvedValue({ team, role: 'owner' });
    mockGetPortalMemberForUser.mockResolvedValue(portalMember);
    const { req } = await run(
      loadProjectAccess,
      portalProjectParams('booking')
    );
    expect(req.recountPortalPreview).toBeUndefined();
    expect(req.recountProjectMember).toMatchObject({ id: 'member-1' });
    expect(req.recountTeamRole).toBe('owner');
  });
});

describe('loadPortalAccess', () => {
  test('gives the portal and its projects to a member', async () => {
    mockGetTeamPortalBySlug.mockResolvedValue(found);
    mockGetPortalMemberForUser.mockResolvedValue(portalMember);
    const { req, err } = await run(loadPortalAccess, portalParams);
    expect(err).toBeUndefined();
    expect(req.recountPortal).toMatchObject(portal);
    expect(req.recountTeam).toMatchObject(team);
    expect(req.recountPortalProjects).toHaveLength(2);
    expect(req.recountProject).toBeUndefined();
  });

  test('returns NotFound to someone neither in the team nor the portal', async () => {
    mockGetTeamPortalBySlug.mockResolvedValue(found);
    const { err } = await run(loadPortalAccess, portalParams);
    expect(err!.message).toBe('Portal not found');
  });

  test("is a preview for the portal's team", async () => {
    mockGetTeamPortalBySlug.mockResolvedValue(found);
    mockGetTeamForUser.mockResolvedValue({ team, role: 'member' });
    const { req, err } = await run(loadPortalAccess, portalParams);
    expect(err).toBeUndefined();
    expect(req.recountPortalPreview).toBe(true);
  });
});
