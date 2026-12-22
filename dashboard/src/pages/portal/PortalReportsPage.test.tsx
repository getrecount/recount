import { describe, it, expect, vi, beforeEach } from 'vitest';
import { fireEvent, render, screen, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';

const navigate = vi.hoisted(() => vi.fn());
vi.mock('@tanstack/react-router', () => ({
  useParams: () => ({ projectSlug: 'alpha', portalSlug: 'client' }),
  useNavigate: () => navigate
}));
vi.mock('@/auth', () => ({
  useAuth: () => ({ getToken: vi.fn().mockResolvedValue('token') })
}));
vi.mock('@/components/Skeleton', () => ({
  TableSkeleton: () => null,
  useMinLoadingTime: (loading: boolean) => loading
}));
// On the team's portal subdomain, the team comes from the hostname.
vi.mock('@/contexts/TeamContext', () => ({ useResolvedTeamId: () => 'acme' }));
vi.mock('@/api/reports', () => ({ getPortalReports: vi.fn() }));

import { getPortalReports } from '@/api/reports';
import type { PortalReportList } from '@/types/report';
import PortalReportsPage from './PortalReportsPage';

type Row = PortalReportList['reports'][number];

const row = (overrides: Partial<Row>): Row => ({
  id: 'rep-1',
  kind: 'summary',
  status: 'complete',
  templateName: 'Monthly health',
  periodStart: '2026-09-01T00:00:00.000Z',
  periodEnd: '2026-10-01T00:00:00.000Z',
  timezone: 'UTC',
  final: true,
  snapshotHash: 'a'.repeat(64),
  pdfHash: 'b'.repeat(64),
  attentionCount: 2,
  dateCreated: '2026-10-01T02:00:00.000Z',
  dateExpires: null,
  expired: false,
  replacedBy: null,
  ...overrides
});

function renderPage() {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } }
  });
  return render(
    <QueryClientProvider client={client}>
      <PortalReportsPage />
    </QueryClientProvider>
  );
}

beforeEach(() => {
  vi.clearAllMocks();
});

describe('PortalReportsPage', () => {
  it("lists the portal's reports and opens one", async () => {
    vi.mocked(getPortalReports).mockResolvedValue({
      reports: [row({})],
      scopedTemplates: 1
    });
    renderPage();
    const cell = await screen.findByText('Monthly health');
    expect(getPortalReports).toHaveBeenCalledWith(
      'token',
      'acme',
      'client',
      expect.anything()
    );
    expect(screen.getByText('2 to review')).toBeInTheDocument();
    fireEvent.click(cell);
    expect(navigate).toHaveBeenCalledWith({
      to: '/client/reports/rep-1'
    });
  });

  it('notes reports that are expired, replaced or may still change', async () => {
    vi.mocked(getPortalReports).mockResolvedValue({
      reports: [
        row({ id: 'r1', templateName: 'Expired one', expired: true }),
        row({ id: 'r2', templateName: 'Replaced one', replacedBy: 'r9' }),
        row({ id: 'r3', templateName: 'Live one', final: false }),
        row({ id: 'r4', templateName: 'Plain one' })
      ],
      scopedTemplates: 1
    });
    renderPage();
    const rowOf = async (name: string) =>
      within((await screen.findByText(name)).closest('li')!);
    expect(
      (await rowOf('Expired one')).getByText('Expired')
    ).toBeInTheDocument();
    expect(
      (await rowOf('Replaced one')).getByText('Replaced by a newer report')
    ).toBeInTheDocument();
    expect(
      (await rowOf('Live one')).getByText('Provisional')
    ).toBeInTheDocument();
    expect(
      (await rowOf('Plain one')).queryByText(/Expired|Replaced|May still/)
    ).toBeNull();
  });

  it("shows a member's exports while they're made, opening only ready ones", async () => {
    vi.mocked(getPortalReports).mockResolvedValue({
      reports: [
        row({
          id: 'e1',
          kind: 'export',
          templateName: 'Queued one',
          status: 'queued'
        }),
        row({
          id: 'e2',
          kind: 'export',
          templateName: 'Busy one',
          status: 'generating'
        }),
        row({
          id: 'e3',
          kind: 'export',
          templateName: 'Broken one',
          status: 'failed'
        })
      ],
      scopedTemplates: 0
    });
    renderPage();
    const rowOf = async (name: string) =>
      within((await screen.findByText(name)).closest('li')!);
    expect((await rowOf('Queued one')).getByText('Queued')).toBeInTheDocument();
    expect(
      (await rowOf('Busy one')).getByText('Generating')
    ).toBeInTheDocument();
    expect((await rowOf('Broken one')).getByText(/Failed/)).toBeInTheDocument();
    fireEvent.click(await screen.findByText('Queued one'));
    expect(navigate).not.toHaveBeenCalled();
  });

  it('says so when there are none yet', async () => {
    vi.mocked(getPortalReports).mockResolvedValue({
      reports: [],
      scopedTemplates: 1
    });
    renderPage();
    expect(await screen.findByText('No reports yet')).toBeInTheDocument();
  });
});
