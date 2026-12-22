import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, fireEvent } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';

vi.mock('@tanstack/react-router', () => ({
  useParams: vi.fn()
}));

vi.mock('@/auth', () => ({
  useAuth: () => ({ getToken: vi.fn().mockResolvedValue('token') })
}));

vi.mock('@/components/Skeleton', () => ({
  useMinLoadingTime: () => false
}));

vi.mock('@/api/projects', () => ({ getProject: vi.fn() }));
vi.mock('@/api/traces', () => ({ getTraceEnvironments: vi.fn() }));
vi.mock('@/api/traceGroups', () => ({
  getTraceDailyStats: vi.fn(),
  getTraceGroups: vi.fn()
}));

const mockNavigate = vi.hoisted(() => vi.fn());
const mockTraceGroupTarget = vi.hoisted(() =>
  vi.fn((name: string, environment: string | null) => ({
    to: '/$teamId/$projectSlug/traces',
    params: { teamId: 'acme', projectSlug: 'alpha' },
    search: { view: 'all', name, env: environment ?? undefined, page: 1 }
  }))
);
vi.mock('@/hooks/usePortalAwareNav', () => ({
  usePortalAwareNav: () => ({
    navigate: mockNavigate,
    traceGroupTarget: mockTraceGroupTarget
  })
}));

import { useParams } from '@tanstack/react-router';
import { getProject } from '@/api/projects';
import { getTraceEnvironments } from '@/api/traces';
import { getTraceDailyStats, getTraceGroups } from '@/api/traceGroups';
import SummariesPage from './SummariesPage';

const project = { id: 'proj-1', slug: 'alpha', timezone: 'UTC' };

const dailyStats = [
  {
    date: '2026-09-20',
    total: 10,
    errorCount: 0,
    warnCount: 2,
    totalSpans: 30
  },
  { date: '2026-09-21', total: 12, errorCount: 1, warnCount: 3, totalSpans: 36 }
];

const okGroup = {
  name: 'Bill comparison',
  environment: 'production',
  total: 8,
  errorCount: 0,
  warnCount: 0,
  topReason: null,
  p50DurationMs: 100,
  p95DurationMs: 200,
  lastSeen: new Date().toISOString(),
  lastStatus: 'ok' as const,
  trend: { total: 6, errorCount: 0, warnCount: 0 }
};

const alarmGroup = {
  name: 'Quote comparison',
  environment: 'production',
  total: 14,
  errorCount: 0,
  warnCount: 5,
  topReason: 'reading differs from bill',
  p50DurationMs: 20,
  p95DurationMs: 30,
  lastSeen: new Date().toISOString(),
  lastStatus: 'ok' as const,
  trend: { total: 3, errorCount: 0, warnCount: 1 }
};

