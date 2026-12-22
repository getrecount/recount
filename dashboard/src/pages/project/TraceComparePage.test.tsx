import { describe, it, expect, vi, beforeEach } from 'vitest';
import {
  render,
  renderHook,
  screen,
  waitFor,
  within
} from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';

vi.mock('@tanstack/react-router', () => ({
  useParams: vi.fn(),
  useNavigate: vi.fn(),
  useRouter: vi.fn(),
  useSearch: vi.fn()
}));

vi.mock('@/auth', () => ({
  useAuth: () => ({ getToken: vi.fn().mockResolvedValue('token') })
}));

vi.mock('@/components/Skeleton', () => ({
  default: () => null,
  useMinLoadingTime: () => false
}));

vi.mock('@/api/projects', () => ({
  getProject: vi.fn().mockResolvedValue({ timezone: 'UTC' })
}));

vi.mock('@/api/traces', () => ({
  getTrace: vi.fn()
}));

// On a portal the team comes from the hostname, not the path.
vi.mock('@/contexts/TeamContext', () => ({
  useResolvedTeamId: vi.fn()
}));

import {
  useNavigate,
  useParams,
  useRouter,
  useSearch
} from '@tanstack/react-router';
import { getTrace } from '@/api/traces';
import { useResolvedTeamId } from '@/contexts/TeamContext';
import { ApiError } from '@/api/client';
import type { Span, TraceDetail } from '@/types/trace';
import { useTraceMemory } from '@/hooks/useTraceMemory';
import TraceComparePage from './TraceComparePage';

let nextId = 0;

function span(
  order: number,
  name: string,
  overrides: Partial<Span> = {}
): Span {
  return {
    id: `span-${nextId++}`,
    type: 'json',
    name,
    description: null,
    input: null,
    output: null,
    metadata: null,
    alerts: null,
    durationMs: 3,
    order,
    parentOrder: null,
    visibility: 'portal',
    ...overrides
  } as Span;
}

function message(order: number, name: string, text: string): Span {
  return span(order, name, {
    type: 'message',
    output: { text, level: 'info' }
  } as Partial<Span>);
}

function trace(id: string, spans: Span[]): TraceDetail {
  return {
    id,
    name: 'claim_assessment',
    environment: 'production',
    durationMs: 40,
    sandbox: false,
    dateCreated: '2026-09-01T10:00:00.000Z',
    dateExpires: '2026-12-01T10:00:00.000Z',
    alertStatus: null,
    metadata: null,
    spans
  };
}

