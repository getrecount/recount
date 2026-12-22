import { describe, it, expect, vi, beforeEach } from 'vitest';
import { fireEvent, render, screen, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';

vi.mock('@tanstack/react-router', () => ({
  useParams: () => ({ teamId: 'acme', projectSlug: 'alpha' }),
  useNavigate: () => vi.fn()
}));
vi.mock('@/auth', () => ({
  useAuth: () => ({ getToken: vi.fn().mockResolvedValue('token') })
}));
vi.mock('@/components/Skeleton', () => ({
  TableSkeleton: () => null,
  useMinLoadingTime: (loading: boolean) => loading
}));
const records = vi.hoisted(() => ({ enabled: false }));
vi.mock('@/hooks/useRecordsFeature', () => ({
  useRecordsFeature: () => ({
    enabled: records.enabled,
    loading: false,
    error: false
  })
}));
vi.mock('@/api/reports', () => ({
  getDefaultReportTemplates: vi.fn(),
  getReportTemplates: vi.fn(),
  getReports: vi.fn(),
  getReportPortals: vi.fn(),
  createReportTemplate: vi.fn()
}));

import {
  createReportTemplate,
  getDefaultReportTemplates,
  getReportPortals,
  getReportTemplates,
  getReports
} from '@/api/reports';
import ReportsPage from './ReportsPage';
import type {
  Report,
  ReportPortal,
  ReportTemplateSummary
} from '@/types/report';

function renderPage() {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } }
  });
  return render(
    <QueryClientProvider client={client}>
      <ReportsPage />
    </QueryClientProvider>
  );
}

beforeEach(() => {
  vi.clearAllMocks();
  records.enabled = false;
  vi.mocked(getReportTemplates).mockResolvedValue([]);
  vi.mocked(getReports).mockResolvedValue([]);
  vi.mocked(getReportPortals).mockResolvedValue([]);
  vi.mocked(getDefaultReportTemplates).mockResolvedValue([
    {
      key: 'monthly_health',
      name: 'Monthly health',
      description: 'Is it working?'
    },
    {
      key: 'exceptions_log',
      name: 'Exceptions log',
      description: 'What went wrong?'
    }
  ]);
});

