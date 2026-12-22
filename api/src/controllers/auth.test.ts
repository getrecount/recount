// Services are stubbed.

import { beforeEach, describe, expect, test, vi } from 'vitest';
import type { NextFunction, Request, Response } from 'express';

const auth = vi.hoisted(() => ({
  requestCode: vi.fn(),
  verifyCode: vi.fn(),
  deleteSession: vi.fn()
}));
vi.mock('@/services/auth', () => auth);

const session = vi.hoisted(() => ({
  setSessionCookie: vi.fn(),
  clearSessionCookie: vi.fn(),
  readSessionCookie: vi.fn(),
  setDeviceCookie: vi.fn(),
  getDeviceToken: vi.fn(async () => null as string | null)
}));
vi.mock('@/services/session', () => session);

const users = vi.hoisted(() => ({
  deleteUser: vi.fn(),
  getDeleteEligibility: vi.fn(),
  updateUser: vi.fn()
}));
vi.mock('@/services/users', () => users);

const { requestCodeController, signOutController, verifyCodeController } =
  await import('./auth');
const { deleteAccountController } = await import('./users');

const ATTEMPT = '7f0c1a52-3f0e-4d7e-9a43-2f6f1f4f8a11';
const user = { id: 'user-1', email: 'jordan@example.com' };

function call(body: unknown, headers: Record<string, string> = {}) {
  const req = {
    body,
    ip: '203.0.113.7',
    get: (name: string) => headers[name.toLowerCase()]
  } as unknown as Request;
  const res = { json: vi.fn(), sendStatus: vi.fn() };
  const next = vi.fn();
  return {
    req,
    res: res as unknown as Response & typeof res,
    next: next as unknown as NextFunction & typeof next
  };
}

beforeEach(() => {
  vi.clearAllMocks();
});

describe('asking for a code', () => {
  test('passes on where it was asked from, and answers with the attempt', async () => {
    auth.requestCode.mockResolvedValue({ attemptId: ATTEMPT });
    const { req, res, next } = call(
      { email: 'jordan@example.com', portalSlug: 'client' },
      { origin: 'https://northwind.recount.example.org' }
    );
    await requestCodeController(req, res, next);
    expect(auth.requestCode).toHaveBeenCalledWith('jordan@example.com', {
      origin: 'https://northwind.recount.example.org',
      portalSlug: 'client',
      deviceToken: null
    });
    expect(res.json).toHaveBeenCalledWith(
      expect.objectContaining({ data: { attemptId: ATTEMPT } })
    );
  });

  test("passes on the browser's trusted device token", async () => {
    session.getDeviceToken.mockResolvedValueOnce('dev');
    auth.requestCode.mockResolvedValue({ attemptId: ATTEMPT });
    const { req, res, next } = call({ email: 'jordan@example.com' });
    await requestCodeController(req, res, next);
    expect(auth.requestCode).toHaveBeenCalledWith(
      'jordan@example.com',
      expect.objectContaining({ deviceToken: 'dev' })
    );
  });

  test("refuses what isn't an email address", async () => {
    const { req, res, next } = call({ email: 'not-an-email' });
    await requestCodeController(req, res, next);
    expect(auth.requestCode).not.toHaveBeenCalled();
    expect(next).toHaveBeenCalledWith(expect.any(Error));
  });
});

describe('typing a code back', () => {
  test('sets the session and device cookies, and says who for the request log', async () => {
    const expires = new Date('2026-11-17T00:00:00Z');
    const deviceExpires = new Date('2027-11-10T00:00:00Z');
    session.getDeviceToken.mockResolvedValueOnce('old-dev');
    auth.verifyCode.mockResolvedValue({
      status: 'signed_in',
      user,
      token: 'tok',
      expires,
      device: { token: 'dev', expires: deviceExpires }
    });
    const { req, res, next } = call(
      { attemptId: ATTEMPT, code: '123456' },
      { 'user-agent': 'Browser' }
    );
    await verifyCodeController(req, res, next);
    expect(auth.verifyCode).toHaveBeenCalledWith({
      attemptId: ATTEMPT,
      code: '123456',
      userAgent: 'Browser',
      ip: '203.0.113.7',
      deviceToken: 'old-dev'
    });
    expect(session.setSessionCookie).toHaveBeenCalledWith(
      req,
      res,
      'tok',
      expires
    );
    expect(session.setDeviceCookie).toHaveBeenCalledWith(
      req,
      res,
      'dev',
      deviceExpires
    );
    expect(req.recountUser).toBe(user);
    expect(JSON.stringify(res.json.mock.calls)).not.toContain('tok');
    expect(JSON.stringify(res.json.mock.calls)).not.toContain('dev');
  });

  test('sets no cookie when a name is still needed', async () => {
    auth.verifyCode.mockResolvedValue({ status: 'profile_required' });
    const { req, res, next } = call({ attemptId: ATTEMPT, code: '123456' });
    await verifyCodeController(req, res, next);
    expect(session.setSessionCookie).not.toHaveBeenCalled();
    expect(session.setDeviceCookie).not.toHaveBeenCalled();
    expect(res.json).toHaveBeenCalledWith(
      expect.objectContaining({ data: { status: 'profile_required' } })
    );
  });

  test("refuses a code that isn't six digits without checking it", async () => {
    const { req, res, next } = call({ attemptId: ATTEMPT, code: '12345a' });
    await verifyCodeController(req, res, next);
    expect(auth.verifyCode).not.toHaveBeenCalled();
    expect(next).toHaveBeenCalledWith(expect.any(Error));
  });
});

describe('signing out', () => {
  test('ends the session and clears the cookie', async () => {
    session.readSessionCookie.mockReturnValue('tok');
    const { req, res, next } = call({});
    await signOutController(req, res, next);
    expect(auth.deleteSession).toHaveBeenCalledWith('tok');
    expect(session.clearSessionCookie).toHaveBeenCalledWith(req, res);
    expect(res.sendStatus).toHaveBeenCalledWith(204);
  });

  test('clears the cookie even with no session to end', async () => {
    session.readSessionCookie.mockReturnValue(null);
    const { req, res, next } = call({});
    await signOutController(req, res, next);
    expect(auth.deleteSession).not.toHaveBeenCalled();
    expect(session.clearSessionCookie).toHaveBeenCalledWith(req, res);
  });
});

describe('deleting an account', () => {
  test('clears the session cookie that went with it', async () => {
    const { req, res, next } = call({});
    req.recountUser = user as never;
    await deleteAccountController(req, res, next);
    expect(users.deleteUser).toHaveBeenCalledWith('user-1', false);
    expect(session.clearSessionCookie).toHaveBeenCalledWith(req, res);
    expect(res.sendStatus).toHaveBeenCalledWith(204);
  });

  test("leaves the cookie when the account couldn't be deleted", async () => {
    users.deleteUser.mockRejectedValue(new Error('still owns a team'));
    const { req, res, next } = call({});
    req.recountUser = user as never;
    await deleteAccountController(req, res, next);
    expect(session.clearSessionCookie).not.toHaveBeenCalled();
    expect(next).toHaveBeenCalledWith(expect.any(Error));
  });
});
