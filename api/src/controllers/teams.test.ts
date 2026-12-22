import { describe, test, expect, vi, beforeEach } from 'vitest';
import type { NextFunction, Request, Response } from 'express';

import ApiError from '@/ApiError';

const mockCreateTeam = vi.hoisted(() =>
  vi.fn(async () => ({ id: 'team-1', name: 'My Team' }))
);
const mockDeleteTeam = vi.hoisted(() => vi.fn(async () => undefined));
const mockGetTeamsForUser = vi.hoisted(() => vi.fn(async () => []));
const mockGetTeamMembers = vi.hoisted(() => vi.fn(async () => []));
const mockRemoveMember = vi.hoisted(() => vi.fn(async () => undefined));
const mockGetMemberForTeam = vi.hoisted(() =>
  vi.fn(async (): Promise<{ id: string; role: string } | undefined> => ({
    id: 'tm-1',
    role: 'member'
  }))
);
const mockTransferOwnership = vi.hoisted(() => vi.fn(async () => undefined));
const mockUpdateMemberRole = vi.hoisted(() => vi.fn(async () => undefined));
const mockCountMembersForTeam = vi.hoisted(() => vi.fn(async () => 1));
const mockGetTeamPlan = vi.hoisted(() =>
  vi.fn(async (_teamId?: string) => 'all')
);
const mockGetOwnerEmail = vi.hoisted(() =>
  vi.fn(async () => 'new-owner@example.com')
);
const mockBeforeTeamCreated = vi.hoisted(() =>
  vi.fn(async (_userId: string) => undefined)
);
const mockBeforeTransfer = vi.hoisted(() =>
  vi.fn(async (_team: unknown, _to: string) => undefined)
);
const mockAfterTransfer = vi.hoisted(() =>
  vi.fn(async (_team: unknown, _to: string) => undefined)
);
const mockGetPendingInvitation = vi.hoisted(() => vi.fn(async () => null));
const mockInviteToTeam = vi.hoisted(() => vi.fn(async () => ({ id: 'inv-1' })));
const mockRevokeInvitation = vi.hoisted(() => vi.fn(async () => undefined));
const mockIsUniqueViolation = vi.hoisted(() => vi.fn(() => false));

vi.mock('@/services/database', () => ({
  default: {},
  isUniqueViolation: mockIsUniqueViolation
}));

vi.mock('@/services/teams', () => ({
  createTeam: mockCreateTeam,
  deleteTeam: mockDeleteTeam,
  getTeamsForUser: mockGetTeamsForUser,
  getTeamMembers: mockGetTeamMembers,
  getMemberForTeam: mockGetMemberForTeam,
  getOwnerEmail: mockGetOwnerEmail,
  removeMember: mockRemoveMember,
  transferOwnership: mockTransferOwnership,
  updateMemberRole: mockUpdateMemberRole,
  countMembersForTeam: mockCountMembersForTeam
}));

vi.mock('@/services/entitlements', async () => {
  const { entitlementsFor } = await import('@/test/entitlementsFor');
  return {
    getEntitlements: vi.fn(async (teamId: string) =>
      entitlementsFor(await mockGetTeamPlan(teamId))
    )
  };
});

vi.mock('@/services/invitations', () => ({
  getPendingInvitation: mockGetPendingInvitation,
  inviteToTeam: mockInviteToTeam,
  revokeInvitation: mockRevokeInvitation
}));

const { setPlugins } = await import('@/plugins');
setPlugins([
  {
    name: 'test',
    beforeTeamCreated: mockBeforeTeamCreated,
    beforeOwnershipTransfer: mockBeforeTransfer,
    afterOwnershipTransfer: mockAfterTransfer
  }
]);

const {
  createController,
  listController,
  getController,
  deleteController,
  listMembersController,
  updateMemberController,
  removeMemberController,
  revokeInvitationController,
  inviteMemberController
} = await import('./teams');

