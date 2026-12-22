import { describe, it, expect, vi, beforeEach } from 'vitest';
import {
  render,
  renderHook,
  fireEvent,
  screen,
  waitFor,
  within
} from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';

vi.mock('@tanstack/react-router', () => ({
  useParams: vi.fn(),
  useSearch: vi.fn()
}));

vi.mock('@/auth', () => ({
  useAuth: () => ({ getToken: vi.fn().mockResolvedValue('token') })
}));

vi.mock('@/contexts/TeamContext', async (importOriginal) => {
  const actual =
    await importOriginal<typeof import('@/contexts/TeamContext')>();
  return { ...actual, useResolvedTeamId: () => 'acme' };
});

// Recharts measures its container, which jsdom can't do.
vi.mock('@/components/TraceStatusChart', () => ({ default: () => null }));

vi.mock('@/api/projects', () => ({
  getProject: vi.fn().mockResolvedValue({ timezone: 'Australia/Sydney' })
}));

vi.mock('@/api/traces', () => ({
  getTraceEnvironments: vi.fn(),
  getTraceFilterKeys: vi.fn()
}));

vi.mock('@/api/traceGroups', () => ({
  getTraceGroupSummary: vi.fn(),
  getTraceGroupRuns: vi.fn()
}));

const mockNavigate = vi.hoisted(() => vi.fn());
vi.mock('@/hooks/usePortalAwareNav', () => ({
  usePortalAwareNav: () => ({
    navigate: mockNavigate,
    tracesTarget: () => ({ to: '/traces', params: {} }),
    traceDetailTarget: (id: string) => ({ to: `/traces/${id}`, params: {} }),
    traceGroupTarget: (
      name: string,
      env: string | null,
      opts: Record<string, unknown> = {}
    ) => ({ to: '/traces/group', params: {}, search: { name, env, ...opts } }),
    traceCompareTarget: (a: string, b: string) => ({
      to: '/traces/compare',
      params: {},
      search: { a, b }
    })
  })
}));

import { useParams, useSearch } from '@tanstack/react-router';
import { getTraceGroupRuns, getTraceGroupSummary } from '@/api/traceGroups';
import { getTraceEnvironments, getTraceFilterKeys } from '@/api/traces';
import { useTraceMemory } from '@/hooks/useTraceMemory';
import { MAX_META_FILTERS } from '@/utils/metaFilters';
import { getProject } from '@/api/projects';
import TraceGroupPage, { validateTraceGroupSearch } from './TraceGroupPage';
import type { TraceGroupRun } from '@/types/traceGroup';

const group = {
  name: 'Fraud screening',
  environment: 'production',
  total: 10,
  errorCount: 4,
  warnCount: 1,
  topReason: 'Block threshold (≥60)',
  p50DurationMs: 20,
  p95DurationMs: 30,
  lastSeen: new Date().toISOString(),
  lastStatus: 'ok' as const,
  trend: { total: 8, errorCount: 4, warnCount: 0 }
};

const summary = {
  group,
  daily: [],
  tags: [
    {
      key: 'country',
      total: 10,
      distinct: 2,
      values: [
        { value: 'AU', count: 7 },
        { value: 'NZ', count: 3 }
      ]
    }
  ]
};

const run: TraceGroupRun = {
  id: 'trace-1',
  durationMs: 25,
  metadata: { country: 'AU' },
  dateCreated: new Date().toISOString(),
  dateExpires: new Date(Date.now() + 6 * 86_400_000).toISOString(),
  alertStatus: 'error',
  reason: 'Block threshold (≥60)'
};

const runsPage = (data: (typeof run)[], total = data.length) => ({
  data,
  meta: { total, page: 1, pageSize: 20, totalPages: Math.ceil(total / 20) }
});

// Navigations pass `search` as an updater; apply it to see the result.
function lastSearch(prev: Record<string, unknown>) {
  const call = mockNavigate.mock.calls.at(-1)![0];
  return call.search(prev);
}

