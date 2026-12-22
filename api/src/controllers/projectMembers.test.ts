import { describe, test, expect, vi, beforeEach } from 'vitest';
import type { NextFunction, Request, Response } from 'express';

import ApiError from '@/ApiError';

const mockGetPortalMembers = vi.hoisted(() =>
  vi.fn(async () => [] as unknown[])
);
const mockDeletePortalMember = vi.hoisted(() => vi.fn(async () => undefined));
const mockGetPortalMembershipsForUser = vi.hoisted(() =>
  vi.fn(async () => [] as unknown[])
);
vi.mock('@/services/portalMembers', () => ({
  getPortalMembers: mockGetPortalMembers,
  deletePortalMember: mockDeletePortalMember,
  getPortalMembershipsForUser: mockGetPortalMembershipsForUser
}));
const mockGetPortal = vi.hoisted(() => vi.fn(async () => null as unknown));
vi.mock('@/services/portals', () => ({ getPortal: mockGetPortal }));

const {
  listPortalMembersController,
  deletePortalMemberController,
  getMyProjectMembershipsController
} = await import('./projectMembers');

const user = { id: 'user-1', email: 'user@example.com' };
const team = { id: 'team-1', slug: 'acme' };
const portalId = '00000000-0000-4000-8000-000000000001';
const memberId = '00000000-0000-4000-8000-000000000002';
const portal = { id: portalId, team: team.id, name: 'Acme' };

function makeReqRes(overrides: Partial<Request> = {}) {
  const res = { json: vi.fn() } as unknown as Response;
  const next = vi.fn() as unknown as NextFunction;
  const req: Partial<Request> = {
    recountUser: user as Request['recountUser'],
    recountTeam: team as Request['recountTeam'],
    params: { portalId },
    body: {},
    ...overrides
  };
  return { req: req as Request, res, next };
}

const errorOf = (next: NextFunction) =>
  (next as ReturnType<typeof vi.fn>).mock.calls[0]?.[0] as ApiError | undefined;

beforeEach(() => {
  mockGetPortalMembers.mockClear();
  mockDeletePortalMember.mockClear();
  mockGetPortal.mockReset();
  mockGetPortal.mockResolvedValue(portal);
});

describe('listPortalMembersController', () => {
  test.each(['developer', 'member'] as const)(
    'is Forbidden to a %s',
    async (role) => {
      const { req, res, next } = makeReqRes({ recountTeamRole: role });
      await listPortalMembersController(req, res, next);
      expect(errorOf(next)?.name).toBe('Forbidden');
      expect(mockGetPortalMembers).not.toHaveBeenCalled();
    }
  );

  test("lists the portal's members for owners and admins", async () => {
    const members = [{ id: memberId, userName: 'Jo' }];
    mockGetPortalMembers.mockResolvedValueOnce(members);
    const { req, res, next } = makeReqRes({ recountTeamRole: 'admin' });
    await listPortalMembersController(req, res, next);
    expect(mockGetPortal).toHaveBeenCalledWith(portalId, team.id);
    expect(mockGetPortalMembers).toHaveBeenCalledWith(portalId);
    expect(res.json).toHaveBeenCalledWith({ data: members });
  });

  test("404s another team's portal", async () => {
    mockGetPortal.mockResolvedValueOnce(null);
    const { req, res, next } = makeReqRes({ recountTeamRole: 'owner' });
    await listPortalMembersController(req, res, next);
    expect(errorOf(next)?.name).toBe('NotFound');
  });
});

describe('deletePortalMemberController', () => {
  test('removes a member of that portal', async () => {
    const { req, res, next } = makeReqRes({
      recountTeamRole: 'owner',
      params: { portalId, memberId }
    });
    await deletePortalMemberController(req, res, next);
    expect(mockDeletePortalMember).toHaveBeenCalledWith(memberId, portalId);
    expect(res.json).toHaveBeenCalledWith({ data: null });
  });

  test('refuses a memberId that is not a uuid', async () => {
    const { req, res, next } = makeReqRes({
      recountTeamRole: 'owner',
      params: { portalId, memberId: 'nope' }
    });
    await deletePortalMemberController(req, res, next);
    expect(next).toHaveBeenCalledWith(expect.any(Error));
    expect(mockDeletePortalMember).not.toHaveBeenCalled();
  });
});

describe('getMyProjectMembershipsController', () => {
  test("returns the portals the user's a member of", async () => {
    const memberships = [{ id: 'm-1', portalSlug: 'acme' }];
    mockGetPortalMembershipsForUser.mockResolvedValueOnce(memberships);
    const { req, res, next } = makeReqRes();
    await getMyProjectMembershipsController(req, res, next);
    expect(mockGetPortalMembershipsForUser).toHaveBeenCalledWith('user-1');
    expect(res.json).toHaveBeenCalledWith({ data: memberships });
  });
});