const OWNER_ID = 'a1b2c3d4-e5f6-7890-abcd-ef1234567890';
const MEMBER_ID = 'b2c3d4e5-f6a7-4890-abcd-ef1234567891';
const INVITE_ID = 'b2c3d4e5-f6a7-8901-bcde-f12345678901';

const user = {
  id: OWNER_ID,
  firstName: 'Alice',
  lastName: 'Smith',
  email: 'alice@example.com'
};
const team = {
  id: 'team-1',
  name: 'My Team',
  owner: OWNER_ID,
  slug: 'my-team'
};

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
    recountUser: user as Request['recountUser'],
    recountTeam: team as Request['recountTeam'],
    recountTeamRole: 'owner',
    params: {},
    body: {},
    ...overrides
  };
  return { req, res, next };
}

describe('createController', () => {
  beforeEach(() => {
    mockCreateTeam.mockClear();
    mockCreateTeam.mockResolvedValue({
      id: 'team-1',
      name: 'My Team'
    } as unknown as Awaited<ReturnType<typeof mockCreateTeam>>);
    mockIsUniqueViolation.mockReturnValue(false);
    mockBeforeTeamCreated.mockClear();
    mockBeforeTeamCreated.mockResolvedValue(undefined);
  });

  test('creates team and returns 201', async () => {
    const { req, res, next } = makeReqRes({ body: { name: 'My Team' } });
    await createController(
      req as Request,
      res as Response,
      next as NextFunction
    );
    expect(mockCreateTeam).toHaveBeenCalledWith('My Team', user.id);
    expect(res.status).toHaveBeenCalledWith(201);
    expect(next).not.toHaveBeenCalled();
  });

  test('rejects name shorter than 3 characters', async () => {
    const { req, res, next } = makeReqRes({ body: { name: 'ab' } });
    await createController(
      req as Request,
      res as Response,
      next as NextFunction
    );
    expect(next).toHaveBeenCalled();
    expect(mockCreateTeam).not.toHaveBeenCalled();
  });

  test('rejects name longer than 100 characters', async () => {
    const { req, res, next } = makeReqRes({ body: { name: 'a'.repeat(101) } });
    await createController(
      req as Request,
      res as Response,
      next as NextFunction
    );
    expect(next).toHaveBeenCalled();
    expect(mockCreateTeam).not.toHaveBeenCalled();
  });

  test('rejects name with special characters', async () => {
    const { req, res, next } = makeReqRes({ body: { name: 'My Team!' } });
    await createController(
      req as Request,
      res as Response,
      next as NextFunction
    );
    expect(next).toHaveBeenCalled();
    expect(mockCreateTeam).not.toHaveBeenCalled();
  });

  test('calls next with Conflict ApiError on unique violation', async () => {
    mockIsUniqueViolation.mockReturnValue(true);
    mockCreateTeam.mockRejectedValue(new Error('unique violation'));
    const { req, res, next } = makeReqRes({ body: { name: 'My Team' } });
    await createController(
      req as Request,
      res as Response,
      next as NextFunction
    );
    expect(next).toHaveBeenCalledWith(expect.any(ApiError));
    const err = (next as ReturnType<typeof vi.fn>).mock.calls[0][0] as ApiError;
    expect(err.name).toBe('Conflict');
  });

  test('calls next on non-unique service error', async () => {
    mockCreateTeam.mockRejectedValue(new Error('db error'));
    const { req, res, next } = makeReqRes({ body: { name: 'My Team' } });
    await createController(
      req as Request,
      res as Response,
      next as NextFunction
    );
    expect(next).toHaveBeenCalledWith(expect.any(Error));
    const err = (next as ReturnType<typeof vi.fn>).mock.calls[0][0] as Error;
    expect(err).not.toBeInstanceOf(ApiError);
  });

  test('rejects when a plugin refuses the new team', async () => {
    mockBeforeTeamCreated.mockRejectedValue(
      new ApiError('Forbidden', 'One free team each')
    );
    const { req, res, next } = makeReqRes({ body: { name: 'My Team' } });
    await createController(
      req as Request,
      res as Response,
      next as NextFunction
    );
    expect(mockCreateTeam).not.toHaveBeenCalled();
    const err = (next as ReturnType<typeof vi.fn>).mock.calls[0][0] as ApiError;
    expect(err).toBeInstanceOf(ApiError);
    expect(err.name).toBe('Forbidden');
  });
});

