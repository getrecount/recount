import { describe, test, expect, vi, beforeEach, afterEach } from 'vitest';
import type { NextFunction, Request, Response } from 'express';

import ApiError from '@/ApiError';
import { setPlugins } from '@/plugins';

// Production's portal links: without it they're local development's.
vi.stubEnv('DASHBOARD_URL', 'https://app.recount.example.org');

const mockCreateProjectInvitation = vi.hoisted(() =>
  vi.fn(async () => ({ id: 'inv-1', token: 'tok_abc' }))
);
const mockGetProjectInvitations = vi.hoisted(() =>
  vi.fn(async () => [] as unknown[])
);
const mockGetProjectInvitationByToken = vi.hoisted(() =>
  vi.fn(async () => null as unknown)
);
const mockAcceptProjectInvitation = vi.hoisted(() =>
  vi.fn(async (): Promise<{ ok: true } | { ok: false; reason: string }> => ({
    ok: true
  }))
);
const mockDeclineProjectInvitation = vi.hoisted(() =>
  vi.fn(async (): Promise<{ ok: true } | { ok: false; reason: string }> => ({
    ok: true
  }))
);
const mockRevokeProjectInvitation = vi.hoisted(() =>
  vi.fn(async () => undefined)
);
const mockSendProjectInviteEmail = vi.hoisted(() =>
  vi.fn(async () => undefined)
);
const mockGetPortal = vi.hoisted(() =>
  vi.fn(async () => ({ id: 'portal-1', name: 'Acme Auditors' }) as unknown)
);

vi.mock('@/services/projectInvitations', () => ({
  createProjectInvitation: mockCreateProjectInvitation,
  getProjectInvitations: mockGetProjectInvitations,
  getProjectInvitationByToken: mockGetProjectInvitationByToken,
  acceptProjectInvitation: mockAcceptProjectInvitation,
  declineProjectInvitation: mockDeclineProjectInvitation,
  revokeProjectInvitation: mockRevokeProjectInvitation
}));
vi.mock('@/services/portalMembers', () => ({}));
vi.mock('@/services/portals', () => ({
  getPortal: mockGetPortal
}));
vi.mock('@/services/email', () => ({
  sendProjectInviteEmail: mockSendProjectInviteEmail
}));

const {
  createProjectInvitationController,
  listProjectInvitationsController,
  revokeProjectInvitationController,
  getProjectInvitationByTokenController,
  acceptProjectInvitationController,
  declineProjectInvitationController
} = await import('./projectInvitations');

const user = {
  id: 'user-1',
  email: 'user@example.com',
  firstName: 'Alice',
  lastName: 'Smith'
};
const project = { id: 'proj-1', slug: 'my-proj', name: 'My Project' };
const team = { id: 'team-1', slug: 'my-team' };

const validPortalId = '00000000-0000-4000-8000-000000000005';

const enrichedInvitation = {
  id: 'inv-1',
  project: 'proj-1',
  email: 'guest@test.com',
  token: 'tok_abc',
  invitedBy: 'user-1',
  portal: validPortalId,
  dateCreated: new Date('2024-01-01'),
  dateExpires: new Date(Date.now() + 7 * 24 * 60 * 60 * 1000),
  projectName: 'My Project',
  projectSlug: 'my-proj',
  teamSlug: 'my-team',
  inviterName: 'Alice Smith',
  portalName: 'Acme Auditors',
  portalSlug: 'acme-auditors',
  portalDescription: null,
  portalBranding: null
};

function makeReqRes(overrides: Partial<Request> = {}) {
  const res = {
    json: vi.fn(),
    status: vi.fn(function (this: unknown) {
      return this;
    })
  } as unknown as Response;
  const next = vi.fn() as unknown as NextFunction;
  const req: Partial<Request> = {
    recountUser: user as Request['recountUser'],
    recountProject: project as Request['recountProject'],
    recountTeam: team as Request['recountTeam'],
    params: { portalId: validPortalId },
    body: {},
    ...overrides
  };
  return { req: req as Request, res, next };
}

