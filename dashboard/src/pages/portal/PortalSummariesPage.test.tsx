import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';

vi.mock('@/components/Skeleton', () => ({
  useMinLoadingTime: (pending: boolean) => pending
}));

const mockNavigate = vi.hoisted(() => vi.fn());
vi.mock('@/hooks/usePortalAwareNav', () => ({
  usePortalAwareNav: () => ({
    navigate: mockNavigate,
    traceGroupTarget: (name: string) => ({ to: `/acme/group/${name}` })
  })
}));

const hooks = vi.hoisted(() => ({
  useProjectDays: vi.fn(),
  useTraceDailyStats: vi.fn(),
  useTraceEnvironments: vi.fn(),
  useTraceGroups: vi.fn()
}));
vi.mock('@/hooks/useTraceData', () => hooks);

import PortalSummariesPage from './PortalSummariesPage';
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

const today = todayIn('UTC');

describe('PortalSummariesPage', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    projectTimezone.current = 'UTC';
    hooks.useProjectDays.mockImplementation(projectDays);
    hooks.useTraceEnvironments.mockReturnValue({ data: [] });
  });

  function withDay(counts: { errorCount: number; warnCount: number }) {
    hooks.useTraceDailyStats.mockReturnValue({
      data: [{ date: today, total: 6, totalSpans: 40, ...counts }],
      isPending: false,
      isError: false
    });
  }

  it('shows totals, and an all-clear when nothing went wrong', () => {
    withDay({ errorCount: 0, warnCount: 0 });
    hooks.useTraceGroups.mockReturnValue({ data: [], isPending: false });
    render(<PortalSummariesPage />);
    expect(screen.getByText('Steps recorded')).toBeInTheDocument();
    expect(screen.getByText('40')).toBeInTheDocument();
    expect(
      screen.getByText('Nothing failed or warned in this period.')
    ).toBeInTheDocument();
    // No key for a series the chart doesn't have.
    expect(screen.queryByText('Failed', { selector: 'span' })).toBeNull();
  });

  it('says what each figure counts', () => {
    withDay({ errorCount: 1, warnCount: 0 });
    hooks.useTraceGroups.mockReturnValue({ data: [], isPending: false });
    render(<PortalSummariesPage />);
    for (const description of [
      'Each time a workflow ran in this period.',
      'The individual steps those runs took on the way to a result.',
      'Runs where a step reported an error.',
      'Runs that finished but flagged something to check.'
    ]) {
      expect(screen.getByText(description)).toBeInTheDocument();
    }
  });

  it('lists recurring issues by reason, and opens one', () => {
    withDay({ errorCount: 2, warnCount: 0 });
    hooks.useTraceGroups.mockReturnValue({
      isPending: false,
      data: [
        {
          name: 'Bill comparison',
          environment: null,
          topReason: 'Supplier API timed out',
          total: 6,
          errorCount: 2,
          warnCount: 0
        }
      ]
    });
    render(<PortalSummariesPage />);
    expect(screen.getByText('Failed, 33% of runs')).toBeInTheDocument();
    fireEvent.click(
      screen.getByRole('button', { name: /Supplier API timed out/ })
    );
    expect(mockNavigate).toHaveBeenCalledWith({
      to: '/acme/group/Bill comparison'
    });
  });

  it("says so when failures can't be loaded, rather than giving the all-clear", () => {
    withDay({ errorCount: 2, warnCount: 0 });
    hooks.useTraceGroups.mockReturnValue({
      data: undefined,
      isPending: false,
      isError: true
    });
    render(<PortalSummariesPage />);
    expect(
      screen.getByText(
        "Failures and warnings couldn't be loaded. Refresh the page to try again."
      )
    ).toBeInTheDocument();
    expect(
      screen.queryByText('Nothing failed or warned in this period.')
    ).toBeNull();
  });

  it('asks for the issues over the same days as the totals', () => {
    withDay({ errorCount: 0, warnCount: 0 });
    hooks.useTraceGroups.mockReturnValue({ data: [], isPending: false });
    render(<PortalSummariesPage />);
    expect(hooks.useTraceGroups.mock.calls[0][0]).toEqual(
      hooks.useTraceDailyStats.mock.calls[0][0]
    );
  });
});