describe('listController', () => {
  beforeEach(() => {
    mockGetTeamsForUser.mockClear();
    mockGetTeamsForUser.mockResolvedValue([]);
  });

  test('returns teams for user', async () => {
    mockGetTeamsForUser.mockResolvedValue([team] as unknown as Awaited<
      ReturnType<typeof mockGetTeamsForUser>
    >);
    const { req, res, next } = makeReqRes();
    await listController(req as Request, res as Response, next as NextFunction);
    expect(mockGetTeamsForUser).toHaveBeenCalledWith(user.id);
    expect(res.json).toHaveBeenCalledWith({ data: [team] });
    expect(next).not.toHaveBeenCalled();
  });

  test('calls next on service error', async () => {
    mockGetTeamsForUser.mockRejectedValue(new Error('db error'));
    const { req, res, next } = makeReqRes();
    await listController(req as Request, res as Response, next as NextFunction);
    expect(next).toHaveBeenCalledWith(expect.any(Error));
  });
});

describe('getController', () => {
  test('returns team from req', async () => {
    const { req, res, next } = makeReqRes();
    await getController(req as Request, res as Response, next as NextFunction);
    expect(res.json).toHaveBeenCalledWith({ data: team });
    expect(next).not.toHaveBeenCalled();
  });
});

describe('deleteController', () => {
  beforeEach(() => {
    mockDeleteTeam.mockClear();
    mockDeleteTeam.mockResolvedValue(undefined);
  });

  test('deletes team and returns 204 for owner', async () => {
    const { req, res, next } = makeReqRes({ recountTeamRole: 'owner' });
    await deleteController(
      req as Request,
      res as Response,
      next as NextFunction
    );
    expect(mockDeleteTeam).toHaveBeenCalledWith(
      expect.objectContaining({ id: 'team-1', slug: 'my-team' })
    );
    expect(res.sendStatus).toHaveBeenCalledWith(204);
    expect(next).not.toHaveBeenCalled();
  });

  test('calls next with Forbidden for non-owner', async () => {
    const { req, res, next } = makeReqRes({ recountTeamRole: 'admin' });
    await deleteController(
      req as Request,
      res as Response,
      next as NextFunction
    );
    expect(next).toHaveBeenCalledWith(expect.any(ApiError));
    const err = (next as ReturnType<typeof vi.fn>).mock.calls[0][0] as ApiError;
    expect(err.name).toBe('Forbidden');
    expect(mockDeleteTeam).not.toHaveBeenCalled();
  });

  test('calls next on service error', async () => {
    mockDeleteTeam.mockRejectedValue(new Error('db error'));
    const { req, res, next } = makeReqRes({ recountTeamRole: 'owner' });
    await deleteController(
      req as Request,
      res as Response,
      next as NextFunction
    );
    expect(next).toHaveBeenCalledWith(expect.any(Error));
  });
});

describe('listMembersController', () => {
  beforeEach(() => {
    mockGetTeamMembers.mockClear();
    mockGetTeamMembers.mockResolvedValue([]);
  });

  test('returns members for team', async () => {
    const member = { id: 'user-2', name: 'Bob' };
    mockGetTeamMembers.mockResolvedValue([member] as unknown as Awaited<
      ReturnType<typeof mockGetTeamMembers>
    >);
    const { req, res, next } = makeReqRes();
    await listMembersController(
      req as Request,
      res as Response,
      next as NextFunction
    );
    expect(mockGetTeamMembers).toHaveBeenCalledWith('team-1', OWNER_ID);
    expect(res.json).toHaveBeenCalledWith({ data: [member] });
    expect(next).not.toHaveBeenCalled();
  });

  test('calls next on service error', async () => {
    mockGetTeamMembers.mockRejectedValue(new Error('db error'));
    const { req, res, next } = makeReqRes();
    await listMembersController(
      req as Request,
      res as Response,
      next as NextFunction
    );
    expect(next).toHaveBeenCalledWith(expect.any(Error));
  });
});