describe('createProjectInvitationController', () => {
  beforeEach(() => {
    mockCreateProjectInvitation.mockClear();
    mockSendProjectInviteEmail.mockClear();
    mockGetPortal.mockClear();
    mockGetPortal.mockResolvedValue({
      id: validPortalId,
      name: 'Acme Auditors',
      slug: 'acme-auditors'
    });
  });

  test('returns 403 for developer role', async () => {
    const { req, res, next } = makeReqRes({
      recountTeamRole: 'developer',
      body: { email: 'guest@test.com', portalId: validPortalId }
    });
    await createProjectInvitationController(req, res, next);
    const err = (next as ReturnType<typeof vi.fn>).mock.calls[0][0] as ApiError;
    expect(err.name).toBe('Forbidden');
  });

  test('returns 400 when inviting self', async () => {
    const { req, res, next } = makeReqRes({
      recountTeamRole: 'owner',
      body: { email: user.email, portalId: validPortalId }
    });
    await createProjectInvitationController(req, res, next);
    const err = (next as ReturnType<typeof vi.fn>).mock.calls[0][0] as ApiError;
    expect(err.name).toBe('BadRequest');
  });

  test('returns 404 when portal not found', async () => {
    mockGetPortal.mockResolvedValueOnce(null);
    const { req, res, next } = makeReqRes({
      recountTeamRole: 'owner',
      body: { email: 'guest@test.com', portalId: validPortalId }
    });
    await createProjectInvitationController(req, res, next);
    const err = (next as ReturnType<typeof vi.fn>).mock.calls[0][0] as ApiError;
    expect(err.name).toBe('NotFound');
    expect(mockCreateProjectInvitation).not.toHaveBeenCalled();
  });

  test('creates invitation and sends email for owner', async () => {
    const inv = { id: 'inv-1', token: 'tok_abc' };
    mockCreateProjectInvitation.mockResolvedValueOnce(inv);
    const { req, res, next } = makeReqRes({
      recountTeamRole: 'owner',
      body: { email: 'guest@test.com', portalId: validPortalId }
    });
    await createProjectInvitationController(req, res, next);
    expect(mockGetPortal).toHaveBeenCalledWith(validPortalId, team.id);
    expect(mockCreateProjectInvitation).toHaveBeenCalledWith({
      email: 'guest@test.com',
      invitedById: user.id,
      portalId: validPortalId
    });
    expect(mockSendProjectInviteEmail).toHaveBeenCalledWith(
      expect.objectContaining({
        email: 'guest@test.com',
        portalName: 'Acme Auditors',
        inviteUrl:
          'https://my-team.recount.example.org/acme-auditors/-/invite/tok_abc'
      })
    );
    expect(res.status as ReturnType<typeof vi.fn>).toHaveBeenCalledWith(201);
    expect(next).not.toHaveBeenCalled();
  });

  test('calls next with validation error when portalId is not a uuid', async () => {
    const { req, res, next } = makeReqRes({
      recountTeamRole: 'owner',
      params: { portalId: 'not-a-uuid' },
      body: { email: 'guest@test.com' }
    });
    await createProjectInvitationController(req, res, next);
    expect(next).toHaveBeenCalledWith(expect.any(Error));
    expect(mockCreateProjectInvitation).not.toHaveBeenCalled();
  });

  test('calls next on service error', async () => {
    mockCreateProjectInvitation.mockRejectedValueOnce(new Error('db error'));
    const { req, res, next } = makeReqRes({
      recountTeamRole: 'owner',
      body: { email: 'guest@test.com', portalId: validPortalId }
    });
    await createProjectInvitationController(req, res, next);
    expect(next).toHaveBeenCalledWith(expect.any(Error));
  });
});

describe('listProjectInvitationsController', () => {
  beforeEach(() => {
    mockGetProjectInvitations.mockClear();
    mockGetProjectInvitations.mockResolvedValue([]);
  });

  test('returns 403 for developer role', async () => {
    const { req, res, next } = makeReqRes({ recountTeamRole: 'developer' });
    await listProjectInvitationsController(req, res, next);
    const err = (next as ReturnType<typeof vi.fn>).mock.calls[0][0] as ApiError;
    expect(err.name).toBe('Forbidden');
  });

  test('returns invitations for admin', async () => {
    mockGetProjectInvitations.mockResolvedValueOnce([enrichedInvitation]);
    const { req, res, next } = makeReqRes({ recountTeamRole: 'admin' });
    await listProjectInvitationsController(req, res, next);
    expect(mockGetProjectInvitations).toHaveBeenCalledWith(validPortalId);
    expect(res.json).toHaveBeenCalledWith({ data: [enrichedInvitation] });
    expect(next).not.toHaveBeenCalled();
  });
});

