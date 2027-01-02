import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';

const mockNavigate = vi.hoisted(() => vi.fn());
vi.mock('@tanstack/react-router', () => ({
  useParams: () => ({ teamId: 'acme', projectSlug: 'alpha' }),
  useNavigate: () => mockNavigate
}));

vi.mock('@/auth', () => ({
  useAuth: () => ({ getToken: vi.fn().mockResolvedValue('token') })
}));

vi.mock('@/contexts/TeamContext', () => ({ useTeam: vi.fn() }));

vi.mock('@/components/Skeleton', () => ({
  default: () => null,
  TableSkeleton: () => null,
  useMinLoadingTime: () => false
}));

vi.mock('@/components/PageHeader', () => ({
  default: ({ title }: { title: string }) => <h1>{title}</h1>,
  PageBody: ({ children }: { children: React.ReactNode }) => <>{children}</>,
  SectionHeader: ({ title }: { title: string }) => <h2>{title}</h2>
}));

vi.mock('@/components/reports/RetainedReportsNotice', () => ({
  default: () => null
}));

vi.mock('@/api/projects', () => ({
  getProject: vi.fn(),
  updateProject: vi.fn(),
  deleteProject: vi.fn()
}));
vi.mock('@/api/environmentPurges', () => ({
  getEnvironmentPurges: vi
    .fn()
    .mockResolvedValue({ environments: ['staging'], purges: [] })
}));
vi.mock('@/api/alertRules', () => ({
  getAlertRules: vi.fn().mockResolvedValue([])
}));
vi.mock('@/api/teams', () => ({
  getTeamMembers: vi.fn().mockResolvedValue([])
}));
vi.mock('@/api/lookups', () => ({
  getLookups: vi.fn().mockResolvedValue([])
}));
vi.mock('@/api/keys', () => ({
  getApiKeys: vi.fn(),
  createApiKey: vi.fn(),
  revokeApiKey: vi.fn()
}));

import { useTeam } from '@/contexts/TeamContext';
import { getProject } from '@/api/projects';
import { getApiKeys } from '@/api/keys';
import SettingsPage from './SettingsPage';

function renderAs(role: 'owner' | 'admin' | 'developer' | 'member') {
  vi.mocked(useTeam).mockReturnValue({
    myRole: role,
    myRoleLoading: false
  } as unknown as ReturnType<typeof useTeam>);
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } }
  });
  render(
    <QueryClientProvider client={client}>
      <SettingsPage />
    </QueryClientProvider>
  );
}

describe('SettingsPage', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(getProject).mockResolvedValue({
      id: 'p1',
      name: 'Alpha',
      slug: 'alpha',
      timezone: 'UTC'
    } as Awaited<ReturnType<typeof getProject>>);
    vi.mocked(getApiKeys).mockResolvedValue([]);
  });

  it('shows general, API keys, lookups and danger zone to admins', async () => {
    renderAs('admin');
    expect(
      await screen.findByRole('heading', { name: 'General' })
    ).toBeInTheDocument();
    expect(
      screen.getByRole('heading', { name: 'API keys' })
    ).toBeInTheDocument();
    expect(
      screen.getByRole('heading', { name: 'Lookups' })
    ).toBeInTheDocument();
    expect(
      screen.getByRole('heading', { name: 'Purge an environment' })
    ).toBeInTheDocument();
    expect(
      screen.getByRole('heading', { name: 'Danger zone' })
    ).toBeInTheDocument();
    expect(mockNavigate).not.toHaveBeenCalled();
  });

  it('shows developers only API keys', async () => {
    renderAs('developer');
    expect(
      await screen.findByRole('heading', { name: 'API keys' })
    ).toBeInTheDocument();
    expect(
      screen.queryByRole('heading', { name: 'General' })
    ).not.toBeInTheDocument();
    expect(
      screen.queryByRole('heading', { name: 'Lookups' })
    ).not.toBeInTheDocument();
    expect(
      screen.queryByRole('heading', { name: 'Purge an environment' })
    ).not.toBeInTheDocument();
    expect(
      screen.queryByRole('heading', { name: 'Danger zone' })
    ).not.toBeInTheDocument();
    expect(mockNavigate).not.toHaveBeenCalled();
  });

  it('redirects members to traces', () => {
    renderAs('member');
    expect(mockNavigate).toHaveBeenCalledWith(
      expect.objectContaining({ to: '/$teamId/$projectSlug/traces' })
    );
  });
});