describe('removeMemberController', () => {
  beforeEach(() => {
    mockRemoveMember.mockClear();
    mockRemoveMember.mockResolvedValue(undefined);
  });

  test('removes member and returns 204 for owner', async () => {
    const { req, res, next } = makeReqRes({
      recountTeamRole: 'owner',
      params: { userId: MEMBER_ID }
    });
    await removeMemberController(
      req as Request,
      res as Response,
      next as NextFunction
    );
    expect(mockRemoveMember).toHaveBeenCalledWith('team-1', MEMBER_ID);
    expect(res.sendStatus).toHaveBeenCalledWith(204);
    expect(next).not.toHaveBeenCalled();
  });

  test('removes member for admin', async () => {
    const { req, res, next } = makeReqRes({
      recountTeamRole: 'admin',
      params: { userId: MEMBER_ID }
    });
    await removeMemberController(
      req as Request,
      res as Response,
      next as NextFunction
    );
    expect(mockRemoveMember).toHaveBeenCalledWith('team-1', MEMBER_ID);
    expect(res.sendStatus).toHaveBeenCalledWith(204);
  });

  test('calls next with Forbidden for non-owner/admin', async () => {
    const { req, res, next } = makeReqRes({
      recountTeamRole: 'member',
      params: { userId: MEMBER_ID }
    });
    await removeMemberController(
      req as Request,
      res as Response,
      next as NextFunction
    );
    expect(next).toHaveBeenCalledWith(expect.any(ApiError));
    const err = (next as ReturnType<typeof vi.fn>).mock.calls[0][0] as ApiError;
    expect(err.name).toBe('Forbidden');
    expect(mockRemoveMember).not.toHaveBeenCalled();
  });

  test('calls next with BadRequest when removing team owner', async () => {
    const { req, res, next } = makeReqRes({
      recountTeamRole: 'owner',
      params: { userId: OWNER_ID }
    });
    await removeMemberController(
      req as Request,
      res as Response,
      next as NextFunction
    );
    expect(next).toHaveBeenCalledWith(expect.any(ApiError));
    const err = (next as ReturnType<typeof vi.fn>).mock.calls[0][0] as ApiError;
    expect(err.name).toBe('BadRequest');
    expect(mockRemoveMember).not.toHaveBeenCalled();
  });

  test('rejects non-uuid userId', async () => {
    const { req, res, next } = makeReqRes({
      recountTeamRole: 'owner',
      params: { userId: 'not-a-uuid' }
    });
    await removeMemberController(
      req as Request,
      res as Response,
      next as NextFunction
    );
    expect(next).toHaveBeenCalled();
    expect(mockRemoveMember).not.toHaveBeenCalled();
  });

  test('calls next on service error', async () => {
    mockRemoveMember.mockRejectedValue(new Error('db error'));
    const { req, res, next } = makeReqRes({
      recountTeamRole: 'owner',
      params: { userId: MEMBER_ID }
    });
    await removeMemberController(
      req as Request,
      res as Response,
      next as NextFunction
    );
    expect(next).toHaveBeenCalledWith(expect.any(Error));
  });
});