describe('revokeProjectInvitationController', () => {
  const validInvId = '00000000-0000-4000-8000-000000000002';

  beforeEach(() => {
    mockRevokeProjectInvitation.mockClear();
  });

  test('returns 403 for developer', async () => {
    const { req, res, next } = makeReqRes({
      recountTeamRole: 'developer',
      params: { invitationId: validInvId }
    });
    await revokeProjectInvitationController(req, res, next);
    const err = (next as ReturnType<typeof vi.fn>).mock.calls[0][0] as ApiError;
    expect(err.name).toBe('Forbidden');
  });

  test('revokes invitation for owner', async () => {
    const { req, res, next } = makeReqRes({
      recountTeamRole: 'owner',
      params: { portalId: validPortalId, invitationId: validInvId }
    });
    await revokeProjectInvitationController(req, res, next);
    expect(mockRevokeProjectInvitation).toHaveBeenCalledWith(
      validInvId,
      validPortalId
    );
    expect(res.json).toHaveBeenCalledWith({ data: null });
    expect(next).not.toHaveBeenCalled();
  });

  test('calls next with validation error for non-uuid', async () => {
    const { req, res, next } = makeReqRes({
      recountTeamRole: 'owner',
      params: { invitationId: 'bad-id' }
    });
    await revokeProjectInvitationController(req, res, next);
    expect(next).toHaveBeenCalledWith(expect.any(Error));
    expect(mockRevokeProjectInvitation).not.toHaveBeenCalled();
  });
});

describe('getProjectInvitationByTokenController', () => {
  beforeEach(() => {
    mockGetProjectInvitationByToken.mockClear();
  });

  test('returns 404 when invitation not found', async () => {
    mockGetProjectInvitationByToken.mockResolvedValueOnce(null);
    const { req, res, next } = makeReqRes({ params: { token: 'bad-token' } });
    await getProjectInvitationByTokenController(req, res, next);
    const err = (next as ReturnType<typeof vi.fn>).mock.calls[0][0] as ApiError;
    expect(err.name).toBe('NotFound');
  });

  test('returns invitation when found', async () => {
    mockGetProjectInvitationByToken.mockResolvedValueOnce(enrichedInvitation);
    const { req, res, next } = makeReqRes({ params: { token: 'tok_abc' } });
    await getProjectInvitationByTokenController(req, res, next);
    expect(mockGetProjectInvitationByToken).toHaveBeenCalledWith('tok_abc');
    expect(res.json).toHaveBeenCalledWith({
      data: {
        ...enrichedInvitation,
        inviteUrl:
          'https://my-team.recount.example.org/acme-auditors/-/invite/tok_abc'
      }
    });
    expect(next).not.toHaveBeenCalled();
  });

  test('returns 404 when the invitation has expired', async () => {
    mockGetProjectInvitationByToken.mockResolvedValueOnce({
      ...enrichedInvitation,
      dateExpires: new Date(Date.now() - 1000)
    });
    const { req, res, next } = makeReqRes({ params: { token: 'tok_abc' } });
    await getProjectInvitationByTokenController(req, res, next);
    const err = (next as ReturnType<typeof vi.fn>).mock.calls[0][0] as ApiError;
    expect(err.name).toBe('NotFound');
    expect(res.json).not.toHaveBeenCalled();
  });
});

