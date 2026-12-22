import { describe, it, expect, vi, beforeEach } from 'vitest';
import { fireEvent, render, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';

// Links as plain anchors to the route they name, without a router.
vi.mock('@tanstack/react-router', () => ({
  linkOptions: <T,>(options: T) => options,
  // Router-only props dropped; the rest (aria-*, onClick) passed on.
  Link: ({
    to,
    children,
    params: _params,
    search: _search,
    activeOptions: _activeOptions,
    activeProps: _activeProps,
    ...rest
  }: {
    to: string;
    children: React.ReactNode;
    params?: unknown;
    search?: unknown;
    activeOptions?: unknown;
    activeProps?: unknown;
  } & React.AnchorHTMLAttributes<HTMLAnchorElement>) => (
    <a href={to} {...rest}>
      {children}
    </a>
  ),
  useParams: vi.fn(),
  useMatchRoute: () => () => false,
  useSearch: () => ({}),
  useNavigate: () => vi.fn()
}));

vi.mock('@/auth', () => ({
  useAuth: () => ({ getToken: vi.fn().mockResolvedValue('token') }),
  useUser: () => ({
    user: { firstName: 'Ada', lastName: 'Lovelace', email: 'ada@example.com' }
  }),
  useSignOut: () => vi.fn()
}));

vi.mock('@/contexts/TeamContext', () => ({ useTeam: vi.fn() }));
vi.mock('@/contexts/ThemeContext', () => ({ useTheme: vi.fn() }));
vi.mock('@/contexts/SidebarNavContext', () => ({ useProjectName: vi.fn() }));
vi.mock('@/api/entitlements', () => ({ getEntitlements: vi.fn() }));
vi.mock('@/api/projects', () => ({ getProjects: vi.fn() }));
vi.mock('./Skeleton', () => ({ useMinLoadingTime: (v: boolean) => v }));
vi.mock('./AssistantModal', () => ({ default: () => null }));

import { useParams } from '@tanstack/react-router';
import { useTeam } from '@/contexts/TeamContext';
import { useTheme } from '@/contexts/ThemeContext';
import { useProjectName } from '@/contexts/SidebarNavContext';
import { getEntitlements } from '@/api/entitlements';
import { getProjects } from '@/api/projects';
import TopBar from './TopBar';

const acme = { id: 't1', slug: 'acme', name: 'Acme' };
const globex = { id: 't2', slug: 'globex', name: 'Globex' };
const setActiveTeam = vi.fn();
const openCreateTeam = vi.fn();

function setup({
  projectSlug = 'lending',
  projects = [{ id: 'p1', slug: 'lending', name: 'Lending' }],
  pageProjectName = null,
  features = {},
  theme = 'dark'
}: {
  projectSlug?: string | null;
  projects?: { id: string; slug: string; name: string }[];
  pageProjectName?: string | null;
  features?: Record<string, boolean>;
  theme?: 'light' | 'dark';
} = {}) {
  vi.mocked(useTheme).mockReturnValue({ theme } as ReturnType<typeof useTheme>);
  vi.mocked(useParams).mockReturnValue({
    projectSlug: projectSlug ?? undefined
  } as never);
  vi.mocked(useTeam).mockReturnValue({
    activeTeam: acme,
    teams: [acme, globex],
    setActiveTeam,
    openCreateTeam,
    myRole: 'owner',
    loading: false
  } as unknown as ReturnType<typeof useTeam>);
  vi.mocked(useProjectName).mockReturnValue(pageProjectName);
  vi.mocked(getProjects).mockResolvedValue(
    projects as unknown as Awaited<ReturnType<typeof getProjects>>
  );
  vi.mocked(getEntitlements).mockResolvedValue({
    features: { mcp: true, ...features }
  } as unknown as Awaited<ReturnType<typeof getEntitlements>>);
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false } }
  });
  return render(
    <QueryClientProvider client={queryClient}>
      <TopBar />
    </QueryClientProvider>
  );
}

describe('TopBar', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('carries the wordmark, linking home to the projects', () => {
    const { getByRole } = setup();
    expect(getByRole('link', { name: 'Recount' })).toHaveAttribute(
      'href',
      '/$teamId'
    );
    expect(getByRole('img', { name: 'Recount' })).toBeInTheDocument();
  });

  it('names the team, and the project inside one', async () => {
    const { getByRole, findByRole } = setup();
    expect(getByRole('link', { name: 'Acme' })).toBeInTheDocument();
    expect(await findByRole('link', { name: 'Lending' })).toBeInTheDocument();
  });

  it('names the project from the page until the team\'s list has it, then falls back to "Project"', () => {
    const named = setup({ projects: [], pageProjectName: 'Lending' });
    expect(named.getByRole('link', { name: 'Lending' })).toBeInTheDocument();
    named.unmount();

    const unnamed = setup({ projects: [] });
    expect(unnamed.getByRole('link', { name: 'Project' })).toBeInTheDocument();
  });

  it('leaves the project out on the team’s pages', () => {
    const { queryByRole } = setup({ projectSlug: null });
    expect(queryByRole('button', { name: 'Switch project' })).toBeNull();
    expect(queryByRole('button', { name: 'Switch team' })).toBeInTheDocument();
  });

  it('keeps the AI assistant openable when locked, marking it as not available', async () => {
    const { findByText, getByRole } = setup({ features: { mcp: false } });
    // Once its entitlements say the team doesn't have it.
    expect(await findByText('(not available)')).toBeInTheDocument();
    expect(getByRole('button', { name: /Ask AI/ })).toBeEnabled();
  });

  it('switches teams, or starts a new one, from the team step', () => {
    const { getByRole } = setup();
    fireEvent.click(getByRole('button', { name: 'Switch team' }));
    expect(getByRole('button', { name: 'Acme' })).toHaveAttribute(
      'aria-current',
      'true'
    );
    fireEvent.click(getByRole('button', { name: 'Globex' }));
    expect(setActiveTeam).toHaveBeenCalledWith(globex);
    // The menu closes once a team is picked.
    expect(getByRole('button', { name: 'Switch team' })).toHaveAttribute(
      'aria-expanded',
      'false'
    );

    fireEvent.click(getByRole('button', { name: 'Switch team' }));
    fireEvent.click(getByRole('button', { name: 'Create new team' }));
    expect(openCreateTeam).toHaveBeenCalled();
  });

  it("lists the team's projects from the project step, marking the current one", async () => {
    const { getByRole, findByRole } = setup({
      projects: [
        { id: 'p1', slug: 'lending', name: 'Lending' },
        { id: 'p2', slug: 'billing', name: 'Billing' }
      ]
    });
    await findByRole('link', { name: 'Lending' });
    fireEvent.click(getByRole('button', { name: 'Switch project' }));
    const menu = getByRole('button', { name: 'Switch project' }).parentElement!;
    const items = within(menu).getAllByRole('link');
    expect(items.map((a) => a.textContent)).toEqual([
      'Lending',
      'Lending',
      'Billing',
      'All projects'
    ]);
    expect(items[1]).toHaveAttribute('aria-current', 'true');
    expect(items[2]).not.toHaveAttribute('aria-current');
  });
});