describe('revokeInvitationController', () => {
  beforeEach(() => {
    mockRevokeInvitation.mockClear();
    mockRevokeInvitation.mockResolvedValue(undefined);
  });

  test('revokes invitation and returns 204 for owner', async () => {
    const { req, res, next } = makeReqRes({
      recountTeamRole: 'owner',
      params: { invitationId: INVITE_ID }
    });
    await revokeInvitationController(
      req as Request,
      res as Response,
      next as NextFunction
    );
    expect(mockRevokeInvitation).toHaveBeenCalledWith(INVITE_ID, 'team-1');
    expect(res.sendStatus).toHaveBeenCalledWith(204);
    expect(next).not.toHaveBeenCalled();
  });

  test('revokes invitation for admin', async () => {
    const { req, res, next } = makeReqRes({
      recountTeamRole: 'admin',
      params: { invitationId: INVITE_ID }
    });
    await revokeInvitationController(
      req as Request,
      res as Response,
      next as NextFunction
    );
    expect(mockRevokeInvitation).toHaveBeenCalledWith(INVITE_ID, 'team-1');
    expect(res.sendStatus).toHaveBeenCalledWith(204);
  });

  test('calls next with Forbidden for non-owner/admin', async () => {
    const { req, res, next } = makeReqRes({
      recountTeamRole: 'member',
      params: { invitationId: INVITE_ID }
    });
    await revokeInvitationController(
      req as Request,
      res as Response,
      next as NextFunction
    );
    expect(next).toHaveBeenCalledWith(expect.any(ApiError));
    const err = (next as ReturnType<typeof vi.fn>).mock.calls[0][0] as ApiError;
    expect(err.name).toBe('Forbidden');
    expect(mockRevokeInvitation).not.toHaveBeenCalled();
  });

  test('rejects non-uuid invitationId', async () => {
    const { req, res, next } = makeReqRes({
      recountTeamRole: 'owner',
      params: { invitationId: 'not-a-uuid' }
    });
    await revokeInvitationController(
      req as Request,
      res as Response,
      next as NextFunction
    );
    expect(next).toHaveBeenCalled();
    expect(mockRevokeInvitation).not.toHaveBeenCalled();
  });

  test('calls next on service error', async () => {
    mockRevokeInvitation.mockRejectedValue(new Error('db error'));
    const { req, res, next } = makeReqRes({
      recountTeamRole: 'owner',
      params: { invitationId: INVITE_ID }
    });
    await revokeInvitationController(
      req as Request,
      res as Response,
      next as NextFunction
    );
    expect(next).toHaveBeenCalledWith(expect.any(Error));
  });
});

