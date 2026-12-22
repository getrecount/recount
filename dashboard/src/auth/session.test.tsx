import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { renderHook, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';

vi.mock('@/api/users', () => ({ getSelf: vi.fn() }));
vi.mock('@/api/auth', () => ({ signOut: vi.fn() }));

import { getSelf, type Me } from '@/api/users';
import { signOut as signOutRequest } from '@/api/auth';
import {
  ApiError,
  SESSION_COOKIE_TOKEN,
  apiFetch,
  setUnauthorizedHandler
} from '@/api/client';
import {
  signInRedirectTarget,
  signInUrl,
  useAuth,
  useSignOut,
  useUser
} from './session';

const me: Me = {
  id: 'user-1',
  firstName: 'Jordan',
  lastName: 'Lee',
  email: 'jordan@example.com',
  dateCreated: '2026-11-01T00:00:00.000Z',
  ownedTeams: []
};

function wrapper() {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } }
  });
  return ({ children }: { children: React.ReactNode }) => (
    <QueryClientProvider client={client}>{children}</QueryClientProvider>
  );
}

beforeEach(() => {
  vi.clearAllMocks();
});

afterEach(() => {
  vi.unstubAllGlobals();
  setUnauthorizedHandler(null);
});

describe('who is signed in', () => {
  it("isn't known until the API has said", async () => {
    vi.mocked(getSelf).mockReturnValue(new Promise(() => {}));
    const { result } = renderHook(() => useAuth(), { wrapper: wrapper() });
    expect(result.current).toMatchObject({
      isLoaded: false,
      isSignedIn: false
    });
  });

  it('is whoever the session cookie belongs to', async () => {
    vi.mocked(getSelf).mockResolvedValue(me);
    const { result } = renderHook(
      () => ({ auth: useAuth(), user: useUser().user }),
      { wrapper: wrapper() }
    );
    await waitFor(() => expect(result.current.auth.isLoaded).toBe(true));
    expect(result.current.auth.isSignedIn).toBe(true);
    expect(getSelf).toHaveBeenCalledWith(
      SESSION_COOKIE_TOKEN,
      expect.anything()
    );
    expect(result.current.user).toEqual({
      firstName: 'Jordan',
      lastName: 'Lee',
      fullName: 'Jordan Lee',
      email: 'jordan@example.com',
      emails: ['jordan@example.com'],
      imageUrl: null
    });
  });

  it('is nobody when the API says 401', async () => {
    vi.mocked(getSelf).mockRejectedValue(new ApiError(401));
    const { result } = renderHook(
      () => ({ auth: useAuth(), user: useUser().user }),
      { wrapper: wrapper() }
    );
    await waitFor(() => expect(result.current.auth.isLoaded).toBe(true));
    expect(result.current.auth.isSignedIn).toBe(false);
    expect(result.current.user).toBeNull();
  });

  it("isn't taken for signed out when the API can't be reached", async () => {
    vi.useFakeTimers();
    try {
      vi.mocked(getSelf)
        .mockRejectedValueOnce(new ApiError(500))
        .mockRejectedValueOnce(new TypeError('Failed to fetch'))
        .mockResolvedValue(me);
      const { result } = renderHook(() => useAuth(), { wrapper: wrapper() });

      // Failing: still not known, rather than known to be nobody.
      await vi.advanceTimersByTimeAsync(1_500);
      expect(result.current).toMatchObject({
        isLoaded: false,
        isSignedIn: false
      });

      // Tried again until it answers.
      await vi.advanceTimersByTimeAsync(10_000);
      expect(result.current).toMatchObject({
        isLoaded: true,
        isSignedIn: true
      });
    } finally {
      vi.useRealTimers();
    }
  });

  it('hands out the stand-in token, since the cookie goes by itself', async () => {
    vi.mocked(getSelf).mockResolvedValue(me);
    const { result } = renderHook(() => useAuth(), { wrapper: wrapper() });
    expect(await result.current.getToken()).toBe(SESSION_COOKIE_TOKEN);
  });
});

describe('signing out', () => {
  const assign = vi.fn();
  beforeEach(() => {
    vi.stubGlobal('location', { ...window.location, assign });
  });

  it('ends the session and loads the sign-in page', async () => {
    vi.mocked(signOutRequest).mockResolvedValue();
    const { result } = renderHook(() => useSignOut(), { wrapper: wrapper() });
    await result.current();
    expect(signOutRequest).toHaveBeenCalledTimes(1);
    expect(assign).toHaveBeenCalledWith('/-/sign-in');
  });

  it('takes no more 401s for news once signed out, so nothing else sends them off first', async () => {
    const onUnauthorized = vi.fn();
    setUnauthorizedHandler(onUnauthorized);
    vi.mocked(signOutRequest).mockResolvedValue();
    const { result } = renderHook(() => useSignOut(), { wrapper: wrapper() });
    await result.current({ redirectUrl: '/harbour/traces' });

    vi.stubGlobal(
      'fetch',
      vi.fn(async () => new Response('{}', { status: 401 }))
    );
    await expect(apiFetch('/teams', SESSION_COOKIE_TOKEN)).rejects.toThrow();
    expect(onUnauthorized).not.toHaveBeenCalled();
    expect(assign).toHaveBeenCalledTimes(1);
    expect(assign).toHaveBeenCalledWith('/harbour/traces');
  });

  it('goes where it was asked to instead', async () => {
    vi.mocked(signOutRequest).mockResolvedValue();
    const { result } = renderHook(() => useSignOut(), { wrapper: wrapper() });
    await result.current({ redirectUrl: '/acme/traces' });
    expect(assign).toHaveBeenCalledWith('/acme/traces');
  });

  it("stays put, still signed in, when the session couldn't be ended", async () => {
    vi.mocked(signOutRequest).mockRejectedValue(new Error('offline'));
    const { result } = renderHook(() => useSignOut(), { wrapper: wrapper() });
    await expect(result.current()).rejects.toThrow('offline');
    expect(assign).not.toHaveBeenCalled();
  });
});

describe('coming back after signing in', () => {
  it('goes to the page they were sent from', () => {
    const url = signInUrl('/acme/billing/traces?range=7d');
    expect(signInRedirectTarget(url.slice(url.indexOf('?')))).toBe(
      '/acme/billing/traces?range=7d'
    );
  });

  it('goes home with nowhere to go back to', () => {
    expect(signInRedirectTarget('')).toBe('/');
  });

  it.each([
    'https://evil.example/',
    '//evil.example/',
    '/\\evil.example/',
    '/\t/evil.example/',
    '/\n/evil.example/',
    '/\r\n/evil.example',
    'javascript:alert(1)',
    'acme/traces'
  ])('never goes off this site: %s', (target) => {
    expect(
      signInRedirectTarget(`?redirect=${encodeURIComponent(target)}`)
    ).toBe('/');
  });

  it("doesn't come back to the sign-in page itself", () => {
    expect(
      signInRedirectTarget('?redirect=%2F-%2Fsign-in%3Fredirect%3D%252F')
    ).toBe('/');
  });
});
