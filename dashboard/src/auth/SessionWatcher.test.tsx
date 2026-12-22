import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, act } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';

vi.mock('@/api/users', () => ({ getSelf: vi.fn() }));

import { getSelf, type Me } from '@/api/users';
import { ApiError, SESSION_COOKIE_TOKEN, apiFetch } from '@/api/client';
import { queryKeys } from '@/api/queryKeys';
import RedirectToSignIn from './RedirectToSignIn';
import SessionWatcher from './SessionWatcher';

const me: Me = {
  id: 'user-1',
  firstName: 'Jordan',
  lastName: 'Lee',
  email: 'jordan@example.com',
  dateCreated: '2026-11-01T00:00:00.000Z',
  ownedTeams: []
};

function renderWatcher() {
  const client = new QueryClient();
  render(
    <QueryClientProvider client={client}>
      <SessionWatcher />
    </QueryClientProvider>
  );
  return client;
}

beforeEach(() => {
  vi.clearAllMocks();
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe('SessionWatcher', () => {
  it('marks us signed out when a request comes back 401', async () => {
    vi.mocked(getSelf).mockResolvedValue(me);
    const client = renderWatcher();
    await vi.waitFor(() =>
      expect(client.getQueryData(queryKeys.session())).toEqual(me)
    );

    vi.stubGlobal(
      'fetch',
      vi.fn(async () => new Response('{}', { status: 401 }))
    );
    await expect(apiFetch('/teams', SESSION_COOKIE_TOKEN)).rejects.toThrow();
    expect(client.getQueryData(queryKeys.session())).toBeNull();
  });

  it("says so while the API can't be reached, and stops once it can", async () => {
    vi.useFakeTimers();
    vi.mocked(getSelf)
      .mockRejectedValueOnce(new ApiError(500))
      .mockRejectedValueOnce(new TypeError('Failed to fetch'))
      .mockResolvedValue(me);
    renderWatcher();

    // One failure could be anything: nothing said yet.
    await act(() => vi.advanceTimersByTimeAsync(500));
    expect(screen.queryByRole('status')).not.toBeInTheDocument();

    await act(() => vi.advanceTimersByTimeAsync(1_500));
    expect(screen.getByRole('status')).toHaveTextContent(
      "We're having trouble reaching Recount"
    );

    await act(() => vi.advanceTimersByTimeAsync(10_000));
    expect(screen.queryByRole('status')).not.toBeInTheDocument();
  });

  it('says nothing to someone who is simply signed out', async () => {
    vi.mocked(getSelf).mockRejectedValue(new ApiError(401));
    const client = renderWatcher();
    await vi.waitFor(() =>
      expect(client.getQueryData(queryKeys.session())).toBeNull()
    );
    expect(screen.queryByRole('status')).not.toBeInTheDocument();
  });
});

describe('RedirectToSignIn', () => {
  it('goes to sign in, to come back to exactly where they were', () => {
    const replace = vi.fn();
    vi.stubGlobal('location', {
      ...window.location,
      pathname: '/northwind/acme/traces/123',
      search: '?range=7d',
      hash: '#span-9',
      replace
    });
    render(<RedirectToSignIn />);
    expect(replace).toHaveBeenCalledWith(
      `/-/sign-in?redirect=${encodeURIComponent('/northwind/acme/traces/123?range=7d#span-9')}`
    );
  });
});