describe('inviteMemberController', () => {
  beforeEach(() => {
    mockGetPendingInvitation.mockClear();
    mockGetPendingInvitation.mockResolvedValue(null);
    mockInviteToTeam.mockClear();
    mockInviteToTeam.mockResolvedValue({ id: 'inv-1' } as unknown as Awaited<
      ReturnType<typeof mockInviteToTeam>
    >);
    mockGetTeamPlan.mockClear();
    mockGetTeamPlan.mockResolvedValue('all');
    mockCountMembersForTeam.mockClear();
    mockCountMembersForTeam.mockResolvedValue(1);
  });

  test('invites member and returns 201 for owner', async () => {
    const { req, res, next } = makeReqRes({
      recountTeamRole: 'owner',
      body: { email: 'bob@example.com', role: 'developer' }
    });
    await inviteMemberController(
      req as Request,
      res as Response,
      next as NextFunction
    );
    expect(mockGetPendingInvitation).toHaveBeenCalledWith(
      'team-1',
      'bob@example.com'
    );
    expect(mockInviteToTeam).toHaveBeenCalledWith({
      teamId: 'team-1',
      teamName: 'My Team',
      email: 'bob@example.com',
      role: 'developer',
      invitedById: user.id,
      inviterName: `${user.firstName} ${user.lastName}`
    });
    expect(res.status).toHaveBeenCalledWith(201);
    expect(next).not.toHaveBeenCalled();
  });

  test('defaults role to member', async () => {
    const { req, res, next } = makeReqRes({
      recountTeamRole: 'owner',
      body: { email: 'bob@example.com' }
    });
    await inviteMemberController(
      req as Request,
      res as Response,
      next as NextFunction
    );
    expect(mockInviteToTeam).toHaveBeenCalledWith(
      expect.objectContaining({ role: 'member' })
    );
  });

  test('invites member for admin', async () => {
    const { req, res, next } = makeReqRes({
      recountTeamRole: 'admin',
      body: { email: 'bob@example.com' }
    });
    await inviteMemberController(
      req as Request,
      res as Response,
      next as NextFunction
    );
    expect(mockInviteToTeam).toHaveBeenCalled();
  });

  test('calls next with Forbidden for non-owner/admin', async () => {
    const { req, res, next } = makeReqRes({
      recountTeamRole: 'member',
      body: { email: 'bob@example.com' }
    });
    await inviteMemberController(
      req as Request,
      res as Response,
      next as NextFunction
    );
    expect(next).toHaveBeenCalledWith(expect.any(ApiError));
    const err = (next as ReturnType<typeof vi.fn>).mock.calls[0][0] as ApiError;
    expect(err.name).toBe('Forbidden');
    expect(mockInviteToTeam).not.toHaveBeenCalled();
  });

  test('returns Forbidden when member limit reached', async () => {
    mockGetTeamPlan.mockResolvedValue('none');
    mockCountMembersForTeam.mockResolvedValue(2);
    const { req, res, next } = makeReqRes({
      recountTeamRole: 'owner',
      body: { email: 'bob@example.com' }
    });
    await inviteMemberController(
      req as Request,
      res as Response,
      next as NextFunction
    );
    expect(next).toHaveBeenCalledWith(expect.any(ApiError));
    const err = (next as ReturnType<typeof vi.fn>).mock.calls[0][0] as ApiError;
    expect(err.name).toBe('Forbidden');
    expect(mockInviteToTeam).not.toHaveBeenCalled();
  });

  test('calls next with Conflict when pending invitation exists', async () => {
    mockGetPendingInvitation.mockResolvedValue({
      id: 'inv-existing'
    } as unknown as Awaited<ReturnType<typeof mockGetPendingInvitation>>);
    const { req, res, next } = makeReqRes({
      recountTeamRole: 'owner',
      body: { email: 'bob@example.com' }
    });
    await inviteMemberController(
      req as Request,
      res as Response,
      next as NextFunction
    );
    expect(next).toHaveBeenCalledWith(expect.any(ApiError));
    const err = (next as ReturnType<typeof vi.fn>).mock.calls[0][0] as ApiError;
    expect(err.name).toBe('Conflict');
    expect(mockInviteToTeam).not.toHaveBeenCalled();
  });

  test('rejects invalid email', async () => {
    const { req, res, next } = makeReqRes({
      recountTeamRole: 'owner',
      body: { email: 'not-an-email' }
    });
    await inviteMemberController(
      req as Request,
      res as Response,
      next as NextFunction
    );
    expect(next).toHaveBeenCalled();
    expect(mockInviteToTeam).not.toHaveBeenCalled();
  });

  test('rejects invalid role', async () => {
    const { req, res, next } = makeReqRes({
      recountTeamRole: 'owner',
      body: { email: 'bob@example.com', role: 'superadmin' }
    });
    await inviteMemberController(
      req as Request,
      res as Response,
      next as NextFunction
    );
    expect(next).toHaveBeenCalled();
    expect(mockInviteToTeam).not.toHaveBeenCalled();
  });

  test('calls next on service error', async () => {
    mockInviteToTeam.mockRejectedValue(new Error('db error'));
    const { req, res, next } = makeReqRes({
      recountTeamRole: 'owner',
      body: { email: 'bob@example.com' }
    });
    await inviteMemberController(
      req as Request,
      res as Response,
      next as NextFunction
    );
    expect(next).toHaveBeenCalledWith(expect.any(Error));
  });
});

