import { beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';

vi.mock('@tanstack/react-router', () => ({
  useParams: () => ({
    teamId: 'acme',
    projectSlug: 'alpha',
    issueId: 'issue-a'
  }),
  useNavigate: () => vi.fn(),
  Link: ({ to, children }: { to: string; children: React.ReactNode }) => (
    <a href={to}>{children}</a>
  )
}));
vi.mock('@/auth', () => ({
  useAuth: () => ({ getToken: vi.fn().mockResolvedValue('token') })
}));
vi.mock('@/contexts/TeamContext', () => ({
  useTeam: () => ({ myRole: 'owner' })
}));
vi.mock('@/components/Skeleton', () => ({
  default: () => null,
  TableSkeleton: () => null,
  useMinLoadingTime: () => false
}));
vi.mock('@/api/alertRules', () => ({ getAlertRules: vi.fn() }));
vi.mock('@/api/issues', () => ({
  getIssues: vi.fn(),
  getIssue: vi.fn(),
  updateIssues: vi.fn()
}));

import { getAlertRules } from '@/api/alertRules';
import { getIssue, getIssues, updateIssues } from '@/api/issues';
import type { Issue } from '@/types/issue';
import IssuePage from './IssuePage';
import IssuesPage from './IssuesPage';

const issue = (id: string, label: string): Issue => ({
  id,
  kind: 'alert',
  environment: 'production',
  name: 'Stock sync',
  level: 'error',
  label,
  status: 'open',
  runCount: 14,
  firstSeen: '2026-12-01T00:00:00Z',
  lastSeen: '2026-12-20T00:00:00Z',
  actionBy: null,
  dateActioned: null,
  note: null,
  dateReopened: null
});

function renderPage(page: React.ReactNode) {
  render(
    <QueryClientProvider
      client={
        new QueryClient({ defaultOptions: { queries: { retry: false } } })
      }
    >
      {page}
    </QueryClientProvider>
  );
}

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(getAlertRules).mockResolvedValue([]);
  vi.mocked(updateIssues).mockResolvedValue(undefined);
  vi.mocked(getIssues).mockResolvedValue({
    data: [
      issue('issue-a', 'Stock feed is out of date: A'),
      issue('issue-b', 'Stock feed is out of date: B')
    ],
    meta: { total: 2, page: 1, pageSize: 20, totalPages: 1 }
  });
});

describe('IssuesPage', () => {
  it('resolves only the issues selected', async () => {
    const user = userEvent.setup();
    renderPage(<IssuesPage />);
    await user.click(
      await screen.findByLabelText('Select Stock feed is out of date: A')
    );
    await user.click(screen.getByRole('button', { name: 'Resolve' }));
    expect(updateIssues).toHaveBeenCalledWith('token', 'acme', 'alpha', {
      ids: ['issue-a'],
      status: 'resolved'
    });
    await waitFor(() =>
      expect(screen.queryByText('1 selected')).not.toBeInTheDocument()
    );
  });

  it('drops the selection when showing other issues', async () => {
    const user = userEvent.setup();
    renderPage(<IssuesPage />);
    await user.click(
      await screen.findByLabelText('Select Stock feed is out of date: A')
    );
    await user.click(
      within(screen.getByRole('group', { name: 'Show' })).getByRole('button', {
        name: 'Muted'
      })
    );
    expect(getIssues).toHaveBeenLastCalledWith(
      'token',
      'acme',
      'alpha',
      expect.objectContaining({ status: 'muted', page: 1 })
    );
    expect(screen.queryByText('1 selected')).not.toBeInTheDocument();
  });

  it('says when nobody is emailed', async () => {
    renderPage(<IssuesPage />);
    expect(await screen.findByText(/nobody is emailed/i)).toBeInTheDocument();
  });
});

describe('IssuePage', () => {
  it('resolves with a note', async () => {
    const user = userEvent.setup();
    vi.mocked(getIssue).mockResolvedValue({
      ...issue('issue-a', 'Stock feed is out of date: A'),
      runs: []
    });
    renderPage(<IssuePage />);
    await user.type(await screen.findByLabelText(/note/i), 'Fixed the feed');
    await user.click(screen.getByRole('button', { name: 'Resolve' }));
    expect(updateIssues).toHaveBeenCalledWith('token', 'acme', 'alpha', {
      ids: ['issue-a'],
      status: 'resolved',
      note: 'Fixed the feed'
    });
  });

  it('says who resolved an issue that has come back', async () => {
    vi.mocked(getIssue).mockResolvedValue({
      ...issue('issue-a', 'Stock feed is out of date: A'),
      actionBy: {
        firstName: 'Ada',
        lastName: 'Lovelace',
        email: 'ada@example.com'
      },
      dateActioned: '2026-12-10T00:00:00Z',
      dateReopened: '2026-12-20T00:00:00Z',
      note: 'Fixed the feed',
      runs: []
    });
    renderPage(<IssuePage />);
    expect(
      await screen.findByText(/resolved by ada lovelace .* happened again/i)
    ).toBeInTheDocument();
    expect(screen.getByText('Fixed the feed')).toBeInTheDocument();
  });

  it('points a rejected trace to why, as it has no runs to open', async () => {
    vi.mocked(getIssue).mockResolvedValue({
      ...issue('issue-a', 'Traces are being rejected'),
      kind: 'ingest',
      environment: null,
      runs: [{ id: 1, trace: null, dateCreated: '2026-12-20T00:00:00Z' }]
    });
    renderPage(<IssuePage />);
    expect(
      await screen.findByRole('link', { name: /ingest failures/i })
    ).toBeInTheDocument();
    expect(screen.queryByText('Latest runs')).not.toBeInTheDocument();
  });
});
