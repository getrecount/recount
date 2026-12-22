import { describe, it, expect, vi, beforeEach } from 'vitest';
import {
  render,
  renderHook,
  screen,
  fireEvent,
  waitFor
} from '@testing-library/react';

vi.mock('@tanstack/react-router', () => ({
  useSearch: vi.fn(() => ({})),
  useParams: vi.fn(() => ({ projectSlug: 'energy' }))
}));

vi.mock('@/components/Skeleton', () => ({
  useMinLoadingTime: (pending: boolean) => pending,
  TableSkeleton: () => null
}));

const mockNavigate = vi.hoisted(() => vi.fn());
const mockTraceGroupTarget = vi.hoisted(() =>
  vi.fn((name: string) => ({ to: `/acme/group/${name}` }))
);
vi.mock('@/hooks/usePortalAwareNav', () => ({
  usePortalAwareNav: () => ({
    navigate: mockNavigate,
    tracesTarget: () => ({ to: '/acme/traces', params: {} }),
    traceGroupTarget: mockTraceGroupTarget
  })
}));

const hooks = vi.hoisted(() => ({
  useProjectDays: vi.fn(),
  useTraceDailyStats: vi.fn(),
  useTraceEnvironments: vi.fn(),
  useTraceFilterKeys: vi.fn(),
  useTraceGroups: vi.fn()
}));
vi.mock('@/hooks/useTraceData', () => hooks);

import { useSearch } from '@tanstack/react-router';
import { useTraceMemory } from '@/hooks/useTraceMemory';
import PortalTracesPage from './PortalTracesPage';

const remembered = () => renderHook(() => useTraceMemory()).result.current;
import {
  daysInclusive,
  periodDates,
  todayIn,
  type TracePeriod
} from '@/utils/traceRange';

// The real day arithmetic, with the project (and its timezone) stood in.
const projectTimezone = vi.hoisted(() => ({ current: 'UTC' }));
function projectDays(period: TracePeriod) {
  const timezone = projectTimezone.current;
  const today = todayIn(timezone);
  const { from, to } = periodDates(period, today);
  return {
    project: { data: { timezone }, isPending: false, isError: false },
    timezone,
    today,
    from,
    to,
    dayCount: daysInclusive(from, to),
    ready: true
  };
}
import type { TraceGroup } from '@/types/traceGroup';

function group(overrides: Partial<TraceGroup>): TraceGroup {
  return {
    name: 'Bill comparison',
    environment: 'Pre-production',
    topReason: null,
    p50DurationMs: 236,
    p95DurationMs: 1220,
    lastSeen: new Date(Date.now() - 2 * 86_400_000).toISOString(),
    lastStatus: 'ok',
    total: 18,
    errorCount: 0,
    warnCount: 0,
    trend: { total: 1, errorCount: 0, warnCount: 0 },
    ...overrides
  };
}

function withGroups(groups: TraceGroup[]) {
  hooks.useTraceGroups.mockReturnValue({
    data: groups,
    isPending: false,
    isError: false
  });
}