describe('updateMemberController', () => {
  beforeEach(() => {
    mockGetMemberForTeam.mockClear();
    mockGetMemberForTeam.mockResolvedValue({ id: 'tm-1', role: 'member' });
    mockTransferOwnership.mockClear();
    mockTransferOwnership.mockResolvedValue(undefined);
    mockUpdateMemberRole.mockClear();
    mockUpdateMemberRole.mockResolvedValue(undefined);
    mockGetTeamPlan.mockClear();
    mockGetTeamPlan.mockResolvedValue('all');
    mockBeforeTransfer.mockClear();
    mockBeforeTransfer.mockResolvedValue(undefined);
    mockAfterTransfer.mockClear();
    mockAfterTransfer.mockResolvedValue(undefined);
  });

  test('transfers ownership and returns 204 when role is owner', async () => {
    const { req, res, next } = makeReqRes({
      recountTeamRole: 'owner',
      params: { userId: MEMBER_ID },
      body: { role: 'owner' }
    });
    await updateMemberController(
      req as Request,
      res as Response,
      next as NextFunction
    );
    expect(mockTransferOwnership).toHaveBeenCalledWith(
      'team-1',
      MEMBER_ID,
      OWNER_ID
    );
    expect(mockBeforeTransfer).toHaveBeenCalledWith(
      expect.objectContaining({ id: 'team-1' }),
      MEMBER_ID
    );
    expect(mockAfterTransfer).toHaveBeenCalledWith(
      expect.objectContaining({ id: 'team-1', owner: MEMBER_ID }),
      MEMBER_ID
    );
    expect(res.sendStatus).toHaveBeenCalledWith(204);
    expect(next).not.toHaveBeenCalled();
  });

  test("still returns 204 when a plugin's work after the transfer fails", async () => {
    mockAfterTransfer.mockRejectedValue(new Error('plugin unavailable'));
    const { req, res, next } = makeReqRes({
      recountTeamRole: 'owner',
      params: { userId: MEMBER_ID },
      body: { role: 'owner' }
    });
    await updateMemberController(
      req as Request,
      res as Response,
      next as NextFunction
    );
    expect(res.sendStatus).toHaveBeenCalledWith(204);
    expect(next).not.toHaveBeenCalled();
  });

  test('calls next with Forbidden when non-owner tries to transfer ownership', async () => {
    const { req, res, next } = makeReqRes({
      recountTeamRole: 'admin',
      params: { userId: MEMBER_ID },
      body: { role: 'owner' }
    });
    await updateMemberController(
      req as Request,
      res as Response,
      next as NextFunction
    );
    const err = (next as ReturnType<typeof vi.fn>).mock.calls[0][0] as ApiError;
    expect(err.name).toBe('Forbidden');
    expect(mockTransferOwnership).not.toHaveBeenCalled();
  });

  test('calls next with BadRequest when owner tries to promote themselves', async () => {
    const { req, res, next } = makeReqRes({
      recountTeamRole: 'owner',
      params: { userId: OWNER_ID },
      body: { role: 'owner' }
    });
    await updateMemberController(
      req as Request,
      res as Response,
      next as NextFunction
    );
    const err = (next as ReturnType<typeof vi.fn>).mock.calls[0][0] as ApiError;
    expect(err.name).toBe('BadRequest');
    expect(mockTransferOwnership).not.toHaveBeenCalled();
  });

  test('calls next with NotFound when promotion target is not a team member', async () => {
    mockGetMemberForTeam.mockResolvedValue(undefined);
    const { req, res, next } = makeReqRes({
      recountTeamRole: 'owner',
      params: { userId: MEMBER_ID },
      body: { role: 'owner' }
    });
    await updateMemberController(
      req as Request,
      res as Response,
      next as NextFunction
    );
    const err = (next as ReturnType<typeof vi.fn>).mock.calls[0][0] as ApiError;
    expect(err.name).toBe('NotFound');
    expect(mockTransferOwnership).not.toHaveBeenCalled();
  });

  test('calls next with Forbidden when a plugin refuses the transfer', async () => {
    mockBeforeTransfer.mockRejectedValue(
      new ApiError('Forbidden', 'They own a free team')
    );
    const { req, res, next } = makeReqRes({
      recountTeamRole: 'owner',
      params: { userId: MEMBER_ID },
      body: { role: 'owner' }
    });
    await updateMemberController(
      req as Request,
      res as Response,
      next as NextFunction
    );
    const err = (next as ReturnType<typeof vi.fn>).mock.calls[0][0] as ApiError;
    expect(err.name).toBe('Forbidden');
    expect(mockTransferOwnership).not.toHaveBeenCalled();
  });

  test('updates role and returns 204 for non-owner role changes', async () => {
    const { req, res, next } = makeReqRes({
      recountTeamRole: 'owner',
      params: { userId: MEMBER_ID },
      body: { role: 'admin' }
    });
    await updateMemberController(
      req as Request,
      res as Response,
      next as NextFunction
    );
    expect(mockUpdateMemberRole).toHaveBeenCalledWith(
      'team-1',
      MEMBER_ID,
      'admin'
    );
    expect(res.sendStatus).toHaveBeenCalledWith(204);
    expect(next).not.toHaveBeenCalled();
  });

  test('allows admin to change member roles', async () => {
    const { req, res, next } = makeReqRes({
      recountTeamRole: 'admin',
      params: { userId: MEMBER_ID },
      body: { role: 'developer' }
    });
    await updateMemberController(
      req as Request,
      res as Response,
      next as NextFunction
    );
    expect(mockUpdateMemberRole).toHaveBeenCalledWith(
      'team-1',
      MEMBER_ID,
      'developer'
    );
    expect(res.sendStatus).toHaveBeenCalledWith(204);
  });

  test('calls next with Forbidden when member tries to change roles', async () => {
    const { req, res, next } = makeReqRes({
      recountTeamRole: 'member',
      params: { userId: MEMBER_ID },
      body: { role: 'admin' }
    });
    await updateMemberController(
      req as Request,
      res as Response,
      next as NextFunction
    );
    const err = (next as ReturnType<typeof vi.fn>).mock.calls[0][0] as ApiError;
    expect(err.name).toBe('Forbidden');
    expect(mockUpdateMemberRole).not.toHaveBeenCalled();
  });

  test('calls next with BadRequest when trying to change owner role via non-owner path', async () => {
    const { req, res, next } = makeReqRes({
      recountTeamRole: 'owner',
      params: { userId: OWNER_ID },
      body: { role: 'admin' }
    });
    await updateMemberController(
      req as Request,
      res as Response,
      next as NextFunction
    );
    const err = (next as ReturnType<typeof vi.fn>).mock.calls[0][0] as ApiError;
    expect(err.name).toBe('BadRequest');
    expect(mockUpdateMemberRole).not.toHaveBeenCalled();
  });

  test('calls next with NotFound when role-update target is not a team member', async () => {
    mockGetMemberForTeam.mockResolvedValue(undefined);
    const { req, res, next } = makeReqRes({
      recountTeamRole: 'owner',
      params: { userId: MEMBER_ID },
      body: { role: 'admin' }
    });
    await updateMemberController(
      req as Request,
      res as Response,
      next as NextFunction
    );
    const err = (next as ReturnType<typeof vi.fn>).mock.calls[0][0] as ApiError;
    expect(err.name).toBe('NotFound');
    expect(mockUpdateMemberRole).not.toHaveBeenCalled();
  });

  test('rejects invalid role', async () => {
    const { req, res, next } = makeReqRes({
      recountTeamRole: 'owner',
      params: { userId: MEMBER_ID },
      body: { role: 'superadmin' }
    });
    await updateMemberController(
      req as Request,
      res as Response,
      next as NextFunction
    );
    expect(next).toHaveBeenCalled();
    expect(mockTransferOwnership).not.toHaveBeenCalled();
    expect(mockUpdateMemberRole).not.toHaveBeenCalled();
  });

  test('calls next on service error', async () => {
    mockTransferOwnership.mockRejectedValue(new Error('db error'));
    const { req, res, next } = makeReqRes({
      recountTeamRole: 'owner',
      params: { userId: MEMBER_ID },
      body: { role: 'owner' }
    });
    await updateMemberController(
      req as Request,
      res as Response,
      next as NextFunction
    );
    expect(next).toHaveBeenCalledWith(expect.any(Error));
  });
});
