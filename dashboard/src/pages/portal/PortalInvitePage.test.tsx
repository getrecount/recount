import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';

vi.mock('@tanstack/react-router', () => ({
  useParams: () => ({ portalSlug: 'harbour', token: 'tok_abc' })
}));
const savePortalSignInContext = vi.hoisted(() => vi.fn());
vi.mock('@/config', () => ({
  getPortalTeamSlug: () => 'northwind',
  savePortalSignInContext
}));
const signOut = vi.hoisted(() => vi.fn(async () => undefined));
const session = vi.hoisted(() => ({
  email: 'jordan@example.com' as string | null
}));
vi.mock('@/auth', () => ({
  useAuth: () => ({
    isLoaded: true,
    isSignedIn: session.email !== null,
    getToken: async () => 'cookie'
  }),
  useUser: () => ({
    user: session.email === null ? null : { email: session.email }
  }),
  useSignOut: () => signOut
}));
vi.mock('@/components/portal/PortalBrandShell', () => ({
  default: ({
    children
  }: {
    children: (look: { accent: null }) => React.ReactNode;
  }) => <>{children({ accent: null })}</>
}));
vi.mock('@/api/projectMembers', () => ({
  getProjectInvitationByToken: vi.fn(),
  getMyProjectMemberships: vi.fn(async () => []),
  acceptProjectInvitation: vi.fn(),
  declineProjectInvitation: vi.fn()
}));

import {
  acceptProjectInvitation,
  declineProjectInvitation,
  getMyProjectMemberships,
  getProjectInvitationByToken
} from '@/api/projectMembers';
import type { ProjectMembership } from '@/types/projectMember';
import PortalInvitePage from './PortalInvitePage';

const invite = {
  id: 'inv-1',
  email: 'jordan@example.com',
  token: 'tok_abc',
  dateExpires: '2026-12-07T00:00:00.000Z',
  teamSlug: 'northwind',
  inviterName: 'Alice Smith',
  portalName: 'Harbour',
  portalSlug: 'harbour',
  portalDescription: null,
  portalBranding: null,
  inviteUrl: 'https://portal.northwind.example/harbour/-/invite/tok_abc'
};
const portalUrl = 'https://portal.northwind.example/harbour';
const here = '/harbour/-/invite/tok_abc';
const signInHere = `/-/sign-in?redirect=${encodeURIComponent(here)}`;

const replace = vi.fn();
const assign = vi.fn();

function renderPage() {
  vi.stubGlobal('location', {
    ...window.location,
    origin: 'https://portal.northwind.example',
    pathname: here,
    href: invite.inviteUrl,
    replace,
    assign
  });
  return render(
    <QueryClientProvider
      client={
        new QueryClient({ defaultOptions: { queries: { retry: false } } })
      }
    >
      <PortalInvitePage />
    </QueryClientProvider>
  );
}

