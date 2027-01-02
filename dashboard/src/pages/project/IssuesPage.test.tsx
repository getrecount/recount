import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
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
  Link: ({
    to,
    hash,
    children
  }: {
    to: string;
    hash?: string;
    children: React.ReactNode;
  }) => <a href={hash ? `${to}#${hash}` : to}>{children}</a>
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
  updateIssues: vi.fn(),
  addComment: vi.fn(),
  deleteComment: vi.fn()
}));

import { getAlertRules } from '@/api/alertRules';
import {
  addComment,
  deleteComment,
  getIssue,
  getIssues,
  updateIssues
} from '@/api/issues';
import type { Issue, IssueDetail } from '@/types/issue';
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
  dateActioned: null,
  dateReopened: null
});

const detail = (change: Partial<IssueDetail> = {}): IssueDetail => ({
  ...issue('issue-a', 'Stock feed is out of date: A'),
  runs: [],
  dailyRuns: [{ date: '2026-12-20', count: 1 }],
  events: [],
  ...change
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
  afterEach(() => vi.unstubAllGlobals());

  it('resolves in one click', async () => {
    const user = userEvent.setup();
    vi.mocked(getIssue).mockResolvedValue(detail());
    renderPage(<IssuePage />);
    await user.click(await screen.findByRole('button', { name: 'Resolve' }));
    expect(updateIssues).toHaveBeenCalledWith('token', 'acme', 'alpha', {
      ids: ['issue-a'],
      status: 'resolved'
    });
  });

  it('shows what happened last, and opens the trace at that step', async () => {
    vi.mocked(getIssue).mockResolvedValue(
      detail({
        runs: [
          {
            id: 1,
            trace: 'trace-1',
            dateCreated: '2026-12-20T00:00:00Z',
            durationMs: 1200,
            metadata: { Warehouse: 'North' },
            alertCount: 1,
            alerts: [
              {
                spanId: 'span-1',
                spanName: 'Check feed age',
                label: 'Stock feed is out of date: A',
                checks: [
                  { target: 'Days old', value: 3 },
                  { target: 'Feed size: no value to compare' }
                ],
                checkCount: 12
              }
            ]
          }
        ]
      })
    );
    renderPage(<IssuePage />);
    const latest = (await screen.findByText('Last time it happened')).closest(
      'section'
    )!;
    for (const text of [
      'Stock feed is out of date: A',
      /^Check feed age/,
      'Days old',
      '3',
      'Feed size: no value to compare',
      '10 more in the trace',
      'North'
    ]) {
      expect(within(latest).getByText(text)).toBeInTheDocument();
    }
    expect(
      within(latest).getByRole('link', { name: 'Open trace' })
    ).toHaveAttribute('href', expect.stringMatching(/#span-span-1$/));
  });

  it('adds a comment without changing the status', async () => {
    const user = userEvent.setup();
    vi.mocked(getIssue).mockResolvedValue(detail());
    vi.mocked(addComment).mockResolvedValue(undefined);
    renderPage(<IssuePage />);
    const field = await screen.findByLabelText('Comment');
    await user.type(field, '  Fixed the feed ');
    await user.click(screen.getByRole('button', { name: 'Comment' }));
    expect(addComment).toHaveBeenCalledWith(
      'token',
      'acme',
      'alpha',
      'issue-a',
      'Fixed the feed'
    );
    expect(updateIssues).not.toHaveBeenCalled();
    await waitFor(() => expect(field).toHaveValue(''));
  });

  it('keeps what was typed while a comment was sending', async () => {
    const user = userEvent.setup();
    vi.mocked(getIssue).mockResolvedValue(detail());
    let sent = () => {};
    vi.mocked(addComment).mockReturnValue(
      new Promise((resolve) => (sent = resolve))
    );
    renderPage(<IssuePage />);
    const field = await screen.findByLabelText('Comment');
    await user.type(field, 'Fixed');
    await user.click(screen.getByRole('button', { name: 'Comment' }));
    await user.type(field, ' the feed');
    sent();
    await waitFor(() =>
      expect(screen.getByRole('button', { name: 'Comment' })).toBeEnabled()
    );
    expect(field).toHaveValue('Fixed the feed');
  });

  it('keeps what was typed when it fails to send', async () => {
    const user = userEvent.setup();
    vi.mocked(getIssue).mockResolvedValue(detail());
    vi.mocked(addComment).mockRejectedValue(new Error('offline'));
    renderPage(<IssuePage />);
    const field = await screen.findByLabelText('Comment');
    await user.type(field, 'Fixed the feed');
    await user.click(screen.getByRole('button', { name: 'Comment' }));
    expect(
      await screen.findByText(/couldn't add your comment/i)
    ).toBeInTheDocument();
    expect(field).toHaveValue('Fixed the feed');
  });

  it('shows what happened to it, and lets people delete only their own comments', async () => {
    const user = userEvent.setup();
    vi.stubGlobal('confirm', () => true);
    vi.mocked(deleteComment).mockResolvedValue(undefined);
    const ada = {
      firstName: 'Ada',
      lastName: 'Lovelace',
      email: 'ada@example.com'
    };
    const event = { author: ada, mine: false, body: null };
    const dateCreated = '2026-12-20T00:00:00Z';
    vi.mocked(getIssue).mockResolvedValue(
      detail({
        events: [
          {
            ...event,
            id: 4,
            type: 'commented',
            body: 'On it',
            mine: true,
            dateCreated
          },
          {
            ...event,
            id: 3,
            type: 'commented',
            body: 'Broken again',
            author: null,
            dateCreated
          },
          { ...event, id: 2, type: 'recurred', author: null, dateCreated },
          { ...event, id: 1, type: 'resolved', dateCreated }
        ]
      })
    );
    renderPage(<IssuePage />);
    const list = (await screen.findByText('On it')).closest('ol')!;
    const text = within(list)
      .getAllByRole('listitem')
      .map((li) => li.textContent);
    expect(text).toEqual([
      expect.stringMatching(/^Ada Lovelace commented.*On it$/),
      expect.stringMatching(/^Someone commented.*Broken again$/),
      expect.stringMatching(/^Happened again/),
      expect.stringMatching(/^Ada Lovelace resolved this/)
    ]);
    await user.click(screen.getByRole('button', { name: 'Delete comment' }));
    expect(deleteComment).toHaveBeenCalledWith(
      'token',
      'acme',
      'alpha',
      'issue-a',
      4
    );
  });

  it('points a rejected trace to why, as it has no runs to open', async () => {
    vi.mocked(getIssue).mockResolvedValue(
      detail({
        kind: 'ingest',
        environment: null,
        runs: [
          {
            id: 1,
            trace: null,
            dateCreated: '2026-12-20T00:00:00Z',
            durationMs: null,
            metadata: null,
            alerts: [],
            alertCount: 0
          }
        ]
      })
    );
    renderPage(<IssuePage />);
    expect(
      await screen.findByRole('link', { name: /ingest failures/i })
    ).toBeInTheDocument();
    expect(screen.queryByText('Latest runs')).not.toBeInTheDocument();
  });
});
