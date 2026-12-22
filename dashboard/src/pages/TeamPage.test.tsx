import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';

vi.mock('@/auth', () => ({
  useAuth: () => ({ getToken: vi.fn().mockResolvedValue('token') })
}));

vi.mock('@/contexts/TeamContext', () => ({
  useTeam: vi.fn()
}));

vi.mock('@/api/projects', () => ({
  getProjects: vi.fn(),
  getProjectActivity: vi.fn().mockResolvedValue([])
}));

vi.mock('@tanstack/react-router', () => ({
  Link: ({
    to,
    children,
    'aria-label': label
  }: {
    to: string;
    children: React.ReactNode;
    'aria-label'?: string;
  }) => (
    <a href={to} aria-label={label}>
      {children}
    </a>
  ),
  useNavigate: () => vi.fn()
}));

// The create modal isn't under test - only whether it's offered.
vi.mock('@/components/CreateProjectModal', () => ({ default: () => null }));

import { useTeam } from '@/contexts/TeamContext';
import { getProjects } from '@/api/projects';
import TeamPage from './TeamPage';

const team = { id: 't1', slug: 'acme', name: 'Acme' };
const project = {
  id: 'p1',
  slug: 'checkout',
  name: 'Checkout',
  team: 't1',
  timezone: 'UTC',
  dateCreated: '2026-09-01T00:00:00.000Z',
  dateUpdated: '2026-09-01T00:00:00.000Z'
};

function setTeam(role: 'owner' | 'developer', loading = false) {
  vi.mocked(useTeam).mockReturnValue({
    activeTeam: team,
    myRole: role,
    myRoleLoading: loading
  } as unknown as ReturnType<typeof useTeam>);
}

describe('TeamPage', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    setTeam('owner');
  });

  const renderPage = () =>
    render(<TeamPage />, {
      wrapper: ({ children }) => (
        <QueryClientProvider
          client={
            new QueryClient({ defaultOptions: { queries: { retry: false } } })
          }
        >
          {children}
        </QueryClientProvider>
      )
    });

  it('keeps the page heading while projects load', () => {
    vi.mocked(getProjects).mockReturnValue(new Promise(() => {}));

    renderPage();

    expect(
      screen.getByRole('heading', { level: 1, name: 'Projects' })
    ).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /New project/ })).toBeNull();
  });

  it('lists projects, with New project in the header for managers', async () => {
    vi.mocked(getProjects).mockResolvedValue([project]);

    renderPage();

    expect(await screen.findByText('Checkout')).toBeInTheDocument();
    expect(
      screen.getByRole('button', { name: /New project/ })
    ).toBeInTheDocument();
  });

  it("doesn't offer New project to members who can't create one", async () => {
    setTeam('developer');
    vi.mocked(getProjects).mockResolvedValue([project]);

    renderPage();

    await screen.findByText('Checkout');
    expect(screen.queryByRole('button', { name: /New project/ })).toBeNull();
  });

  // The empty state has its own New project button - one is enough.
  it('offers New project once when there are no projects', async () => {
    vi.mocked(getProjects).mockResolvedValue([]);

    renderPage();

    expect(await screen.findByText('No projects yet')).toBeInTheDocument();
    expect(screen.getAllByRole('button', { name: /New project/ })).toHaveLength(
      1
    );
    expect(
      screen.getByRole('heading', { level: 1, name: 'Projects' })
    ).toBeInTheDocument();
  });
});