describe('validateTraceGroupSearch', () => {
  it('keeps well-formed params', () => {
    expect(
      validateTraceGroupSearch({
        name: 'Fraud screening',
        env: 'production',
        range: '14',
        filter: ['country:AU', ''],
        match: 'any',
        status: 'warn',
        page: '3',
        compare: 'trace-1'
      })
    ).toEqual({
      name: 'Fraud screening',
      env: 'production',
      range: 14,
      filter: ['country:AU'],
      match: 'any',
      status: 'warn',
      page: 3,
      compare: 'trace-1'
    });
  });

  it("drops anything it doesn't recognise", () => {
    expect(
      validateTraceGroupSearch({
        name: '',
        range: '9',
        filter: 'country:AU',
        // All is the default, so only any is carried.
        match: 'all',
        status: 'ok',
        page: '1'
      })
    ).toEqual({
      name: undefined,
      env: undefined,
      range: undefined,
      filter: ['country:AU'],
      match: undefined,
      status: undefined,
      // The first page is the default, so it stays out of the URL.
      page: undefined
    });
  });
});

describe('TraceGroupPage', () => {
  let queryClient: QueryClient;

  beforeEach(() => {
    vi.clearAllMocks();
    queryClient = new QueryClient({
      defaultOptions: { queries: { retry: false } }
    });
    vi.mocked(useParams).mockReturnValue({ projectSlug: 'alpha' });
    vi.mocked(useSearch).mockReturnValue({
      name: 'Fraud screening',
      env: 'production'
    });
    vi.mocked(getTraceGroupSummary).mockResolvedValue(summary);
    vi.mocked(getTraceGroupRuns).mockResolvedValue(runsPage([run]));
    vi.mocked(getTraceEnvironments).mockResolvedValue([]);
    vi.mocked(getTraceFilterKeys).mockResolvedValue([]);
    localStorage.clear();
    localStorage.setItem('recount_group_summary_open', 'true');
    sessionStorage.clear();
  });

  const wrap = (ui: React.ReactElement) =>
    render(ui, {
      wrapper: ({ children }) => (
        <QueryClientProvider client={queryClient}>
          {children}
        </QueryClientProvider>
      )
    });

  it("lists the group's runs and opens one in the trace view", async () => {
    const { findByText } = wrap(<TraceGroupPage />);

    fireEvent.click(
      await findByText('Block threshold (≥60)', { selector: 'td span' })
    );

    expect(mockNavigate).toHaveBeenLastCalledWith({
      to: '/traces/trace-1',
      params: {}
    });
  });

  it('headlines the runs against the previous period, and the error rate', async () => {
    const { findByText, getByText, getAllByText } = wrap(<TraceGroupPage />);

    expect(await findByText('+2 vs previous 7d')).toBeInTheDocument();
    expect(getAllByText('40%')).toHaveLength(2);
    expect(getByText('4 errors')).toBeInTheDocument();
  });

  it('keeps the charts shut until asked for, with the headline numbers on show, and remembers', async () => {
    localStorage.removeItem('recount_group_summary_open');
    const { findByRole, queryByText, getByText } = wrap(<TraceGroupPage />);

    const toggle = await findByRole('button', { name: 'Show charts' });
    expect(toggle).toHaveAttribute('aria-expanded', 'false');
    expect(getByText('40%')).toBeInTheDocument();
    expect(queryByText('+2 vs previous 7d')).toBeNull();

    fireEvent.click(toggle);

    expect(getByText('+2 vs previous 7d')).toBeInTheDocument();
    expect(localStorage.getItem('recount_group_summary_open')).toBe('true');
  });

  it('refetches the group and its runs on refresh', async () => {
    const { findByText } = wrap(<TraceGroupPage />);
    await findByText('Block threshold (≥60)', { selector: 'td span' });
    vi.mocked(getTraceGroupSummary).mockClear();
    vi.mocked(getTraceGroupRuns).mockClear();

    fireEvent.click(screen.getByRole('button', { name: 'Refresh' }));

    await waitFor(() => {
      expect(getTraceGroupSummary).toHaveBeenCalledTimes(1);
      expect(getTraceGroupRuns).toHaveBeenCalledTimes(1);
    });
  });

  it('narrows the page to a value picked from the metadata', async () => {
    const { findByTitle } = wrap(<TraceGroupPage />);

    fireEvent.click(await findByTitle('Only traces where country is AU'));

    expect(lastSearch({}).filter).toEqual(['country:AU']);
  });

  it("says how each run turned out, with the reason when there's one", async () => {
    vi.mocked(getTraceGroupRuns).mockResolvedValue(
      runsPage([
        run,
        { ...run, id: 'trace-2', alertStatus: null, reason: null }
      ])
    );
    const { findAllByRole } = wrap(<TraceGroupPage />);

    const [, failed, completed] = await findAllByRole('row');
    expect(failed).toHaveTextContent('FailedBlock threshold (≥60)');
    expect(completed).toHaveTextContent('Completed');
  });

  it('only shows metadata that differs between the runs', async () => {
    vi.mocked(getTraceGroupRuns).mockResolvedValue(
      runsPage([
        { ...run, metadata: { country: 'AU', batch: '1' } },
        { ...run, id: 'trace-2', metadata: { country: 'AU', batch: '2' } }
      ])
    );
    const { findAllByText, queryByText } = wrap(<TraceGroupPage />);

    expect(await findAllByText('batch', { selector: 'td span' })).toHaveLength(
      2
    );
    expect(queryByText('country', { selector: 'td span' })).toBeNull();
  });

  it('drops the metadata column when every run shares the same', async () => {
    const { findByRole, queryByRole } = wrap(<TraceGroupPage />);

    await findByRole('columnheader', { name: 'Outcome' });
    expect(queryByRole('columnheader', { name: 'Metadata' })).toBeNull();
  });

  it('warns about a run that is about to expire', async () => {
    vi.mocked(getTraceGroupRuns).mockResolvedValue(
      runsPage([
        {
          ...run,
          dateExpires: new Date(Date.now() + 3 * 3_600_000).toISOString()
        }
      ])
    );
    const { findByText } = wrap(<TraceGroupPage />);

    expect(await findByText(/Expires in 3 hours/)).toBeInTheDocument();
  });

  it('asks for the group exactly, within the range and filters', async () => {
    vi.mocked(useSearch).mockReturnValue({
      name: 'Fraud screening',
      env: 'production',
      range: 14,
      filter: ['country:AU'],
      status: 'error',
      page: 2
    });
    const { findByRole } = wrap(<TraceGroupPage />);
    await findByRole('heading', { name: 'Traces' });

    expect(getTraceGroupRuns).toHaveBeenCalledWith(
      'token',
      'acme',
      'alpha',
      expect.objectContaining({
        name: 'Fraud screening',
        environment: 'production',
        filter: ['country:AU'],
        status: 'error',
        page: 2
      })
    );
  });

  it("covers the range's days in the project's timezone, ending today", async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    // Already Sunday 11 Oct in Sydney.
    vi.setSystemTime(new Date('2026-10-10T20:00:00.000Z'));
    vi.mocked(useSearch).mockReturnValue({ name: 'Fraud screening' });
    const { findByRole } = wrap(<TraceGroupPage />);
    await findByRole('heading', { name: 'Traces' });
    vi.useRealTimers();

    for (const fetcher of [getTraceGroupSummary, getTraceGroupRuns]) {
      expect(fetcher).toHaveBeenCalledWith(
        'token',
        'acme',
        'alpha',
        expect.objectContaining({
          from: '2026-10-05',
          to: '2026-10-11',
          timezone: 'Australia/Sydney'
        })
      );
    }
  });

  it('switching status goes back to the first page', async () => {
    vi.mocked(useSearch).mockReturnValue({
      name: 'Fraud screening',
      page: 3
    });
    const { findByText } = wrap(<TraceGroupPage />);

    fireEvent.click(await findByText('Errors'));

    expect(mockNavigate.mock.calls.at(-1)![0].replace).toBe(true);
    expect(lastSearch({ name: 'Fraud screening', page: 3 })).toEqual({
      name: 'Fraud screening',
      page: undefined,
      status: 'error'
    });
  });

  it('narrows to a metadata value, replacing any filter on the same key', async () => {
    vi.mocked(useSearch).mockReturnValue({
      name: 'Fraud screening',
      filter: ['country:NZ', 'customer:ACME']
    });
    const { findByLabelText } = wrap(<TraceGroupPage />);

    fireEvent.click(await findByLabelText('country: AU'));

    expect(lastSearch({}).filter).toEqual(['customer:ACME', 'country:AU']);
  });

  it('asks for runs matching any of the filters when switched to', async () => {
    vi.mocked(useSearch).mockReturnValue({
      name: 'Fraud screening',
      env: 'production',
      filter: ['country:AU', 'customer:ACME'],
      match: 'any'
    });
    wrap(<TraceGroupPage />);

    await waitFor(() =>
      expect(getTraceGroupRuns).toHaveBeenCalledWith(
        'token',
        'acme',
        'alpha',
        expect.objectContaining({
          filter: ['country:AU', 'customer:ACME'],
          match: 'any'
        })
      )
    );
    expect(getTraceGroupSummary).toHaveBeenCalledWith(
      'token',
      'acme',
      'alpha',
      expect.objectContaining({ match: 'any' })
    );
  });

  it('switches its filters from all to any', async () => {
    vi.mocked(useSearch).mockReturnValue({
      name: 'Fraud screening',
      filter: ['country:AU', 'customer:ACME']
    });
    const { findByRole } = wrap(<TraceGroupPage />);

    fireEvent.click(
      await findByRole('button', { name: /^Matching all filters/ })
    );

    expect(
      lastSearch({ filter: ['country:AU', 'customer:ACME'], page: 2 })
    ).toEqual({
      filter: ['country:AU', 'customer:ACME'],
      match: 'any',
      page: undefined
    });
  });

  it('carries any back to the list with its filters', async () => {
    vi.mocked(useSearch).mockReturnValue({
      name: 'Fraud screening',
      env: 'production',
      filter: ['country:AU', 'customer:ACME'],
      match: 'any'
    });
    const { findByRole } = wrap(<TraceGroupPage />);

    fireEvent.click(await findByRole('button', { name: 'Traces' }));

    expect(mockNavigate.mock.calls.at(-1)![0].search).toEqual({
      filter: ['country:AU', 'customer:ACME'],
      match: 'any',
      page: 1
    });
  });

  it("doesn't carry any back to the list once its filters are gone", async () => {
    vi.mocked(useSearch).mockReturnValue({
      name: 'Fraud screening',
      match: 'any'
    });
    const { findByRole } = wrap(<TraceGroupPage />);

    fireEvent.click(await findByRole('button', { name: 'Traces' }));

    expect(mockNavigate.mock.calls.at(-1)![0].search.match).toBeUndefined();
  });

  describe('at the filter limit', () => {
    const others = (n: number) =>
      Array.from({ length: n }, (_, i) => `k${i}:v`);

    it("won't narrow by a new key, and says why", async () => {
      vi.mocked(useSearch).mockReturnValue({
        name: 'Fraud screening',
        filter: others(MAX_META_FILTERS)
      });
      const { findByLabelText, getByText } = wrap(<TraceGroupPage />);

      const value = await findByLabelText('country: AU');
      fireEvent.click(value);

      expect(mockNavigate).not.toHaveBeenCalled();
      expect(value).toHaveAttribute('aria-disabled', 'true');
      expect(
        getByText(/Remove one to narrow by another key/)
      ).toBeInTheDocument();
    });

    it('still swaps the value of a key already filtered on', async () => {
      vi.mocked(useSearch).mockReturnValue({
        name: 'Fraud screening',
        filter: [...others(MAX_META_FILTERS - 1), 'country:NZ']
      });
      const { findByLabelText, queryByText } = wrap(<TraceGroupPage />);

      fireEvent.click(await findByLabelText('country: AU'));

      expect(lastSearch({}).filter).toEqual([
        ...others(MAX_META_FILTERS - 1),
        'country:AU'
      ]);
      expect(queryByText(/Remove one to narrow by another key/)).toBeNull();
    });
  });

  it('removes a filter from its chip', async () => {
    vi.mocked(useSearch).mockReturnValue({
      name: 'Fraud screening',
      filter: ['country:AU']
    });
    const { findByLabelText } = wrap(<TraceGroupPage />);

    fireEvent.click(await findByLabelText('Remove country: AU'));

    expect(lastSearch({ filter: ['country:AU'] }).filter).toBeUndefined();
  });

  it("says so when the project can't be loaded", async () => {
    vi.mocked(getProject).mockRejectedValueOnce(new Error('boom'));
    vi.mocked(useSearch).mockReturnValue({ name: 'Fraud screening' });
    const { findByText } = wrap(<TraceGroupPage />);

    expect(await findByText("Couldn't load this group.")).toBeInTheDocument();
    expect(getTraceGroupSummary).not.toHaveBeenCalled();
  });

  it('says when the status has no runs', async () => {
    vi.mocked(useSearch).mockReturnValue({
      name: 'Fraud screening',
      status: 'warn'
    });
    vi.mocked(getTraceGroupSummary).mockResolvedValue({
      ...summary,
      group: { ...group, warnCount: 0 }
    });
    vi.mocked(getTraceGroupRuns).mockResolvedValue(runsPage([]));
    const { findByText } = wrap(<TraceGroupPage />);

    expect(
      await findByText('No warning traces in this range.')
    ).toBeInTheDocument();
  });

  it('says how many counted runs have expired', async () => {
    vi.mocked(useSearch).mockReturnValue({ name: 'Fraud screening' });
    vi.mocked(getTraceGroupRuns).mockResolvedValue(
      runsPage([run], group.total - 3)
    );
    const { findByText } = wrap(<TraceGroupPage />);

    expect(
      await findByText("3 older traces have expired and aren't listed.")
    ).toBeInTheDocument();
  });

  // The placeholder list's total isn't this status's.
  it("doesn't count expired runs against the previous status's list", async () => {
    vi.mocked(useSearch).mockReturnValue({
      name: 'Fraud screening',
      status: 'error'
    });
    vi.mocked(getTraceGroupRuns).mockResolvedValue(
      runsPage([run], group.errorCount)
    );
    const { findByLabelText, queryByLabelText, queryByText, rerender } = wrap(
      <TraceGroupPage />
    );
    await findByLabelText('Select trace to compare');

    vi.mocked(useSearch).mockReturnValue({ name: 'Fraud screening' });
    vi.mocked(getTraceGroupRuns).mockReturnValue(new Promise(() => {}));
    rerender(<TraceGroupPage />);
    await waitFor(() =>
      expect(getTraceGroupRuns).toHaveBeenLastCalledWith(
        'token',
        'acme',
        'alpha',
        expect.objectContaining({ status: undefined })
      )
    );

    expect(queryByLabelText('Select trace to compare')).toBeInTheDocument();
    expect(queryByText(/expired and/)).toBeNull();
  });

  it('says the runs have expired rather than that there are none', async () => {
    vi.mocked(useSearch).mockReturnValue({
      name: 'Fraud screening',
      status: 'warn'
    });
    vi.mocked(getTraceGroupRuns).mockResolvedValue(runsPage([]));
    const { findByText, queryByText } = wrap(<TraceGroupPage />);

    expect(
      await findByText(
        `${group.warnCount} older trace has expired and isn't listed.`
      )
    ).toBeInTheDocument();
    expect(queryByText('No warning traces in this range.')).toBeNull();
  });

  it("draws each run's duration against the group's p95, in the accent past it", async () => {
    vi.mocked(getTraceGroupRuns).mockResolvedValue(
      runsPage([run, { ...run, id: 'trace-2', durationMs: 45 }])
    );
    const { findAllByText, container } = wrap(<TraceGroupPage />);
    await findAllByText('Block threshold (≥60)', { selector: 'td span' });

    const bars = container.querySelectorAll<HTMLElement>('[data-duration-bar]');
    expect(bars).toHaveLength(2);
    // 25ms of a 30ms p95.
    expect(bars[0].dataset.durationBar).toBe('ok');
    expect((bars[0].firstChild as HTMLElement).style.width).toBe(
      `${(25 / 30) * 100}%`
    );
    // Slower than the p95: full, and marked.
    expect(bars[1].dataset.durationBar).toBe('slow');
    expect((bars[1].firstChild as HTMLElement).style.width).toBe('100%');
  });

  it('draws no duration bar without a p95 to measure against', async () => {
    vi.mocked(getTraceGroupSummary).mockResolvedValue({
      ...summary,
      group: { ...group, p95DurationMs: null }
    } as unknown as typeof summary);
    const { findAllByText, container } = wrap(<TraceGroupPage />);
    await findAllByText('Block threshold (≥60)', { selector: 'td span' });

    expect(container.querySelector('[data-duration-bar]')).toBeNull();
  });

  it('shows an empty state once every run in the range has gone', async () => {
    vi.mocked(getTraceGroupSummary).mockResolvedValue({
      group: null,
      daily: [],
      tags: []
    });
    const { findByText } = wrap(<TraceGroupPage />);

    expect(await findByText('No traces in this range')).toBeInTheDocument();
  });

  it('reports a failed load rather than an empty group', async () => {
    vi.mocked(getTraceGroupSummary).mockRejectedValue(new Error('boom'));
    const { findByText, queryByText } = wrap(<TraceGroupPage />);

    expect(await findByText("Couldn't load this group.")).toBeInTheDocument();
    expect(queryByText('No traces in this range')).toBeNull();
  });

  it('goes back to the traces list from its breadcrumb, keeping the window and filters', async () => {
    vi.mocked(useSearch).mockReturnValue({
      name: 'Fraud screening',
      env: 'production',
      range: 14,
      filter: ['country:AU']
    });
    const { findByRole } = wrap(<TraceGroupPage />);

    fireEvent.click(await findByRole('button', { name: 'Traces' }));

    expect(mockNavigate).toHaveBeenLastCalledWith({
      to: '/traces',
      params: {},
      search: { page: 1, range: 14, filter: ['country:AU'] }
    });
  });

  it('goes back to the list as it was left - its search and view too', async () => {
    renderHook(() => useTraceMemory()).result.current.saveListSearch({
      name: 'Fraud',
      view: 'all',
      range: 7
    });
    vi.mocked(useSearch).mockReturnValue({
      name: 'Fraud screening',
      env: 'production',
      range: 14
    });
    const { findByRole } = wrap(<TraceGroupPage />);

    fireEvent.click(await findByRole('button', { name: 'Traces' }));

    expect(mockNavigate.mock.calls.at(-1)![0].search).toEqual({
      name: 'Fraud',
      view: 'all',
      range: 14,
      page: 1
    });
  });

  it('remembers its window, filters and status for a way back from a run', async () => {
    vi.mocked(useSearch).mockReturnValue({
      name: 'Fraud screening',
      env: 'production',
      range: 14,
      filter: ['country:AU'],
      status: 'error'
    });
    wrap(<TraceGroupPage />);

    expect(
      renderHook(() => useTraceMemory()).result.current.backToGroupSearch(
        'Fraud screening',
        'production',
        [new Date().toISOString()],
        'UTC'
      )
    ).toEqual({ range: 14, filter: ['country:AU'], status: 'error' });
  });

  it('keeps its filters on show, with a way to add another', async () => {
    vi.mocked(getTraceFilterKeys).mockResolvedValue(['country', 'customer']);
    const { findByRole } = wrap(<TraceGroupPage />);

    expect(
      await findByRole('button', { name: 'Add filter' })
    ).toBeInTheDocument();
  });

  it('switches to the same workflow in another environment, and remembers it', async () => {
    vi.mocked(getTraceEnvironments).mockResolvedValue([
      'production',
      'staging'
    ]);
    vi.mocked(useSearch).mockReturnValue({
      name: 'Fraud screening',
      env: 'production',
      range: 14
    });
    const { findByRole, findByText } = wrap(<TraceGroupPage />);

    fireEvent.click(await findByRole('button', { name: /Environment/ }));
    // A group has one environment, so the only "All" is the status filter's.
    const staging = await findByText('staging');
    const statusAll = within(
      screen.getByRole('group', { name: 'Show traces' })
    ).getByRole('button', { name: /^All/ });
    expect(screen.getAllByRole('button', { name: /^All/ })).toEqual([
      statusAll
    ]);
    fireEvent.click(staging);

    expect(mockNavigate.mock.calls.at(-1)![0].search).toEqual({
      name: 'Fraud screening',
      env: 'staging',
      range: 14,
      filter: []
    });
    expect(renderHook(() => useTraceMemory()).result.current.environment).toBe(
      'staging'
    );
  });

  it('bounces back to the traces list without a group name', () => {
    vi.mocked(useSearch).mockReturnValue({});
    wrap(<TraceGroupPage />);

    expect(mockNavigate).toHaveBeenCalledWith({
      to: '/traces',
      params: {},
      search: { page: 1 },
      replace: true
    });
    expect(getTraceGroupSummary).not.toHaveBeenCalled();
  });
});

