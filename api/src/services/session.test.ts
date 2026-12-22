// Who a request is from, going by our session cookie. And where the cookie
// is set for.
import { beforeEach, describe, expect, test, vi } from 'vitest';
import type { Request, Response } from 'express';

const findSession = vi.hoisted(() => vi.fn());
vi.mock('./auth', () => ({ findSession }));
const isAllowedOrigin = vi.hoisted(() =>
  vi.fn(async (origin: string) => origin.endsWith('.recount.example.org'))
);
vi.mock('./allowedOrigins', () => ({ isAllowedOrigin }));

vi.stubEnv('SESSION_COOKIE_NAME', 'recount_session');
vi.stubEnv('DEVICE_COOKIE_NAME', 'recount_device');
vi.stubEnv('PORTAL_ROOT_DOMAIN', 'recount.example.org');
const {
  clearSessionCookie,
  getDeviceToken,
  getSessionUser,
  readSessionCookie,
  setDeviceCookie,
  setSessionCookie
} = await import('./session');

const user = { id: 'user-1', email: 'jordan@example.com' };
const APP = 'https://app.recount.example.org';

function request(opts: {
  method?: string;
  cookie?: string;
  origin?: string;
  host?: string;
}) {
  const res = {
    headersSent: false,
    cookie: vi.fn(),
    clearCookie: vi.fn()
  };
  const headers: Record<string, string | undefined> = {
    cookie: opts.cookie,
    origin: opts.origin
  };
  const req = {
    method: opts.method ?? 'GET',
    headers,
    hostname: opts.host ?? 'api.recount.example.org',
    get: (name: string) => headers[name.toLowerCase()],
    res
  };
  return {
    req: req as unknown as Request,
    res: res as unknown as Response & typeof res
  };
}

beforeEach(() => {
  findSession.mockReset();
  findSession.mockResolvedValue(user);
  isAllowedOrigin.mockClear();
});

describe('reading the cookie', () => {
  test('finds ours among others', () => {
    const { req } = request({
      cookie: 'theme=dark; recount_session=abc123; other=1'
    });
    expect(readSessionCookie(req)).toBe('abc123');
  });

  test("isn't fooled by a cookie whose name only ends like ours", () => {
    const { req } = request({ cookie: 'not_recount_session=abc123' });
    expect(readSessionCookie(req)).toBeNull();
  });

  test('is null with no cookies, or an empty one', () => {
    expect(readSessionCookie(request({}).req)).toBeNull();
    expect(
      readSessionCookie(request({ cookie: 'recount_session=' }).req)
    ).toBeNull();
  });
});

describe('the trusted device cookie', () => {
  const both = 'recount_session=tok; recount_device=dev';

  test('is read on a request from one of our pages', async () => {
    const { req } = request({ method: 'POST', cookie: both, origin: APP });
    expect(await getDeviceToken(req)).toBe('dev');
  });

  test("counts for nothing from someone else's page, or from nowhere", async () => {
    for (const origin of ['https://evil.example', undefined]) {
      const { req } = request({ method: 'POST', cookie: both, origin });
      expect(await getDeviceToken(req)).toBeNull();
    }
  });

  test('is null without one', async () => {
    const { req } = request({
      method: 'POST',
      cookie: 'recount_session=tok',
      origin: APP
    });
    expect(await getDeviceToken(req)).toBeNull();
  });

  test('is set like the session cookie', () => {
    const expires = new Date(Date.UTC(2027, 10, 1));
    const { req, res } = request({ origin: APP });
    setDeviceCookie(req, res, 'dev', expires);
    expect(res.cookie).toHaveBeenCalledWith('recount_device', 'dev', {
      httpOnly: true,
      secure: true,
      sameSite: 'lax',
      path: '/',
      domain: 'recount.example.org',
      expires
    });
  });
});