describe('TraceComparePage', () => {
  const mockNavigate = vi.fn();
  let queryClient: QueryClient;

  beforeEach(() => {
    vi.clearAllMocks();
    queryClient = new QueryClient({
      defaultOptions: { queries: { retry: false } }
    });
    vi.mocked(useNavigate).mockReturnValue(mockNavigate);
    vi.mocked(useRouter).mockReturnValue({
      history: { back: vi.fn() }
    } as never);
    vi.mocked(useParams).mockReturnValue({
      teamId: 'my-team',
      projectSlug: 'my-project'
    });
    vi.mocked(useSearch).mockReturnValue({ a: 'run-a', b: 'run-b' });
    vi.mocked(useResolvedTeamId).mockReturnValue('my-team');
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

  function mockRuns(a: TraceDetail | Error, b: TraceDetail | Error) {
    vi.mocked(getTrace).mockImplementation(async (...args) => {
      const result = args[3] === 'run-a' ? a : b;
      if (result instanceof Error) {
        throw result;
      }
      return result;
    });
  }

  it('leads with a changed outcome, word by word', async () => {
    mockRuns(
      trace('run-a', [
        span(0, 'credit_check', { output: { score: 710 } }),
        message(1, 'decision', 'Claim approved')
      ]),
      trace('run-b', [
        span(0, 'credit_check', { output: { score: 610 } }),
        message(1, 'decision', 'Claim declined')
      ])
    );

    wrap(<TraceComparePage />);

    expect(await screen.findByText('Outcome changed')).toBeInTheDocument();
    // In the outcome, and again in the step's own summary.
    expect(
      screen.getAllByText('approved', { selector: 'del' }).length
    ).toBeGreaterThan(0);
    expect(
      screen.getAllByText('declined', { selector: 'ins' }).length
    ).toBeGreaterThan(0);
    expect(
      screen.getByRole('button', { name: /First difference at credit_check/ })
    ).toBeInTheDocument();
    expect(screen.getByText('2 changed')).toBeInTheDocument();
  });

  it('summarises a changed step in plain values', async () => {
    mockRuns(
      trace('run-a', [
        span(0, 'discount', { output: { pct: 12 } }),
        message(1, 'decision', 'Quoted')
      ]),
      trace('run-b', [
        span(0, 'discount', { output: { pct: 15 } }),
        message(1, 'decision', 'Quoted')
      ])
    );

    wrap(<TraceComparePage />);

    expect(
      await screen.findByText('Same outcome, different path')
    ).toBeInTheDocument();
    expect(screen.getByText('pct')).toBeInTheDocument();
    expect(screen.getByText('+25%')).toBeInTheDocument();
    // The raw path table stays hidden until asked for.
    expect(screen.queryByRole('table')).not.toBeInTheDocument();

    await userEvent.click(
      screen.getByRole('button', { name: 'Show raw differences' })
    );
    const raw = screen.getByRole('table');
    expect(
      within(raw).getByRole('columnheader', { name: /Trace B/ })
    ).toBeInTheDocument();
    expect(within(raw).getByText('+3 (+25%)')).toBeInTheDocument();
  });

  it('keeps the outcome the same when only the last step’s input changed', async () => {
    mockRuns(
      trace('run-a', [
        span(0, 'post', { input: { amount: 365 }, output: { rowCount: 1 } })
      ]),
      trace('run-b', [
        span(0, 'post', { input: { amount: 962 }, output: { rowCount: 1 } })
      ])
    );

    wrap(<TraceComparePage />);

    expect(
      await screen.findByText('Same outcome, different path')
    ).toBeInTheDocument();
    expect(screen.queryByText('Outcome changed')).not.toBeInTheDocument();
  });

  it('reports runs that ended on different steps', async () => {
    mockRuns(
      trace('run-a', [span(0, 'load'), message(1, 'approve', 'Approved')]),
      trace('run-b', [
        span(0, 'load'),
        message(1, 'refer', 'Sent to underwriter')
      ])
    );

    wrap(<TraceComparePage />);

    expect(
      await screen.findByText('Ended on different steps')
    ).toBeInTheDocument();
    expect(screen.getAllByText('Sent to underwriter').length).toBeGreaterThan(
      0
    );
    expect(screen.getByText('Not in trace A')).toBeInTheDocument();
    expect(screen.getByText('Not in trace B')).toBeInTheDocument();
  });

  it('expands a step on both sides at once', async () => {
    const step = (pct: number) =>
      span(0, 'discount', {
        description: 'Volume discount rule',
        output: { pct }
      });
    mockRuns(trace('run-a', [step(12)]), trace('run-b', [step(15)]));

    wrap(<TraceComparePage />);
    await screen.findByText('Outcome changed');
    expect(screen.queryByText('Volume discount rule')).not.toBeInTheDocument();

    const [aStep] = screen.getAllByRole('button', { name: /^discount/ });
    await userEvent.click(aStep);

    expect(screen.getAllByText('Volume discount rule')).toHaveLength(2);
  });

  it('folds identical steps away, and draws them once', async () => {
    const steps = [
      span(0, 'one'),
      span(1, 'two'),
      span(2, 'three'),
      message(3, 'decision', 'Approved')
    ];
    mockRuns(trace('run-a', steps), trace('run-b', steps));

    wrap(<TraceComparePage />);

    expect(await screen.findByText('Identical traces')).toBeInTheDocument();
    await userEvent.click(
      screen.getByRole('button', { name: /4 identical steps/ })
    );
    expect(screen.getAllByText('two')).toHaveLength(1);
  });

  it('keeps an identical group browsable, closed by default', async () => {
    const steps = [
      span(0, 'risk_checks', { type: 'group' }),
      span(1, 'velocity', { parentOrder: 0 } as Partial<Span>),
      span(2, 'geo', { parentOrder: 0 } as Partial<Span>),
      span(3, 'discount', { output: { pct: 12 } })
    ];
    mockRuns(
      trace('run-a', steps),
      trace('run-b', [
        ...steps.slice(0, 3),
        span(3, 'discount', { output: { pct: 15 } })
      ])
    );

    wrap(<TraceComparePage />);
    await userEvent.click(
      await screen.findByRole('button', { name: /risk_checks/ })
    );

    expect(screen.getByText('velocity')).toBeInTheDocument();
    expect(screen.getByText('geo')).toBeInTheDocument();
  });

  it("doesn't call runs identical when their details differ", async () => {
    const steps = [message(0, 'decision', 'Approved')];
    mockRuns(
      { ...trace('run-a', steps), metadata: null },
      { ...trace('run-b', steps), metadata: { region: 'EU' } }
    );

    wrap(<TraceComparePage />);

    expect(await screen.findByText('Same outcome')).toBeInTheDocument();
    expect(screen.queryByText('Identical traces')).not.toBeInTheDocument();
    // Metadata that only one run has shows under a name, not a blank label.
    expect(screen.getByText('metadata')).toBeInTheDocument();
  });

  it('lays out differing run details side by side, with numeric changes', async () => {
    const steps = [message(0, 'decision', 'Approved')];
    mockRuns(
      {
        ...trace('run-a', steps),
        metadata: { amount: 100, lender: 'Corella' }
      },
      {
        ...trace('run-b', steps),
        metadata: { amount: 150, lender: 'Tidewell' }
      }
    );

    wrap(<TraceComparePage />);

    const table = await screen.findByRole('table');
    const row = (name: RegExp) =>
      within(table)
        .getAllByRole('row')
        .find((r) => name.test(r.textContent ?? ''))!;
    expect(
      within(table).getByRole('columnheader', { name: /Trace A/ })
    ).toBeInTheDocument();
    expect(
      within(table).getByRole('columnheader', { name: 'Change' })
    ).toBeInTheDocument();
    expect(
      within(row(/amount/i))
        .getAllByRole('cell')
        .map((c) => c.textContent)
    ).toEqual(['amount', '100', '150', '+50 (+50%)']);
    // Text values have no difference to spell out.
    expect(
      within(row(/lender/i))
        .getAllByRole('cell')
        .map((c) => c.textContent)
    ).toEqual(['lender', 'Corella', 'Tidewell', '']);
  });

  it('fetches both runs through the portal when in one', async () => {
    vi.mocked(useParams).mockReturnValue({
      projectSlug: 'my-project',
      portalSlug: 'acme'
    });
    mockRuns(trace('run-a', []), trace('run-b', []));

    wrap(<TraceComparePage />);

    await waitFor(() => expect(getTrace).toHaveBeenCalledTimes(2));
    for (const call of vi.mocked(getTrace).mock.calls) {
      expect(call[5]).toBe('acme');
    }
    await userEvent.click(await screen.findByRole('button', { name: /Swap/ }));
    expect(mockNavigate).toHaveBeenCalledWith(
      expect.objectContaining({
        to: '/acme/traces/compare',
        params: {},
        search: { a: 'run-b', b: 'run-a' },
        replace: true
      })
    );
  });

  it('explains an expired run instead of comparing', async () => {
    mockRuns(trace('run-a', []), new ApiError(404));

    wrap(<TraceComparePage />);

    expect(await screen.findByText(/No longer available/)).toBeInTheDocument();
    expect(screen.queryByText('Outcome')).not.toBeInTheDocument();
  });

  it('leads back to the group both runs came from', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2026-09-25T12:00:00.000Z'));
    mockRuns(
      { ...trace('run-a', []), dateCreated: '2026-09-15T12:00:00.000Z' },
      { ...trace('run-b', []), dateCreated: '2026-09-24T12:00:00.000Z' }
    );

    wrap(<TraceComparePage />);
    await userEvent.click(
      await screen.findByRole('button', { name: 'claim_assessment' })
    );

    // The older run is ten days back, so the 14-day window lists both.
    expect(mockNavigate).toHaveBeenLastCalledWith({
      to: '/$teamId/$projectSlug/traces/group',
      params: { teamId: 'my-team', projectSlug: 'my-project' },
      search: expect.objectContaining({
        name: 'claim_assessment',
        env: 'production',
        range: 14
      })
    });

    await userEvent.click(screen.getByRole('button', { name: 'Traces' }));
    expect(mockNavigate).toHaveBeenLastCalledWith({
      to: '/$teamId/$projectSlug/traces',
      params: { teamId: 'my-team', projectSlug: 'my-project' },
      search: { page: 1 }
    });
    vi.useRealTimers();
  });

  it('goes back to the group and the list as they were left', async () => {
    const memory = renderHook(() => useTraceMemory()).result.current;
    memory.saveListSearch({ name: 'claim', view: 'all' });
    memory.saveGroupSearch('claim_assessment', 'production', {
      range: 30,
      filter: ['state:NSW']
    });
    mockRuns(trace('run-a', []), trace('run-b', []));

    wrap(<TraceComparePage />);
    await userEvent.click(
      await screen.findByRole('button', { name: 'claim_assessment' })
    );
    expect(mockNavigate.mock.calls.at(-1)![0].search).toEqual(
      expect.objectContaining({ range: 30, filter: ['state:NSW'] })
    );

    await userEvent.click(screen.getByRole('button', { name: 'Traces' }));
    expect(mockNavigate.mock.calls.at(-1)![0].search).toEqual({
      name: 'claim',
      view: 'all',
      page: 1
    });
  });

  it('has no group to go back to when the runs are different decisions', async () => {
    mockRuns(trace('run-a', []), {
      ...trace('run-b', []),
      name: 'refund_review'
    });

    wrap(<TraceComparePage />);
    await screen.findByText(/different kinds of decision/);

    const nav = screen.getByRole('navigation', { name: 'Breadcrumb' });
    expect(nav.textContent).not.toContain('claim_assessment');
  });

  it('asks for two runs when one is missing', () => {
    vi.mocked(useSearch).mockReturnValue({ a: 'run-a' });

    wrap(<TraceComparePage />);

    expect(screen.getByText('Pick two traces to compare')).toBeInTheDocument();
    expect(getTrace).not.toHaveBeenCalled();
  });
});