describe('SummariesPage', () => {
  let queryClient: QueryClient;

  beforeEach(() => {
    vi.clearAllMocks();
    queryClient = new QueryClient({
      defaultOptions: { queries: { retry: false } }
    });
    vi.mocked(useParams).mockReturnValue({
      teamId: 'acme',
      projectSlug: 'alpha'
    });
    vi.mocked(getProject).mockResolvedValue(
      project as unknown as Awaited<ReturnType<typeof getProject>>
    );
    vi.mocked(getTraceEnvironments).mockResolvedValue([]);
    vi.mocked(getTraceDailyStats).mockResolvedValue(dailyStats);
    vi.mocked(getTraceGroups).mockResolvedValue([okGroup, alarmGroup]);
  });

  const wrap = (ui: React.ReactElement) =>
    render(ui, {
      wrapper: ({ children }) => (
        <QueryClientProvider client={queryClient}>
          {children}
        </QueryClientProvider>
      )
    });

  it("covers days ending today in the project's timezone", async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2026-10-11T12:00:00.000Z'));
    const { findByRole } = wrap(<SummariesPage />);
    await findByRole('heading', { name: 'Summaries' });
    await vi.waitFor(() => expect(getTraceGroups).toHaveBeenCalled());
    vi.useRealTimers();

    const range = { from: '2026-10-05', to: '2026-10-11', timezone: 'UTC' };
    expect(getTraceDailyStats).toHaveBeenCalledWith(
      'token',
      'acme',
      'alpha',
      expect.objectContaining(range)
    );
    expect(getTraceGroups).toHaveBeenCalledWith(
      'token',
      'acme',
      'alpha',
      expect.objectContaining(range)
    );
  });

  it('sums stat cards from the daily stats', async () => {
    const { findByText } = wrap(<SummariesPage />);
    // 10 + 12 total traces
    expect(await findByText('22')).toBeInTheDocument();
    // 30 + 36 total spans
    expect(await findByText('66')).toBeInTheDocument();
  });

  it('only lists groups with warns or errors under "In alarm", not clean groups', async () => {
    const { findByText, queryByText } = wrap(<SummariesPage />);
    expect(await findByText('Quote comparison')).toBeInTheDocument();
    expect(queryByText('Bill comparison')).toBeNull();
  });

  it('navigates via traceGroupTarget when an alarm row is clicked', async () => {
    const { findByText } = wrap(<SummariesPage />);
    const row = await findByText('Quote comparison');

    fireEvent.click(row);

    expect(mockTraceGroupTarget).toHaveBeenCalledWith(
      'Quote comparison',
      'production',
      { range: 7 }
    );
    expect(mockNavigate).toHaveBeenCalled();
  });

  it('switches the period with the same range control as the traces list', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2026-10-11T12:00:00.000Z'));
    const { findByRole, findByText } = wrap(<SummariesPage />);
    const fortnight = await findByRole('button', { name: 'Last 14 days' });
    expect(
      (await findByRole('button', { name: 'Last 7 days' })).getAttribute(
        'aria-pressed'
      )
    ).toBe('true');

    fireEvent.click(fortnight);
    await vi.waitFor(() =>
      expect(getTraceGroups).toHaveBeenLastCalledWith(
        'token',
        'acme',
        'alpha',
        expect.objectContaining({ from: '2026-09-28', to: '2026-10-11' })
      )
    );
    vi.useRealTimers();
    expect(fortnight.getAttribute('aria-pressed')).toBe('true');

    // An alarm row opens its group over the period being looked at.
    fireEvent.click(await findByText('Quote comparison'));
    expect(mockTraceGroupTarget).toHaveBeenLastCalledWith(
      'Quote comparison',
      'production',
      { range: 14 }
    );
  });

  it('narrows to one environment with the environment picker', async () => {
    vi.mocked(getTraceEnvironments).mockResolvedValue([
      'production',
      'staging'
    ]);
    const { findByRole } = wrap(<SummariesPage />);

    fireEvent.click(await findByRole('button', { name: /Environment\s*All/ }));
    fireEvent.click(await findByRole('button', { name: 'staging' }));

    await vi.waitFor(() =>
      expect(getTraceGroups).toHaveBeenLastCalledWith(
        'token',
        'acme',
        'alpha',
        expect.objectContaining({ environment: 'staging' })
      )
    );
    expect(
      await findByRole('button', { name: /Environment\s*staging/ })
    ).toBeInTheDocument();
  });

  it('shows no environment picker when the project has none', async () => {
    const { findByRole, queryByRole } = wrap(<SummariesPage />);
    await findByRole('button', { name: 'Last 7 days' });
    expect(queryByRole('button', { name: /Environment/ })).toBeNull();
  });

  describe('over days picked on the calendar', () => {
    beforeEach(() => {
      vi.useFakeTimers({ toFake: ['Date'] });
      vi.setSystemTime(new Date('2026-10-11T12:00:00.000Z'));
    });
    afterEach(() => {
      vi.useRealTimers();
    });

    async function pick(first: string, last: string) {
      const page = wrap(<SummariesPage />);
      fireEvent.click(
        await page.findByRole('button', { name: 'Choose dates' })
      );
      fireEvent.click(page.getByRole('button', { name: first }));
      fireEvent.click(page.getByRole('button', { name: last }));
      return page;
    }

    it('asks for those days, and opens a group over them', async () => {
      const { findByText } = await pick(
        'Saturday 3 October 2026',
        'Monday 5 October 2026'
      );

      await vi.waitFor(() =>
        expect(getTraceGroups).toHaveBeenLastCalledWith(
          'token',
          'acme',
          'alpha',
          expect.objectContaining({ from: '2026-10-03', to: '2026-10-05' })
        )
      );
      fireEvent.click(await findByText('Quote comparison'));
      expect(mockTraceGroupTarget).toHaveBeenLastCalledWith(
        'Quote comparison',
        'production',
        { from: '2026-10-03', to: '2026-10-05' }
      );
    });

    it('keeps the controls up when nothing ran, so there is a way back', async () => {
      // Only the opening week had any.
      vi.mocked(getTraceDailyStats).mockImplementation(
        async (_token, _team, _project, { from }) =>
          from === '2026-10-05' ? dailyStats : []
      );
      const { findByText, getByRole } = await pick(
        'Thursday 1 October 2026',
        'Friday 2 October 2026'
      );

      expect(await findByText('No traces in this period')).toBeInTheDocument();
      expect(
        await findByText(
          'Nothing ran between 1 and 2 Oct. Choose other days to look elsewhere.'
        )
      ).toBeInTheDocument();
      fireEvent.click(getByRole('button', { name: 'Last 7 days' }));
      expect(await findByText('Quote comparison')).toBeInTheDocument();
    });
  });
});
