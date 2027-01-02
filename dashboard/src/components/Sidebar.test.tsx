import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { fireEvent, render } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';

// Plain anchors, so a test can tell a link from a locked item without a router.
vi.mock('@tanstack/react-router', () => ({
  linkOptions: <T,>(options: T) => options,
  Link: ({ to, children }: { to: string; children: React.ReactNode }) => (
    <a href={to}>{children}</a>
  ),
  useParams: vi.fn()
}));

vi.mock('@/auth', () => ({
  useAuth: () => ({ getToken: vi.fn().mockResolvedValue('token') }),
  useUser: () => ({
    user: { firstName: 'Ada', lastName: 'Lovelace', email: 'ada@example.com' }
  }),
  useSignOut: () => vi.fn()
}));

vi.mock('@/contexts/TeamContext', () => ({ useTeam: vi.fn() }));
vi.mock('@/contexts/ThemeContext', () => ({
  useTheme: () => ({
    theme: 'dark',
    themePreference: 'dark',
    cycleThemePreference: vi.fn()
  })
}));
vi.mock('@/api/entitlements', () => ({ getEntitlements: vi.fn() }));
vi.mock('@/api/projects', () => ({
  getProjects: vi.fn().mockResolvedValue([{ id: 'p1', slug: 'lending' }]),
  getProjectActivity: vi.fn().mockResolvedValue([
    {
      projectId: 'p1',
      lastTraceAt: null,
      days: [
        { date: '2026-12-04', count: 900 },
        { date: '2026-12-05', count: 340 }
      ]
    }
  ])
}));
vi.mock('@/api/ingestFailures', () => ({
  getIngestFailures: vi.fn().mockResolvedValue({ data: [], meta: { total: 3 } })
}));
vi.mock('@/api/issues', () => ({
  getIssues: vi.fn().mockResolvedValue({ data: [], meta: { total: 5 } })
}));
vi.mock('./Skeleton', () => ({ useMinLoadingTime: (v: boolean) => v }));

import { useParams } from '@tanstack/react-router';
import { useTeam } from '@/contexts/TeamContext';
import { getEntitlements } from '@/api/entitlements';
import { SidebarProvider } from '@/contexts/SidebarContext';
import { setPlugins } from '@/plugins';
import Sidebar from './Sidebar';

type Role = 'owner' | 'admin' | 'developer' | 'member';

function setup({
  role = 'owner',
  features = {},
  projectSlug = 'lending'
}: {
  role?: Role;
  features?: Record<string, boolean>;
  // Null on the team's pages.
  projectSlug?: string | null;
} = {}) {
  vi.mocked(useParams).mockReturnValue({
    projectSlug: projectSlug ?? undefined
  } as never);
  vi.mocked(useTeam).mockReturnValue({
    activeTeam: { slug: 'acme', name: 'Acme' },
    myRole: role,
    myRoleLoading: false,
    loading: false
  } as unknown as ReturnType<typeof useTeam>);
  vi.mocked(getEntitlements).mockResolvedValue({
    features: {
      portals: true,
      mcp: true,
      auditRecords: true,
      reports: true,
      ...features
    }
  } as unknown as Awaited<ReturnType<typeof getEntitlements>>);
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false } }
  });
  return render(
    <QueryClientProvider client={queryClient}>
      <SidebarProvider>
        <Sidebar />
      </SidebarProvider>
    </QueryClientProvider>
  );
}

