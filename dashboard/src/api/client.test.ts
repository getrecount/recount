import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

import {
  apiFetch,
  SESSION_COOKIE_TOKEN,
  setUnauthorizedHandler
} from './client';

const fetchMock = vi.fn();

function respond(status: number, body: unknown = {}) {
  fetchMock.mockResolvedValue(
    new Response(JSON.stringify(body), {
      status,
      headers: { 'content-type': 'application/json' }
    })
  );
}

const sent = () => fetchMock.mock.calls[0][1] as RequestInit;

beforeEach(() => {
  fetchMock.mockReset();
  vi.stubGlobal('fetch', fetchMock);
});
afterEach(() => {
  setUnauthorizedHandler(null);
  vi.unstubAllGlobals();
});

describe('apiFetch', () => {
  it('sends a token as a bearer token, without cookies', async () => {
    respond(200, { ok: true });
    await apiFetch('/teams', 'tok');
    expect(sent().headers).toMatchObject({ Authorization: 'Bearer tok' });
    expect(sent().credentials).toBeUndefined();
  });

  it('sends the session cookie, and no token, when we hold the session', async () => {
    respond(200, { ok: true });
    await apiFetch('/teams', SESSION_COOKIE_TOKEN);
    expect(sent().credentials).toBe('include');
    expect(sent().headers).not.toHaveProperty('Authorization');
  });

  it('reports a session that has ended', async () => {
    const ended = vi.fn();
    setUnauthorizedHandler(ended);
    respond(401, { error: { message: 'Unauthorized' } });
    await expect(apiFetch('/teams', SESSION_COOKIE_TOKEN)).rejects.toThrow(
      'Unauthorized'
    );
    expect(ended).toHaveBeenCalledTimes(1);
  });

  it("doesn't report other failures, or a bearer token's 401", async () => {
    const ended = vi.fn();
    setUnauthorizedHandler(ended);
    respond(403);
    await expect(apiFetch('/teams', SESSION_COOKIE_TOKEN)).rejects.toThrow();
    respond(401);
    await expect(apiFetch('/teams', 'tok')).rejects.toThrow();
    expect(ended).not.toHaveBeenCalled();
  });
});