describe('who a request is from', () => {
  test('the session, on a read', async () => {
    const { req } = request({ cookie: 'recount_session=tok' });
    expect(await getSessionUser(req)).toBe(user);
    expect(findSession).toHaveBeenCalledWith('tok');
  });

  test('the session, on a change made from one of our pages', async () => {
    const { req } = request({
      method: 'POST',
      cookie: 'recount_session=tok',
      origin: APP
    });
    expect(await getSessionUser(req)).toBe(user);
  });

  test("nobody, on a change made from someone else's page", async () => {
    const { req } = request({
      method: 'POST',
      cookie: 'recount_session=tok',
      origin: 'https://evil.example'
    });
    expect(await getSessionUser(req)).toBeNull();
    expect(findSession).not.toHaveBeenCalled();
  });

  test('nobody, on a change that says nothing of where it came from', async () => {
    for (const method of ['POST', 'PATCH', 'PUT', 'DELETE']) {
      const { req } = request({ method, cookie: 'recount_session=tok' });
      expect(await getSessionUser(req)).toBeNull();
    }
    expect(findSession).not.toHaveBeenCalled();
  });

  test('nobody, without a session cookie', async () => {
    expect(await getSessionUser(request({}).req)).toBeNull();
    expect(await getSessionUser(request({ method: 'POST' }).req)).toBeNull();
    expect(findSession).not.toHaveBeenCalled();
  });

  test("nobody, when the cookie's session has lapsed", async () => {
    findSession.mockResolvedValue(null);
    const { req } = request({ cookie: 'recount_session=old' });
    expect(await getSessionUser(req)).toBeNull();
  });
});

describe('the cookie', () => {
  const expires = new Date(Date.UTC(2026, 11, 1));

  test('is shared across our own hosts', () => {
    const { req, res } = request({
      origin: 'https://acme.recount.example.org'
    });
    setSessionCookie(req, res, 'tok', expires);
    expect(res.cookie).toHaveBeenCalledWith('recount_session', 'tok', {
      httpOnly: true,
      secure: true,
      sameSite: 'lax',
      path: '/',
      domain: 'recount.example.org',
      expires
    });
  });

  test("is partitioned on a host that's another site from the API", () => {
    const { req, res } = request({ origin: 'https://portals.acme.com' });
    setSessionCookie(req, res, 'tok', expires);
    expect(res.cookie).toHaveBeenCalledWith('recount_session', 'tok', {
      httpOnly: true,
      secure: true,
      sameSite: 'none',
      partitioned: true,
      path: '/',
      expires
    });
  });

  test("isn't shared with a host that only ends like ours", () => {
    const { req, res } = request({
      origin: 'https://evilrecount.example.org'
    });
    setSessionCookie(req, res, 'tok', expires);
    expect(res.cookie.mock.calls[0][2]).not.toHaveProperty('domain');
    expect(res.cookie.mock.calls[0][2]).toMatchObject({ partitioned: true });
  });

  test("is plain, for the one host, when the page is on the API's own", () => {
    const { req, res } = request({
      origin: 'http://localhost:5173',
      host: 'localhost'
    });
    setSessionCookie(req, res, 'tok', expires);
    expect(res.cookie).toHaveBeenCalledWith('recount_session', 'tok', {
      httpOnly: true,
      secure: false,
      sameSite: 'lax',
      path: '/',
      expires
    });
  });

  test('is cleared the way it was set', () => {
    const shared = request({ origin: APP });
    clearSessionCookie(shared.req, shared.res);
    expect(shared.res.clearCookie).toHaveBeenCalledWith(
      'recount_session',
      expect.objectContaining({ domain: 'recount.example.org', path: '/' })
    );

    const custom = request({ origin: 'https://portals.acme.com' });
    clearSessionCookie(custom.req, custom.res);
    expect(custom.res.clearCookie).toHaveBeenCalledWith(
      'recount_session',
      expect.objectContaining({ partitioned: true, sameSite: 'none' })
    );
  });
});
