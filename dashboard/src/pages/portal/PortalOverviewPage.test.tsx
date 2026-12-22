import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, within } from '@testing-library/react';

import type {
  PortalOverview,
  PortalOverviewProject
} from '@/types/portalOverview';

vi.mock('@tanstack/react-router', () => ({
  Link: ({
    to,
    search,
    className,
    children
  }: {
    to: string;
    search?: Record<string, string | undefined>;
    className?: string;
    children: React.ReactNode;
  }) => {
    const query = new URLSearchParams(
      Object.entries(search ?? {}).filter(
        (entry): entry is [string, string] => entry[1] !== undefined
      )
    ).toString();
    return (
      <a href={query ? `${to}?${query}` : to} className={className}>
        {children}
      </a>
    );
  }
}));

const overview = vi.hoisted(() => ({
  data: undefined as PortalOverview | undefined,
  isError: false
}));
vi.mock('@/hooks/usePortalOverview', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/hooks/usePortalOverview')>()),
  usePortalOverview: () => ({
    ...overview,
    refetch: vi.fn(),
    isFetching: false,
    isEnabled: true
  })
}));

import PortalOverviewPage from './PortalOverviewPage';

const TODAY = '2026-12-11';

function project(
  slug: string,
  label: string,
  today: { total: number; errorCount?: number; warnCount?: number },
  extra: Partial<PortalOverviewProject> = {}
): PortalOverviewProject {
  return {
    slug,
    label,
    description: null,
    timezone: 'Europe/London',
    today: TODAY,
    days: [
      {
        date: TODAY,
        total: today.total,
        errorCount: today.errorCount ?? 0,
        warnCount: today.warnCount ?? 0,
        p50DurationMs: 420
      }
    ],
    issues: [],
    reports: [],
    ...extra
  };
}

function issue(
  name: string,
  counts: { errorCount?: number; warnCount?: number },
  topReason: string | null = null
) {
  return {
    name,
    environment: null,
    topReason,
    errorCount: counts.errorCount ?? 0,
    warnCount: counts.warnCount ?? 0,
    p50DurationMs: null
  };
}

const engine = project(
  'engine',
  'Comparison Engine',
  { total: 100, errorCount: 3 },
  {
    days: [
      {
        date: '2026-12-10',
        total: 80,
        errorCount: 0,
        warnCount: 0,
        p50DurationMs: 400
      },
      {
        date: TODAY,
        total: 100,
        errorCount: 3,
        warnCount: 0,
        p50DurationMs: 420
      }
    ],
    issues: [issue('quote', { errorCount: 3 }, 'Supplier timed out')]
  }
);
const widget = project(
  'widget',
  'Widget',
  { total: 10, warnCount: 2 },
  { issues: [issue('search', { warnCount: 2 })] }
);

function render_(projects: PortalOverviewProject[]) {
  overview.data = { projects };
  return render(<PortalOverviewPage portalSlug="acme" />);
}

function totals() {
  return within(screen.getByRole('region', { name: "Today's totals" }));
}

describe('PortalOverviewPage', () => {
  beforeEach(() => {
    overview.data = undefined;
    overview.isError = false;
  });

  it('opens on which services need attention, and why', () => {
    render_([engine, widget]);
    expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent(
      '2 of 2 services need attention.'
    );
    expect(
      screen.getByText(
        '3 runs failed in Comparison Engine; 2 runs had warnings in Widget today.'
      )
    ).toBeInTheDocument();
  });

  it('totals today across the services', () => {
    render_([engine, widget]);
    expect(totals().getByText('110')).toBeInTheDocument();
    expect(totals().getByText('80 yesterday')).toBeInTheDocument();
    // 107 of 110, rounded down.
    expect(totals().getByText('97.2%')).toBeInTheDocument();
    expect(totals().getByText('3')).toBeInTheDocument();
    expect(totals().getByText('2')).toBeInTheDocument();
  });

  it("makes each service a tile into its summaries, saying how it's doing", () => {
    render_([engine, widget]);
    const tile = (slug: string) =>
      screen
        .getAllByRole('link')
        .find((l) => l.getAttribute('href') === `/acme/${slug}/summaries`);
    expect(tile('engine')).toHaveTextContent('Comparison Engine');
    expect(tile('engine')).toHaveTextContent('3 failed today');
    expect(tile('engine')).toHaveTextContent('Supplier timed out');
    expect(tile('widget')).toHaveTextContent('2 warnings today');
  });

  it("lists today's issues failures first, each a link to that workflow's runs today", () => {
    render_([widget, engine]);
    const list = within(
      screen.getByRole('region', { name: 'Needs attention' })
    );
    const links = list.getAllByRole('link');
    expect(links.map((l) => l.textContent)).toEqual([
      expect.stringContaining('Supplier timed out'),
      expect.stringContaining('search')
    ]);
    expect(links[0]).toHaveAttribute(
      'href',
      `/acme/engine/traces/group?name=quote&from=${TODAY}&to=${TODAY}`
    );
  });

  it('counts the issues past the first six rather than listing them', () => {
    const many = Array.from({ length: 8 }, (_, i) =>
      issue(`flow-${i}`, { errorCount: 1 })
    );
    render_([
      project(
        'engine',
        'Comparison Engine',
        { total: 50, errorCount: 8 },
        {
          issues: many
        }
      ),
      widget
    ]);
    expect(
      screen.getByText("3 more issues today, on their services' pages.")
    ).toBeInTheDocument();
  });

  it('gives the all-clear when nothing went wrong, and leaves out reports when there are none', () => {
    render_([
      project('engine', 'Comparison Engine', { total: 100 }),
      project('widget', 'Widget', { total: 10 })
    ]);
    expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent(
      'Everything is running normally.'
    );
    expect(
      screen.getByText('Nothing failed or warned today.')
    ).toBeInTheDocument();
    expect(
      screen.queryByRole('heading', { name: 'Latest reports' })
    ).toBeNull();
  });

  it('links the latest reports, newest first', () => {
    const report = (id: string, templateName: string, dateCreated: string) => ({
      id,
      templateName,
      periodStart: '2026-11-01',
      periodEnd: '2026-11-30',
      dateCreated,
      final: true
    });
    render_([
      { ...engine, reports: [report('r1', 'Monthly', '2026-12-01T09:00:00Z')] },
      { ...widget, reports: [report('r2', 'Weekly', '2026-12-08T09:00:00Z')] }
    ]);
    const reports = screen
      .getAllByRole('link')
      .filter((l) => l.getAttribute('href')?.includes('/reports/'));
    expect(reports.map((l) => l.getAttribute('href'))).toEqual([
      '/acme/widget/reports/r2',
      '/acme/engine/reports/r1'
    ]);
  });

  it("says so when the overview can't be loaded", () => {
    overview.isError = true;
    render(<PortalOverviewPage portalSlug="acme" />);
    expect(
      screen.getByText(
        "This couldn't be loaded. Refresh the page to try again."
      )
    ).toBeInTheDocument();
  });
});