describe('TraceGroupPage run comparison', () => {
  const runs = [
    { ...run, id: 'newest', dateCreated: '2026-09-24T10:00:00.000Z' },
    { ...run, id: 'middle', dateCreated: '2026-09-23T10:00:00.000Z' },
    { ...run, id: 'oldest', dateCreated: '2026-09-22T10:00:00.000Z' }
  ];

  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(useParams).mockReturnValue({ projectSlug: 'alpha' });
    vi.mocked(useSearch).mockReturnValue({ name: 'Fraud screening' });
    vi.mocked(getTraceGroupSummary).mockResolvedValue(summary);
    vi.mocked(getTraceGroupRuns).mockResolvedValue(runsPage(runs));
  });

  const renderPage = () =>
    render(<TraceGroupPage />, {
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

  const checkboxes = () =>
    screen.findAllByRole('checkbox', { name: 'Select trace to compare' });

  const compare = () =>
    userEvent.click(screen.getByRole('button', { name: 'Compare 2 traces' }));

  it('compares two picked runs, oldest as A whatever the pick order', async () => {
    renderPage();
    const [newest, , oldest] = await checkboxes();

    await userEvent.click(newest);
    expect(
      screen.getByText('Select one more trace to compare')
    ).toBeInTheDocument();
    await userEvent.click(oldest);
    await compare();

    expect(mockNavigate).toHaveBeenCalledWith({
      to: '/traces/compare',
      params: {},
      search: { a: 'oldest', b: 'newest' }
    });
  });

  it('ticking a run does not open it', async () => {
    renderPage();
    const [newest] = await checkboxes();

    await userEvent.click(newest);

    expect(mockNavigate).not.toHaveBeenCalled();
  });

  it('allows at most two runs at once', async () => {
    renderPage();
    const [newest, middle, oldest] = await checkboxes();

    await userEvent.click(newest);
    await userEvent.click(middle);

    expect(oldest).toBeDisabled();
    await userEvent.click(
      screen.getByRole('button', { name: 'Clear selection' })
    );
    expect(oldest).toBeEnabled();
    expect(newest).not.toBeChecked();
  });

  it('starts with the run named in ?compare= already picked', async () => {
    vi.mocked(useSearch).mockReturnValue({
      name: 'Fraud screening',
      compare: 'newest'
    });

    renderPage();
    const [newest, , oldest] = await checkboxes();

    expect(newest).toBeChecked();
    await userEvent.click(oldest);
    await compare();
    // Still oldest-first, even though the newer run was picked first.
    expect(mockNavigate).toHaveBeenCalledWith(
      expect.objectContaining({ search: { a: 'oldest', b: 'newest' } })
    );
  });

  it('falls back to pick order when a preselected run is not listed', async () => {
    vi.mocked(useSearch).mockReturnValue({
      name: 'Fraud screening',
      compare: 'off-page'
    });

    renderPage();
    const [newest] = await checkboxes();

    await userEvent.click(newest);
    await compare();
    expect(mockNavigate).toHaveBeenCalledWith(
      expect.objectContaining({ search: { a: 'off-page', b: 'newest' } })
    );
  });
});
