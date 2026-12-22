import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';

vi.mock('@/api/users', () => ({ getSelf: vi.fn() }));
vi.mock('@/api/projects', () => ({
  getPublicPortalBranding: vi.fn(async () => null)
}));
vi.mock('@/contexts/ThemeContext', () => ({
  useTheme: () => ({ theme: 'light' }),
  useForcedTheme: () => undefined
}));
const context = vi.hoisted(() => ({
  portalSlug: undefined as string | undefined
}));
vi.mock('@/config', () => ({
  RECOUNT_URL: 'https://recount.example.org',
  getPortalTeamSlug: () => 'northwind',
  readPortalSignInContext: () =>
    context.portalSlug ? { portalSlug: context.portalSlug } : null
}));

import { ApiError } from '@/api/client';
import { getPublicPortalBranding } from '@/api/projects';
import { getSelf, type Me } from '@/api/users';
import PortalSignInPage from './PortalSignInPage';

const me: Me = {
  id: 'user-1',
  firstName: 'Jordan',
  lastName: 'Lee',
  email: 'jordan@example.com',
  dateCreated: '2026-11-01T00:00:00.000Z',
  ownedTeams: []
};

const replace = vi.fn();

function renderAt(search: string) {
  vi.stubGlobal('location', { ...window.location, search, replace });
  return render(
    <QueryClientProvider
      client={
        new QueryClient({ defaultOptions: { queries: { retry: false } } })
      }
    >
      <PortalSignInPage />
    </QueryClientProvider>
  );
}

beforeEach(() => {
  replace.mockClear();
  context.portalSlug = undefined;
  vi.mocked(getSelf).mockRejectedValue(new ApiError(401));
  vi.mocked(getPublicPortalBranding).mockClear();
});

afterEach(() => vi.unstubAllGlobals());

describe('PortalSignInPage', () => {
  it('shows the code sign-in, as "Sign in" only, to someone signed out', async () => {
    renderAt('?redirect=%2Fharbour%2Freports');
    expect(
      await screen.findByRole('heading', { name: 'Sign in' })
    ).toBeInTheDocument();
    expect(screen.getByLabelText('Email address')).toBeInTheDocument();
    expect(replace).not.toHaveBeenCalled();
  });

  it('shows the branding of the portal they were sent from', async () => {
    renderAt('?redirect=%2Fharbour%2Freports%3Frange%3D7d');
    await waitFor(() =>
      expect(getPublicPortalBranding).toHaveBeenCalledWith(
        'northwind',
        'harbour',
        expect.anything()
      )
    );
  });

  it('shows the portal they were last on, with nowhere they were sent from', async () => {
    context.portalSlug = 'harbour';
    renderAt('');
    await waitFor(() =>
      expect(getPublicPortalBranding).toHaveBeenCalledWith(
        'northwind',
        'harbour',
        expect.anything()
      )
    );
  });

  it("goes by the portal they were on, when sent from a page that isn't one", async () => {
    context.portalSlug = 'harbour';
    renderAt('?redirect=%2F-%2Faccount');
    await waitFor(() =>
      expect(getPublicPortalBranding).toHaveBeenCalledWith(
        'northwind',
        'harbour',
        expect.anything()
      )
    );
    expect(getPublicPortalBranding).not.toHaveBeenCalledWith(
      'northwind',
      '-',
      expect.anything()
    );
  });

  it("doesn't take a page that isn't a portal's for one", async () => {
    renderAt('?redirect=%2F-%2Faccount');
    expect(await screen.findByLabelText('Email address')).toBeInTheDocument();
    expect(getPublicPortalBranding).not.toHaveBeenCalled();
  });

  it('sends someone already signed in back to where they were', async () => {
    vi.mocked(getSelf).mockResolvedValue(me);
    renderAt('?redirect=%2Fharbour%2Freports');
    await waitFor(() =>
      expect(replace).toHaveBeenCalledWith('/harbour/reports')
    );
    expect(screen.queryByLabelText('Email address')).not.toBeInTheDocument();
  });

  it("sends them to the portal, never the domain's root, with nowhere to go back to", async () => {
    vi.mocked(getSelf).mockResolvedValue(me);
    context.portalSlug = 'harbour';
    renderAt('');
    await waitFor(() => expect(replace).toHaveBeenCalledWith('/harbour'));
  });
});
