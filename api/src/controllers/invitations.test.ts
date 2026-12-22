import { describe, test, expect, vi, beforeEach } from 'vitest';
import type { NextFunction, Request, Response } from 'express';

import ApiError from '@/ApiError';

const mockGetPendingInvitationsForEmail = vi.hoisted(() =>
  vi.fn<() => Promise<unknown[]>>(async () => [])
);
const mockGetInvitationByToken = vi.hoisted(() =>
  vi.fn<() => Promise<unknown>>(async () => null)
);
const mockAcceptInvitation = vi.hoisted(() =>
  vi.fn(async (): Promise<{ ok: true } | { ok: false; reason: string }> => ({
    ok: true
  }))
);
const mockDeclineInvitation = vi.hoisted(() =>
  vi.fn(async (): Promise<{ ok: true } | { ok: false; reason: string }> => ({
    ok: true
  }))
);

vi.mock('@/services/invitations', () => ({
  getPendingInvitationsForEmail: mockGetPendingInvitationsForEmail,
  getInvitationByToken: mockGetInvitationByToken,
  acceptInvitation: mockAcceptInvitation,
  declineInvitation: mockDeclineInvitation
}));

const {
  listForUserController,
  getByTokenController,
  acceptController,
  declineController
} = await import('./invitations');

const user = { id: 'user-1', email: 'user@example.com' };
const invitation = {
  id: 'inv-1',
  token: 'abc123',
  email: user.email,
  teamName: 'My Team',
  inviterName: 'Alice'
};

function makeReqRes(overrides: Partial<Request> = {}) {
  const res = {
    json: vi.fn(),
    status: vi.fn(function (this: unknown) {
      return this;
    })
  } as unknown as Partial<Response>;
  const next: ReturnType<typeof vi.fn> = vi.fn();
  const req: Partial<Request> = {
    recountUser: user as Request['recountUser'],
    params: {},
    body: {},
    ...overrides
  };
  return { req, res, next };
}

describe('listForUserController', () => {
  beforeEach(() => {
    mockGetPendingInvitationsForEmail.mockClear();
    mockGetPendingInvitationsForEmail.mockResolvedValue([]);
  });

  test('returns pending invitations for user', async () => {
    mockGetPendingInvitationsForEmail.mockResolvedValue([invitation]);
    const { req, res, next } = makeReqRes();
    await listForUserController(
      req as Request,
      res as Response,
      next as NextFunction
    );
    expect(mockGetPendingInvitationsForEmail).toHaveBeenCalledWith(user.email);
    expect(res.json).toHaveBeenCalledWith({ data: [invitation] });
    expect(next).not.toHaveBeenCalled();
  });

  test('calls next on service error', async () => {
    mockGetPendingInvitationsForEmail.mockRejectedValue(new Error('db error'));
    const { req, res, next } = makeReqRes();
    await listForUserController(
      req as Request,
      res as Response,
      next as NextFunction
    );
    expect(next).toHaveBeenCalledWith(expect.any(Error));
  });
});

describe('getByTokenController', () => {
  beforeEach(() => {
    mockGetInvitationByToken.mockClear();
    mockGetInvitationByToken.mockResolvedValue(invitation);
  });

  test('returns invitation by token', async () => {
    const { req, res, next } = makeReqRes({ params: { token: 'abc123' } });
    await getByTokenController(
      req as Request,
      res as Response,
      next as NextFunction
    );
    expect(mockGetInvitationByToken).toHaveBeenCalledWith('abc123');
    expect(res.json).toHaveBeenCalledWith({ data: invitation });
    expect(next).not.toHaveBeenCalled();
  });

  test('calls next with NotFound ApiError when invitation missing', async () => {
    mockGetInvitationByToken.mockResolvedValue(null);
    const { req, res, next } = makeReqRes({ params: { token: 'missing' } });
    await getByTokenController(
      req as Request,
      res as Response,
      next as NextFunction
    );
    expect(next).toHaveBeenCalledWith(expect.any(ApiError));
    const err = (next as ReturnType<typeof vi.fn>).mock.calls[0][0] as ApiError;
    expect(err.name).toBe('NotFound');
  });

  test('calls next on service error', async () => {
    mockGetInvitationByToken.mockRejectedValue(new Error('db error'));
    const { req, res, next } = makeReqRes({ params: { token: 'abc123' } });
    await getByTokenController(
      req as Request,
      res as Response,
      next as NextFunction
    );
    expect(next).toHaveBeenCalledWith(expect.any(Error));
  });
});