describe('Sidebar', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    localStorage.clear();
  });
  afterEach(() => setPlugins([]));

  it("links to the operator's help at its foot: pages in a new tab, an address in the mail app", () => {
    setPlugins([
      {
        name: 'operator',
        operator: {
          name: 'Acme Hosting Ltd',
          supportLinks: [
            { label: 'Status', href: 'https://status.acme.test' },
            { label: 'Contact', href: 'mailto:help@acme.test' }
          ]
        }
      }
    ]);
    const { getByRole } = setup();
    const status = getByRole('link', { name: 'Status' });
    expect(status.getAttribute('href')).toBe('https://status.acme.test');
    expect(status.getAttribute('target')).toBe('_blank');
    const contact = getByRole('link', { name: 'Contact' });
    expect(contact.getAttribute('href')).toBe('mailto:help@acme.test');
    expect(contact.getAttribute('target')).toBeNull();
  });

  it("links to no one's help without an operator", () => {
    const { queryByRole } = setup();
    expect(queryByRole('link', { name: 'Status' })).toBeNull();
    expect(queryByRole('link', { name: 'Contact' })).toBeNull();
  });

  it("lists a project's pages inside a project, and not the team's", () => {
    const { getByRole, queryByRole } = setup();
    expect(getByRole('link', { name: 'Traces' })).toBeInTheDocument();
    expect(queryByRole('link', { name: 'Projects' })).toBeNull();
    expect(queryByRole('link', { name: 'Members' })).toBeNull();
  });

  it("lists the team's pages outside a project", () => {
    const { getByRole, queryByRole } = setup({ projectSlug: null });
    expect(getByRole('link', { name: 'Projects' })).toBeInTheDocument();
    expect(getByRole('link', { name: 'Members' })).toBeInTheDocument();
    expect(getByRole('link', { name: 'Settings' }).getAttribute('href')).toBe(
      '/$teamId/-/management'
    );
    expect(queryByRole('link', { name: 'Traces' })).toBeNull();
  });

  it("locks the project's features the team doesn't have, and says so", async () => {
    const { findAllByText, queryByRole, getByRole } = setup({
      features: { auditRecords: false, reports: false }
    });

    // Read out beside each locked item, not just drawn as a lock.
    expect(await findAllByText('(not available)')).toHaveLength(2);
    for (const name of ['Records', 'Reports']) {
      expect(queryByRole('link', { name })).toBeNull();
    }
    // What the team does have stays a link.
    expect(getByRole('link', { name: 'Traces' })).toBeInTheDocument();
  });

  it("locks portals when the team doesn't have them", async () => {
    const { findByText, queryByRole } = setup({
      projectSlug: null,
      features: { portals: false }
    });
    expect(await findByText('(not available)')).toBeInTheDocument();
    expect(queryByRole('link', { name: 'Portals' })).toBeNull();
  });

  it('links every feature, with no locks, when the team has them all', async () => {
    const project = setup();
    expect(
      await project.findByRole('link', { name: 'Records' })
    ).toBeInTheDocument();
    expect(
      await project.findByRole('link', { name: 'Reports' })
    ).toBeInTheDocument();
    expect(project.queryByText('(not available)')).toBeNull();
    project.unmount();

    const team = setup({ projectSlug: null });
    expect(
      await team.findByRole('link', { name: 'Portals' })
    ).toBeInTheDocument();
    expect(team.queryByText('(not available)')).toBeNull();
  });

  it("shows the project's upkeep - ingest failures and settings - to admins", () => {
    const { getByRole } = setup({ role: 'admin' });
    expect(getByRole('link', { name: 'Ingest failures' })).toBeInTheDocument();
    expect(getByRole('link', { name: 'Settings' }).getAttribute('href')).toBe(
      '/$teamId/$projectSlug/settings'
    );
  });

  it("hides the project's upkeep from members", () => {
    const { queryByRole } = setup({ role: 'member' });
    expect(queryByRole('link', { name: 'Ingest failures' })).toBeNull();
    expect(queryByRole('link', { name: 'Settings' })).toBeNull();
    // But still every page they can read.
    expect(queryByRole('link', { name: 'Traces' })).toBeInTheDocument();
  });

  it("keeps the team's settings to owners and admins", () => {
    const { queryByRole } = setup({ role: 'member', projectSlug: null });
    expect(queryByRole('link', { name: 'Settings' })).toBeNull();
    expect(queryByRole('link', { name: 'Projects' })).toBeInTheDocument();
  });

  it('collapses to icons, keeping every link named, and remembers it', () => {
    const first = setup();
    fireEvent.click(first.getByRole('button', { name: 'Collapse sidebar' }));
    expect(first.getByRole('link', { name: 'Traces' })).toBeInTheDocument();
    expect(
      first.getByRole('button', { name: 'Expand sidebar' })
    ).toHaveAttribute('aria-expanded', 'false');
    first.unmount();

    // Still collapsed on the next visit.
    const next = setup();
    expect(
      next.getByRole('button', { name: 'Expand sidebar' })
    ).toBeInTheDocument();
    fireEvent.click(next.getByRole('button', { name: 'Expand sidebar' }));
    expect(
      next.getByRole('button', { name: 'Collapse sidebar' })
    ).toBeInTheDocument();
  });

  it("counts a project's traces, its open issues, and its ingest failures for those who can act on them", async () => {
    const admin = setup({ role: 'admin' });
    expect(await admin.findByText('1.2K')).toBeInTheDocument();
    expect(
      await admin.findByRole('link', { name: /Ingest failures\s*3/ })
    ).toBeInTheDocument();
    admin.unmount();

    const member = setup({ role: 'member' });
    expect(await member.findByText('1.2K')).toBeInTheDocument();
    expect(member.queryByText('3')).toBeNull();
    // Anyone on the team can act on issues.
    expect(
      await member.findByRole('link', { name: /Issues\s*5 open/ })
    ).toBeInTheDocument();
  });
});