describe('ReportsPage', () => {
  it('points new templates at Records only for a team with them', async () => {
    const { unmount } = renderPage();
    fireEvent.click(await screen.findByText('New template'));
    expect(await screen.findByText('Monthly health')).toBeInTheDocument();
    expect(screen.queryByText('Records')).not.toBeInTheDocument();
    unmount();
    records.enabled = true;
    renderPage();
    fireEvent.click(await screen.findByText('New template'));
    expect(await screen.findByText('Records')).toBeInTheDocument();
  });

  it('offers a first template when there are none', async () => {
    renderPage();
    expect(await screen.findByText('No reports yet')).toBeInTheDocument();
    expect(screen.getByText('New template')).toBeInTheDocument();
  });

  it('creates a template from the built-in one picked', async () => {
    vi.mocked(createReportTemplate).mockResolvedValue({
      id: 'tpl-1'
    } as Awaited<ReturnType<typeof createReportTemplate>>);
    renderPage();
    fireEvent.click(await screen.findByText('New template'));
    fireEvent.click(await screen.findByText('Exceptions log'));
    fireEvent.click(screen.getByText('Create template'));
    await vi.waitFor(() =>
      expect(createReportTemplate).toHaveBeenCalledWith(
        'token',
        'acme',
        'alpha',
        'exceptions_log'
      )
    );
  });

  it('lists templates with their last report', async () => {
    vi.mocked(getReportTemplates).mockResolvedValue([
      {
        id: 'tpl-1',
        name: 'Monthly health',
        description: 'Is it working?',
        portals: [],
        allPortals: false,
        scheduled: false,
        retention: '1y',
        period: { kind: 'previous_month' },
        dateUpdated: '2026-09-01T00:00:00Z',
        lastReport: {
          id: 'rep-1',
          status: 'complete',
          attentionCount: 2,
          dateCreated: '2026-09-01T00:00:00Z'
        }
      }
    ]);
    renderPage();
    expect(await screen.findByText('Monthly health')).toBeInTheDocument();
    expect(screen.getByText('Previous month')).toBeInTheDocument();
    expect(screen.getByText('2 to review')).toBeInTheDocument();
    expect(screen.queryByText('Sent monthly')).not.toBeInTheDocument();
  });

  it('says which templates are sent on a schedule', async () => {
    vi.mocked(getReportTemplates).mockResolvedValue([
      {
        id: 'tpl-1',
        name: 'Weekly team digest',
        description: null,
        portals: [],
        allPortals: false,
        scheduled: true,
        retention: '1y',
        period: { kind: 'previous_week' },
        dateUpdated: '2026-09-01T00:00:00Z',
        lastReport: null
      }
    ]);
    renderPage();
    expect(await screen.findByText('Sent weekly')).toBeInTheDocument();
  });

  describe('with portals', () => {
    const acme: ReportPortal = { id: 'portal-acme', name: 'Acme Corp' };
    const template: ReportTemplateSummary = {
      id: 'tpl-1',
      name: 'Client health',
      description: null,
      portals: [acme],
      allPortals: false,
      scheduled: false,
      retention: '1y',
      period: { kind: 'previous_month' },
      dateUpdated: '2026-09-01T00:00:00Z',
      lastReport: null
    };
    const report = {
      id: 'rep-1',
      template: 'tpl-2',
      templateName: 'Weekly team digest',
      portal: null,
      portalName: null,
      status: 'complete',
      scheduled: false,
      triggeredByName: 'Ada',
      triggeredByApiKeyName: null,
      periodStart: '2026-09-01T00:00:00Z',
      periodEnd: '2026-10-01T00:00:00Z',
      timezone: 'UTC',
      final: true,
      pdfHash: null,
      attentionCount: 0,
      errorMessage: null,
      dateCreated: '2026-10-01T02:00:00Z',
      dateExpires: null,
      dateDeleted: null
    } as Report;

    beforeEach(() => {
      vi.mocked(getReportPortals).mockResolvedValue([acme]);
      vi.mocked(getReportTemplates).mockResolvedValue([template]);
      vi.mocked(getReports).mockResolvedValue([report]);
    });

    it('shows who each template and report is for', async () => {
      renderPage();
      const reportRow = (await screen.findByText('Weekly team digest')).closest(
        'tr'
      )!;
      await screen.findAllByRole('columnheader', { name: 'Portal' });
      const templateRow = screen.getByText('Client health').closest('tr')!;
      expect(within(templateRow).getByText('Acme Corp')).toBeInTheDocument();
      expect(within(reportRow).getByText('Team only')).toBeInTheDocument();
    });

    it('names the portals of a template for several, or every one', async () => {
      vi.mocked(getReportTemplates).mockResolvedValue([
        {
          ...template,
          id: 'tpl-many',
          name: 'Many',
          portals: [
            acme,
            { id: 'p-2', name: 'Globex' },
            { id: 'p-3', name: 'Initech' }
          ]
        },
        { ...template, id: 'tpl-every', name: 'Every', allPortals: true }
      ]);
      renderPage();
      const rowOf = async (name: string) =>
        within((await screen.findByText(name)).closest('tr')!);
      expect(
        (await rowOf('Many')).getByText('Acme Corp, Globex and 1 more')
      ).toBeInTheDocument();
      expect(
        (await rowOf('Every')).getByText('Every portal')
      ).toBeInTheDocument();
    });

    it("filters the history to a portal's reports, or the team-only ones", async () => {
      renderPage();
      const filter = await screen.findByLabelText('Show reports for');
      fireEvent.change(filter, { target: { value: acme.id } });
      await vi.waitFor(() =>
        expect(getReports).toHaveBeenLastCalledWith('token', 'acme', 'alpha', {
          portal: acme.id,
          signal: expect.anything()
        })
      );
      fireEvent.change(filter, { target: { value: 'none' } });
      await vi.waitFor(() =>
        expect(getReports).toHaveBeenLastCalledWith('token', 'acme', 'alpha', {
          portal: null,
          signal: expect.anything()
        })
      );
    });
  });

  it('leaves portals out until the project has one', async () => {
    vi.mocked(getReports).mockResolvedValue([
      {
        id: 'rep-1',
        templateName: 'Weekly team digest',
        status: 'complete',
        periodStart: '2026-09-01T00:00:00Z',
        periodEnd: '2026-10-01T00:00:00Z',
        timezone: 'UTC',
        final: true,
        attentionCount: 0,
        dateCreated: '2026-10-01T02:00:00Z'
      } as Report
    ]);
    renderPage();
    expect(await screen.findByText('Weekly team digest')).toBeInTheDocument();
    expect(
      screen.queryByRole('columnheader', { name: 'Portal' })
    ).not.toBeInTheDocument();
    expect(screen.queryByLabelText('Show reports for')).not.toBeInTheDocument();
  });

  it('offers a new template when every template is gone but reports remain', async () => {
    vi.mocked(getReports).mockResolvedValue([
      {
        id: 'rep-1',
        templateName: 'Monthly health',
        templateDeleted: true,
        status: 'complete',
        periodStart: '2026-09-01T00:00:00Z',
        periodEnd: '2026-10-01T00:00:00Z',
        timezone: 'UTC',
        final: true,
        attentionCount: 0,
        dateCreated: '2026-10-01T02:00:00Z'
      } as Report
    ]);
    renderPage();
    expect(await screen.findByText('No templates.')).toBeInTheDocument();
    expect(screen.getByText('New template')).toBeInTheDocument();
    // Its template is gone; the report stays, saying so.
    expect(screen.getByText('(deleted)')).toBeInTheDocument();
  });
});