describe('acceptProjectInvitationController', () => {
  beforeEach(() => {
    mockGetProjectInvitationByToken.mockClear();
    mockAcceptProjectInvitation.mockClear();
    mockGetProjectInvitationByToken.mockResolvedValue(enrichedInvitation);
    mockAcceptProjectInvitation.mockResolvedValue({ ok: true });
  });

  test('returns 404 when invitation token not found', async () => {
    mockGetProjectInvitationByToken.mockResolvedValueOnce(null);
    const { req, res, next } = makeReqRes({ params: { token: 'bad-token' } });
    await acceptProjectInvitationController(req, res, next);
    const err = (next as ReturnType<typeof vi.fn>).mock.calls[0][0] as ApiError;
    expect(err.name).toBe('NotFound');
    expect(mockAcceptProjectInvitation).not.toHaveBeenCalled();
  });

  test('passes invitation object (not token) to acceptProjectInvitation', async () => {
    const { req, res, next } = makeReqRes({ params: { token: 'tok_abc' } });
    await acceptProjectInvitationController(req, res, next);
    expect(mockAcceptProjectInvitation).toHaveBeenCalledWith(
      enrichedInvitation,
      user.id,
      user.email
    );
  });

  test('returns the slugs and where the portal is on success', async () => {
    const { req, res, next } = makeReqRes({ params: { token: 'tok_abc' } });
    await acceptProjectInvitationController(req, res, next);
    expect(res.json).toHaveBeenCalledWith({
      data: {
        teamSlug: 'my-team',
        portalSlug: 'acme-auditors',
        portalUrl: 'https://my-team.recount.example.org/acme-auditors'
      }
    });
    expect(next).not.toHaveBeenCalled();
  });

  describe('on a host a plugin gives', () => {
    beforeEach(() =>
      setPlugins([
        {
          name: 'domains',
          portalHosts: {
            teamForHostname: async () => null,
            hostnameForTeam: async (slug) =>
              slug === 'my-team' ? 'portals.my-team.com' : null
          }
        }
      ])
    );
    afterEach(() => setPlugins([]));

    test('sends them there', async () => {
      const { req, res, next } = makeReqRes({ params: { token: 'tok_abc' } });
      await acceptProjectInvitationController(req, res, next);
      expect(res.json).toHaveBeenCalledWith({
        data: expect.objectContaining({
          portalUrl: 'https://portals.my-team.com/acme-auditors'
        })
      });
    });
  });

  test('returns 400 when service returns not ok', async () => {
    mockAcceptProjectInvitation.mockResolvedValueOnce({
      ok: false,
      reason: 'Invitation has expired'
    });
    const { req, res, next } = makeReqRes({ params: { token: 'tok_abc' } });
    await acceptProjectInvitationController(req, res, next);
    const err = (next as ReturnType<typeof vi.fn>).mock.calls[0][0] as ApiError;
    expect(err.name).toBe('BadRequest');
    expect(err.message).toBe('Invitation has expired');
  });
});

describe('declineProjectInvitationController', () => {
  beforeEach(() => {
    mockDeclineProjectInvitation.mockClear();
    mockDeclineProjectInvitation.mockResolvedValue({ ok: true });
  });

  test('declines invitation and returns null', async () => {
    const { req, res, next } = makeReqRes({ params: { token: 'tok_abc' } });
    await declineProjectInvitationController(req, res, next);
    expect(mockDeclineProjectInvitation).toHaveBeenCalledWith(
      'tok_abc',
      user.email
    );
    expect(res.json).toHaveBeenCalledWith({ data: null });
    expect(next).not.toHaveBeenCalled();
  });

  test('returns 400 when service returns not ok', async () => {
    mockDeclineProjectInvitation.mockResolvedValueOnce({
      ok: false,
      reason: 'Invitation not found'
    });
    const { req, res, next } = makeReqRes({ params: { token: 'tok_abc' } });
    await declineProjectInvitationController(req, res, next);
    const err = (next as ReturnType<typeof vi.fn>).mock.calls[0][0] as ApiError;
    expect(err.name).toBe('BadRequest');
    expect(err.message).toBe('Invitation not found');
  });

  test('calls next on service error', async () => {
    mockDeclineProjectInvitation.mockRejectedValueOnce(new Error('db error'));
    const { req, res, next } = makeReqRes({ params: { token: 'tok_abc' } });
    await declineProjectInvitationController(req, res, next);
    expect(next).toHaveBeenCalledWith(expect.any(Error));
  });
});
