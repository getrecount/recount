import { beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';

const router = vi.hoisted(() => ({ pathname: '/', navigate: vi.fn() }));
vi.mock('@tanstack/react-router', () => ({
  useNavigate: () => router.navigate,
  useParams: () => ({}),
  useRouterState: ({ select }: { select: (s: unknown) => unknown }) =>
    select({ location: { pathname: router.pathname } })
}));
vi.mock('@/auth', () => ({
  useAuth: () => ({ getToken: async () => 'token' }),
  useUser: () => ({ user: { emails: ['ada@example.com'] } }),
  useSignOut: () => vi.fn()
}));
vi.mock('@/api/teams', () => ({
  getTeams: vi.fn().mockResolvedValue([
    { id: '1', slug: 'acme', name: 'Acme' },
    { id: '2', slug: 'globex', name: 'Globex' }
  ]),
  getTeamMembers: vi.fn().mockResolvedValue([])
}));
vi.mock('@/api/projectMembers', () => ({
  getMyProjectMemberships: vi.fn().mockResolvedValue([])
}));

import { TeamProvider, useTeam } from './TeamContext';

const Active = () => <p>Active: {useTeam().activeTeam?.slug}</p>;

function open(pathname: string) {
  router.pathname = pathname;
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } }
  });
  const tree = () => (
    <QueryClientProvider client={client}>
      <TeamProvider>
        <Active />
      </TeamProvider>
    </QueryClientProvider>
  );
  const { rerender } = render(tree());
  return (next: string) => {
    router.pathname = next;
    rerender(tree());
  };
}

describe('the active team', () => {
  beforeEach(() => localStorage.clear());

  it("is the link's, whichever was open last, and stays so on pages without one", async () => {
    const first = open('/acme');
    expect(await screen.findByText('Active: acme')).toBeInTheDocument();
    first('/globex/alpha/issues/1');
    expect(screen.getByText('Active: globex')).toBeInTheDocument();
    first('/-/account');
    expect(screen.getByText('Active: globex')).toBeInTheDocument();
  });

  it('is remembered for next time', async () => {
    const first = open('/globex');
    await screen.findByText('Active: globex');
    first('/-/account');
    document.body.innerHTML = '';
    open('/-/account');
    expect(await screen.findByText('Active: globex')).toBeInTheDocument();
  });
});