beforeEach(() => {
  vi.clearAllMocks();
  session.email = 'jordan@example.com';
  vi.mocked(getProjectInvitationByToken).mockResolvedValue(invite);
  vi.mocked(getMyProjectMemberships).mockResolvedValue([]);
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('signed out', () => {
  beforeEach(() => {
    session.email = null;
  });

  it('sends them to sign in to this portal, to come back here', async () => {
    renderPage();

    await waitFor(() => expect(replace).toHaveBeenCalledWith(signInHere));
    expect(savePortalSignInContext).toHaveBeenCalledWith({
      portalSlug: 'harbour'
    });
    expect(screen.queryByRole('button', { name: 'Accept' })).toBeNull();
  });

  it("doesn't send them to sign in for an invitation that's gone", async () => {
    vi.mocked(getProjectInvitationByToken).mockResolvedValue(null);
    renderPage();

    expect(await screen.findByText('Invitation not found')).toBeInTheDocument();
    expect(replace).not.toHaveBeenCalled();
    expect(getMyProjectMemberships).not.toHaveBeenCalled();

    // Accepted already, maybe: the portal itself is where to sign in.
    await userEvent.click(screen.getByRole('button', { name: 'Sign in' }));
    expect(assign).toHaveBeenCalledWith('/harbour');
  });
});

describe('signed in', () => {
  it('accepts the invitation and goes to the portal', async () => {
    vi.mocked(acceptProjectInvitation).mockResolvedValue({
      teamSlug: 'northwind',
      portalSlug: 'harbour',
      portalUrl
    });
    renderPage();

    await userEvent.click(
      await screen.findByRole('button', { name: 'Accept' })
    );

    expect(acceptProjectInvitation).toHaveBeenCalledWith('cookie', 'tok_abc');
    await waitFor(() => expect(window.location.href).toBe(portalUrl));
  });

  it("shows why it couldn't be accepted", async () => {
    const { ApiError } = await import('@/api/client');
    vi.mocked(acceptProjectInvitation).mockRejectedValue(
      new ApiError(400, 'This portal no longer exists')
    );
    renderPage();

    await userEvent.click(
      await screen.findByRole('button', { name: 'Accept' })
    );

    expect(
      await screen.findByText('This portal no longer exists')
    ).toBeInTheDocument();
    expect(window.location.href).toBe(invite.inviteUrl);
  });

  it('declines the invitation, staying here', async () => {
    vi.mocked(declineProjectInvitation).mockResolvedValue(undefined);
    renderPage();

    await userEvent.click(
      await screen.findByRole('button', { name: 'Decline' })
    );

    expect(declineProjectInvitation).toHaveBeenCalledWith('cookie', 'tok_abc');
    expect(await screen.findByText('Invitation declined')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Accept' })).toBeNull();
  });

  it("goes on to the portal when the invitation's used up and they're in it", async () => {
    vi.mocked(getProjectInvitationByToken).mockResolvedValue(null);
    vi.mocked(getMyProjectMemberships).mockResolvedValue([
      { teamSlug: 'northwind', portalSlug: 'harbour' } as ProjectMembership
    ]);
    renderPage();

    await waitFor(() => expect(replace).toHaveBeenCalledWith('/harbour'));
    expect(screen.queryByText('Invitation not found')).toBeNull();
  });

  it("says it's not found when it's used up and they're not in the portal", async () => {
    vi.mocked(getProjectInvitationByToken).mockResolvedValue(null);
    vi.mocked(getMyProjectMemberships).mockResolvedValue([
      { teamSlug: 'elsewhere', portalSlug: 'harbour' } as ProjectMembership
    ]);
    renderPage();

    expect(await screen.findByText('Invitation not found')).toBeInTheDocument();
    expect(replace).not.toHaveBeenCalled();
    expect(screen.queryByRole('button', { name: 'Sign in' })).toBeNull();
  });

  it('offers to sign in as the invited address when signed in as another', async () => {
    session.email = 'someone.else@example.com';
    renderPage();

    await userEvent.click(
      await screen.findByRole('button', {
        name: 'Sign in as jordan@example.com'
      })
    );

    expect(screen.queryByRole('button', { name: 'Accept' })).toBeNull();
    expect(signOut).toHaveBeenCalledWith({ redirectUrl: signInHere });
  });
});

// Sent before the portal's address changed.
it.each([
  ['signed in', 'jordan@example.com'],
  ['signed out', null]
])('goes on to where the invitation opens now, %s', async (_, email) => {
  session.email = email;
  const movedTo = 'https://portals.northwind.com/harbour/-/invite/tok_abc';
  vi.mocked(getProjectInvitationByToken).mockResolvedValue({
    ...invite,
    inviteUrl: movedTo
  });
  renderPage();

  await waitFor(() => expect(replace).toHaveBeenCalledWith(movedTo));
  expect(replace).toHaveBeenCalledTimes(1);
  expect(screen.queryByRole('button', { name: 'Accept' })).toBeNull();
});

it("says so when the invitation can't be loaded", async () => {
  vi.mocked(getProjectInvitationByToken).mockRejectedValue(
    new TypeError('Failed to fetch')
  );
  renderPage();

  expect(await screen.findByText('Something went wrong')).toBeInTheDocument();
  expect(screen.queryByText('Invitation not found')).toBeNull();
});