describe('acceptController', () => {
  beforeEach(() => {
    mockAcceptInvitation.mockClear();
    mockAcceptInvitation.mockResolvedValue({ ok: true });
  });

  test('accepts invitation and returns accepted true', async () => {
    const { req, res, next } = makeReqRes({ params: { token: 'abc123' } });
    await acceptController(
      req as Request,
      res as Response,
      next as NextFunction
    );
    expect(mockAcceptInvitation).toHaveBeenCalledWith(
      'abc123',
      user.id,
      user.email
    );
    expect(res.json).toHaveBeenCalledWith({ data: { accepted: true } });
    expect(next).not.toHaveBeenCalled();
  });

  test('calls next with BadRequest ApiError when service returns not ok', async () => {
    mockAcceptInvitation.mockResolvedValue({
      ok: false,
      reason: 'Invitation has expired'
    });
    const { req, res, next } = makeReqRes({ params: { token: 'abc123' } });
    await acceptController(
      req as Request,
      res as Response,
      next as NextFunction
    );
    expect(next).toHaveBeenCalledWith(expect.any(ApiError));
    const err = (next as ReturnType<typeof vi.fn>).mock.calls[0][0] as ApiError;
    expect(err.name).toBe('BadRequest');
    expect(err.message).toBe('Invitation has expired');
  });

  test('calls next on service error', async () => {
    mockAcceptInvitation.mockRejectedValue(new Error('db error'));
    const { req, res, next } = makeReqRes({ params: { token: 'abc123' } });
    await acceptController(
      req as Request,
      res as Response,
      next as NextFunction
    );
    expect(next).toHaveBeenCalledWith(expect.any(Error));
  });
});

describe('declineController', () => {
  beforeEach(() => {
    mockDeclineInvitation.mockClear();
    mockDeclineInvitation.mockResolvedValue({ ok: true });
  });

  test('declines invitation and returns declined true', async () => {
    const { req, res, next } = makeReqRes({ params: { token: 'abc123' } });
    await declineController(
      req as Request,
      res as Response,
      next as NextFunction
    );
    expect(mockDeclineInvitation).toHaveBeenCalledWith('abc123', user.email);
    expect(res.json).toHaveBeenCalledWith({ data: { declined: true } });
    expect(next).not.toHaveBeenCalled();
  });

  test('calls next with BadRequest ApiError when service returns not ok', async () => {
    mockDeclineInvitation.mockResolvedValue({
      ok: false,
      reason: 'Invitation not found'
    });
    const { req, res, next } = makeReqRes({ params: { token: 'abc123' } });
    await declineController(
      req as Request,
      res as Response,
      next as NextFunction
    );
    expect(next).toHaveBeenCalledWith(expect.any(ApiError));
    const err = (next as ReturnType<typeof vi.fn>).mock.calls[0][0] as ApiError;
    expect(err.name).toBe('BadRequest');
    expect(err.message).toBe('Invitation not found');
  });

  test('calls next on service error', async () => {
    mockDeclineInvitation.mockRejectedValue(new Error('db error'));
    const { req, res, next } = makeReqRes({ params: { token: 'abc123' } });
    await declineController(
      req as Request,
      res as Response,
      next as NextFunction
    );
    expect(next).toHaveBeenCalledWith(expect.any(Error));
  });
});
