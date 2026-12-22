import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';

vi.mock('@tanstack/react-router', () => ({
  useParams: vi.fn(),
  useNavigate: vi.fn()
}));

vi.mock('@/auth', () => ({
  useAuth: vi.fn()
}));

vi.mock('@/contexts/TeamContext', () => ({
  useTeam: vi.fn()
}));

vi.mock('@/api/entitlements', () => ({
  getEntitlements: vi.fn()
}));

vi.mock('@/api/teams', () => ({
  updateTeam: vi.fn(),
  deleteTeam: vi.fn()
}));

import { useNavigate, useParams } from '@tanstack/react-router';
import { useAuth } from '@/auth';
import { useTeam } from '@/contexts/TeamContext';
import { getEntitlements, type Entitlements } from '@/api/entitlements';
import { updateTeam } from '@/api/teams';
import { setPlugins } from '@/plugins';
import ManagementPage from './ManagementPage';

const ALL_FEATURES: Entitlements['features'] = {
  portals: true,
  reports: true,
  reportScheduling: true,
  mcp: true,
  auditRecords: true
};

function setup(
  features: Partial<Entitlements['features']> = {},
  role: 'owner' | 'admin' = 'owner'
) {
  vi.mocked(useParams).mockReturnValue({ teamId: 'acme' });
  vi.mocked(useNavigate).mockReturnValue(vi.fn());
  vi.mocked(useAuth).mockReturnValue({
    getToken: vi.fn().mockResolvedValue('tok')
  } as unknown as ReturnType<typeof useAuth>);
  vi.mocked(useTeam).mockReturnValue({
    activeTeam: { id: 't1', name: 'Acme', slug: 'acme' },
    teams: [],
    setActiveTeam: vi.fn(),
    refetchTeams: vi.fn(),
    myRole: role,
    myRoleLoading: false
  } as unknown as ReturnType<typeof useTeam>);
  vi.mocked(getEntitlements).mockResolvedValue({
    features: { ...ALL_FEATURES, ...features }
  } as Entitlements);
}

function renderPage() {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } }
  });
  return render(
    <QueryClientProvider client={client}>
      <ManagementPage />
    </QueryClientProvider>
  );
}

describe('ManagementPage', () => {
  beforeEach(() => vi.clearAllMocks());
  afterEach(() => setPlugins([]));

  it('saves the team name from the card’s footer', async () => {
    setup();
    vi.mocked(updateTeam).mockResolvedValue({
      id: 't1',
      name: 'Acme Labs',
      slug: 'acme'
    } as Awaited<ReturnType<typeof updateTeam>>);
    renderPage();
    const field = await screen.findByLabelText('Team name');
    const save = screen.getByRole('button', { name: 'Save changes' });
    expect(save).toBeDisabled();

    await userEvent.clear(field);
    await userEvent.type(field, 'Acme Labs');
    await userEvent.click(save);

    expect(updateTeam).toHaveBeenCalledWith('tok', 'acme', 'Acme Labs');
    expect(await screen.findByText('Saved')).toBeInTheDocument();
  });

  it('keeps the danger zone to owners', async () => {
    setup({}, 'admin');
    renderPage();
    await screen.findByLabelText('Team name');
    expect(screen.queryByText('Danger zone')).not.toBeInTheDocument();
  });

  it("adds plugins' sections, and their word on deleting the team", async () => {
    setPlugins([
      {
        name: 'extra',
        teamSettingsSections: [({ team }) => <p>Extra for {team.name}</p>],
        teamDeletionNotice: () => <>Its extras go too.</>
      }
    ]);
    setup();
    renderPage();
    expect(await screen.findByText('Extra for Acme')).toBeInTheDocument();
    expect(
      screen.getByText(/Permanently deletes all projects/)
    ).toHaveTextContent(
      'Permanently deletes all projects, traces, and data. Its extras go too.'
    );
  });
});