describe('PortalTracesPage', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(useSearch).mockReturnValue({});
    projectTimezone.current = 'UTC';
    hooks.useProjectDays.mockImplementation(projectDays);
    hooks.useTraceDailyStats.mockReturnValue({ data: [] });
    hooks.useTraceEnvironments.mockReturnValue({ data: [] });
    hooks.useTraceFilterKeys.mockReturnValue({ data: [] });
    localStorage.clear();
    sessionStorage.clear();
  });

  it('shows the environment last picked when the link names none', () => {
    remembered().setEnvironment('Production');
    hooks.useTraceEnvironments.mockReturnValue({
      data: ['Production', 'Pre-production']
    });
    withGroups([group({})]);
    render(<PortalTracesPage />);

    expect(hooks.useTraceGroups).toHaveBeenLastCalledWith(
      expect.objectContaining({ environment: 'Production' }),
      true
    );
  });

  it('remembers a picked environment', () => {
    hooks.useTraceEnvironments.mockReturnValue({
      data: ['Production', 'Pre-production']
    });
    withGroups([group({})]);
    render(<PortalTracesPage />);

    fireEvent.click(screen.getByRole('button', { name: /Environment/ }));
    fireEvent.click(screen.getByRole('button', { name: 'Pre-production' }));

    expect(remembered().environment).toBe('Pre-production');
  });

  it("asks for workflows matching any of the filters' keys", () => {
    vi.mocked(useSearch).mockReturnValue({
      filter: ['state:NSW', 'plan:Saver'],
      match: 'any'
    });
    withGroups([group({})]);
    render(<PortalTracesPage />);

    expect(hooks.useTraceGroups).toHaveBeenLastCalledWith(
      expect.objectContaining({
        filter: ['state:NSW', 'plan:Saver'],
        match: 'any'
      }),
      true
    );
  });

  it('keeps its search for the way back from a workflow', async () => {
    vi.mocked(useSearch).mockReturnValue({
      name: 'Bill',
      filter: ['state:NSW'],
      range: 14
    });
    withGroups([group({})]);
    render(<PortalTracesPage />);

    await waitFor(() =>
      expect(remembered().backToListSearch()).toEqual({
        name: 'Bill',
        filter: ['state:NSW'],
        range: 14,
        page: 1
      })
    );
  });

  it('opens with how the period went', () => {
    withGroups([
      group({}),
      group({
        name: 'Postcode comparison',
        total: 2,
        trend: { total: 0, errorCount: 0, warnCount: 0 }
      })
    ]);
    render(<PortalTracesPage />);
    expect(screen.getByRole('heading', { level: 1 }).textContent).toBe(
      '20 runs in the last 7 days. None failed.'
    );
    expect(screen.getByText('All running normally')).toBeInTheDocument();
  });

  it('lists each workflow with its runs, trend and last run', () => {
    withGroups([group({})]);
    render(<PortalTracesPage />);
    expect(screen.getByText('18 runs')).toBeInTheDocument();
    expect(screen.getByText('+17 on previous 7d')).toBeInTheDocument();
    expect(screen.getByText('236ms')).toBeInTheDocument();
    expect(screen.getByText('2 days ago')).toBeInTheDocument();
  });

  it('counts past issues quietly, without calling them out', () => {
    withGroups([group({ errorCount: 3, topReason: 'Supplier API timed out' })]);
    render(<PortalTracesPage />);
    expect(screen.getAllByText('3 failed').length).toBeGreaterThan(0);
    expect(screen.queryByText('Supplier API timed out')).toBeNull();
    expect(screen.queryByText('Its latest run failed.')).toBeNull();
    expect(screen.getByText('All running normally')).toBeInTheDocument();
  });

  it('calls out a workflow whose latest run failed, and opens it', () => {
    withGroups([group({ errorCount: 3, lastStatus: 'error' })]);
    render(<PortalTracesPage />);
    expect(screen.getByText('Needs attention')).toBeInTheDocument();
    fireEvent.click(
      screen.getByRole('button', { name: /Its latest run failed/ })
    );
    expect(mockNavigate).toHaveBeenCalledWith({
      to: '/acme/group/Bill comparison'
    });
  });

  it('opens a workflow when its row is clicked', () => {
    withGroups([group({})]);
    render(<PortalTracesPage />);
    fireEvent.click(screen.getByRole('button', { name: /Bill comparison/ }));
    expect(mockNavigate).toHaveBeenCalledWith({
      to: '/acme/group/Bill comparison'
    });
  });

  it('covers days picked on the calendar, and opens a workflow over them', () => {
    vi.mocked(useSearch).mockReturnValue({
      from: '2026-09-01',
      to: '2026-09-10'
    });
    withGroups([
      group({ total: 5, trend: { total: 2, errorCount: 0, warnCount: 0 } })
    ]);
    render(<PortalTracesPage />);

    expect(hooks.useProjectDays).toHaveBeenCalledWith({
      from: '2026-09-01',
      to: '2026-09-10'
    });
    expect(screen.getByRole('heading', { level: 1 }).textContent).toContain(
      'between 1 and 10 Sep'
    );
    expect(
      screen.getByRole('button', { name: /^Dates: 1–10 Sep/ })
    ).toHaveAttribute('aria-pressed', 'true');
    // Against the ten days before.
    expect(screen.getByText('+3 on previous 10d')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: /Bill comparison/ }));
    expect(mockTraceGroupTarget).toHaveBeenCalledWith(
      'Bill comparison',
      'Pre-production',
      expect.objectContaining({ from: '2026-09-01', to: '2026-09-10' })
    );
  });

  it('suggests a longer period when nothing ran in this one', () => {
    withGroups([]);
    render(<PortalTracesPage />);
    expect(
      screen.getByText(
        'Nothing ran in this period. Choose a longer one to look further back.'
      )
    ).toBeInTheDocument();
  });

  it('tells a search with no matches apart from a quiet period', () => {
    vi.mocked(useSearch).mockReturnValue({ name: 'zzz' });
    withGroups([group({})]);
    render(<PortalTracesPage />);
    expect(
      screen.getByText(
        'No traces match your search. Try a shorter name, or clear the filters.'
      )
    ).toBeInTheDocument();
  });

  it("counts the list and the strip over the same days, in the project's timezone", () => {
    projectTimezone.current = 'Australia/Sydney';
    withGroups([group({})]);
    render(<PortalTracesPage />);
    const today = todayIn('Australia/Sydney');
    const [groupParams] = hooks.useTraceGroups.mock.calls[0];
    const [dailyParams] = hooks.useTraceDailyStats.mock.calls[0];
    expect(groupParams).toMatchObject({
      to: today,
      timezone: 'Australia/Sydney'
    });
    expect(dailyParams).toMatchObject({
      from: groupParams.from,
      to: today,
      timezone: 'Australia/Sydney'
    });
  });

  it('falls back to a week for a range it does not offer', () => {
    vi.mocked(useSearch).mockReturnValue({ range: 'abc' });
    withGroups([group({})]);
    render(<PortalTracesPage />);
    expect(screen.getByRole('button', { name: 'Last 7 days' })).toHaveAttribute(
      'aria-pressed',
      'true'
    );
    expect(screen.getByRole('heading', { level: 1 }).textContent).toContain(
      'in the last 7 days'
    );
  });

  it("says so when the project can't be loaded, rather than waiting forever", () => {
    hooks.useProjectDays.mockImplementation((period: TracePeriod) => ({
      ...projectDays(period),
      project: { data: undefined, isPending: false, isError: true },
      ready: false
    }));
    hooks.useTraceGroups.mockReturnValue({
      data: undefined,
      isPending: true,
      isError: false
    });
    render(<PortalTracesPage />);
    expect(
      screen.getByText(
        "Traces couldn't be loaded. Refresh the page to try again."
      )
    ).toBeInTheDocument();
  });
});
