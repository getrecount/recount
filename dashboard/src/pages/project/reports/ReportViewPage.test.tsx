import { describe, it, expect, vi, beforeEach } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';

const navigate = vi.hoisted(() => vi.fn());
vi.mock('@tanstack/react-router', () => ({
  useParams: () => ({
    teamId: 'acme',
    projectSlug: 'alpha',
    reportId: 'rep-1'
  }),
  useNavigate: () => navigate,
  Link: ({
    children,
    to,
    params
  }: {
    children: React.ReactNode;
    to: string;
    params: Record<string, string>;
  }) => (
    <a data-to={to} data-params={JSON.stringify(params)}>
      {children}
    </a>
  )
}));
vi.mock('@/auth', () => ({
  useAuth: () => ({ getToken: vi.fn().mockResolvedValue('token') })
}));
vi.mock('@/components/Skeleton', () => ({
  default: () => null,
  useMinLoadingTime: (loading: boolean) => loading
}));
const team = vi.hoisted(() => ({ myRole: 'admin' as string | null }));
vi.mock('@/contexts/TeamContext', () => ({ useTeam: () => team }));
vi.mock('@/api/reports', () => ({
  getReport: vi.fn(),
  getReportDownloadUrl: vi.fn(),
  getReportFileDownloadUrl: vi.fn(),
  regenerateReport: vi.fn(),
  deleteReport: vi.fn()
}));

import {
  deleteReport,
  getReport,
  getReportDownloadUrl,
  regenerateReport
} from '@/api/reports';
import type { IssuedFile, ReportDetail } from '@/types/report';
import ReportViewPage from './ReportViewPage';

const report: ReportDetail = {
  id: 'rep-1',
  kind: 'summary',
  template: 'tpl-1',
  templateName: 'Monthly health',
  templateDeleted: false,
  templateVersion: 1,
  portal: null,
  portalName: null,
  supersedes: null,
  status: 'complete',
  scheduled: false,
  triggeredBy: 'user-1',
  triggeredByName: 'Ada Lovelace',
  triggeredByApiKeyName: null,
  periodStart: '2026-09-01T00:00:00.000Z',
  periodEnd: '2026-10-01T00:00:00.000Z',
  timezone: 'UTC',
  final: true,
  dateFiguresChanged: null,
  snapshotHash: 'a'.repeat(64),
  pdfHash: 'b'.repeat(64),
  attentionCount: 0,
  errorMessage: null,
  dateCreated: '2026-10-01T02:00:00.000Z',
  dateExpires: null,
  dateDeleted: null,
  deletedByName: null,
  expired: false,
  snapshot: null,
  files: [],
  deliveries: []
};

const csvFile: IssuedFile = {
  id: 'f-1',
  kind: 'csv',
  block: null,
  sha256: 'c'.repeat(64),
  bytes: 2048,
  rows: 10,
  available: true
};

function renderPage() {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } }
  });
  return render(
    <QueryClientProvider client={client}>
      <ReportViewPage />
    </QueryClientProvider>
  );
}

beforeEach(() => {
  vi.clearAllMocks();
  team.myRole = 'admin';
  vi.mocked(getReport).mockResolvedValue(report);
});

describe('ReportViewPage', () => {
  it('downloads the PDF from its files', async () => {
    vi.mocked(getReportDownloadUrl).mockResolvedValue(
      'https://s3.example.com/signed'
    );
    const assign = vi.fn();
    vi.stubGlobal('location', { ...window.location, assign });
    try {
      renderPage();
      fireEvent.click(
        await screen.findByRole('button', { name: 'Download Report (PDF)' })
      );
      await vi.waitFor(() =>
        expect(assign).toHaveBeenCalledWith('https://s3.example.com/signed')
      );
      expect(getReportDownloadUrl).toHaveBeenCalledWith(
        'token',
        'acme',
        'alpha',
        'rep-1'
      );
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it('lists no PDF for an export, only its CSV', async () => {
    vi.mocked(getReport).mockResolvedValue({
      ...report,
      kind: 'export',
      template: null,
      pdfHash: null,
      files: [csvFile]
    });
    renderPage();
    expect(
      await screen.findByRole('button', { name: 'Download Records (CSV)' })
    ).toBeInTheDocument();
    expect(
      screen.queryByRole('button', { name: 'Download Report (PDF)' })
    ).not.toBeInTheDocument();
  });

  it('says its PDF has expired rather than offering it', async () => {
    vi.mocked(getReport).mockResolvedValue({ ...report, expired: true });
    renderPage();
    expect(
      await screen.findByText(/This report has expired/)
    ).toBeInTheDocument();
    expect(screen.getByText('Expired')).toBeInTheDocument();
    expect(
      screen.queryByRole('button', { name: /^Download/ })
    ).not.toBeInTheDocument();
  });

  it('regenerates the report and opens the new one', async () => {
    vi.mocked(regenerateReport).mockResolvedValue({
      ...report,
      id: 'rep-2',
      status: 'pending'
    });
    renderPage();
    fireEvent.click(await screen.findByText('Regenerate'));
    await vi.waitFor(() =>
      expect(navigate).toHaveBeenCalledWith(
        expect.objectContaining({
          params: { teamId: 'acme', projectSlug: 'alpha', reportId: 'rep-2' }
        })
      )
    );
    expect(regenerateReport).toHaveBeenCalledWith(
      'token',
      'acme',
      'alpha',
      'rep-1'
    );
  });

  it('lets an admin delete it once they type to confirm', async () => {
    vi.mocked(deleteReport).mockResolvedValue();
    renderPage();
    fireEvent.click(await screen.findByText('Delete'));
    const confirm = screen.getAllByText('Delete').at(-1)!;
    expect(confirm.closest('button')).toBeDisabled();
    fireEvent.change(screen.getByPlaceholderText('delete'), {
      target: { value: 'delete' }
    });
    fireEvent.click(confirm);
    await vi.waitFor(() =>
      expect(deleteReport).toHaveBeenCalledWith(
        'token',
        'acme',
        'alpha',
        'rep-1'
      )
    );
  });

  it('offers delete to admins only', async () => {
    team.myRole = 'member';
    renderPage();
    expect(await screen.findByText('Regenerate')).toBeInTheDocument();
    expect(screen.queryByText('Delete')).not.toBeInTheDocument();
  });

  it('offers neither for a deleted report, and says who deleted it', async () => {
    vi.mocked(getReport).mockResolvedValue({
      ...report,
      dateDeleted: '2026-10-20T09:00:00.000Z',
      deletedByName: 'Ada Lovelace'
    });
    renderPage();
    expect(
      await screen.findByText(/deleted by Ada Lovelace/)
    ).toBeInTheDocument();
    expect(screen.queryByText('Regenerate')).not.toBeInTheDocument();
    expect(
      screen.queryByRole('button', { name: /^Download/ })
    ).not.toBeInTheDocument();
    expect(screen.queryByText('Delete')).not.toBeInTheDocument();
  });

  it('says who the report was for', async () => {
    renderPage();
    expect(await screen.findByText('Team only')).toBeInTheDocument();
  });

  it("names the portal a portal's report went to", async () => {
    vi.mocked(getReport).mockResolvedValue({
      ...report,
      portal: 'portal-acme',
      portalName: 'Acme Corp'
    });
    renderPage();
    expect(await screen.findByText('Acme Corp portal')).toBeInTheDocument();
  });

  it('lists who it was emailed to', async () => {
    vi.mocked(getReport).mockResolvedValue({
      ...report,
      deliveries: [
        {
          email: 'pam@example.com',
          name: 'Pam Client',
          audience: 'portal',
          status: 'sent',
          dateSent: '2026-10-01T02:01:00.000Z'
        },
        {
          email: 'bob@example.com',
          name: null,
          audience: 'team',
          status: 'failed',
          dateSent: null
        },
        {
          email: 'sam@example.com',
          name: null,
          audience: 'team',
          status: 'pending',
          dateSent: null
        }
      ]
    });
    renderPage();
    const pam = (await screen.findByText('Pam Client')).closest('tr')!;
    expect(pam.textContent).toContain('pam@example.com');
    expect(pam.textContent).toContain('Portal member');
    expect(pam.textContent).toContain('2026');
    const bob = screen.getByText('bob@example.com').closest('tr')!;
    expect(bob.textContent).toContain('Team member');
    expect(bob.textContent).toContain('Failed to send');
    const sam = screen.getByText('sam@example.com').closest('tr')!;
    expect(sam.textContent).toContain('Sending…');
  });

  it("doesn't show who it was sent to when it wasn't emailed", async () => {
    renderPage();
    await screen.findByText('Team only');
    expect(screen.queryByText('Sent to')).not.toBeInTheDocument();
  });

  it("doesn't warn about figures that haven't changed", async () => {
    renderPage();
    await screen.findByText('Team only');
    expect(screen.queryByText(/Figures have changed/)).not.toBeInTheDocument();
  });

  it('says its figures have changed since it was generated', async () => {
    vi.mocked(getReport).mockResolvedValue({
      ...report,
      dateFiguresChanged: '2026-10-03T09:00:00.000Z'
    });
    renderPage();
    expect(
      await screen.findByText(
        /Figures have changed since this report was generated/
      )
    ).toBeInTheDocument();
  });

  it('says its template was deleted, with no link back to it', async () => {
    vi.mocked(getReport).mockResolvedValue({
      ...report,
      templateDeleted: true
    });
    renderPage();
    expect(
      await screen.findByText('Monthly health (deleted)')
    ).toBeInTheDocument();
    // The breadcrumb is plain text, not a link to a page that's gone.
    expect(
      screen.getByText('Monthly health (deleted)').closest('button')
    ).toBeNull();
    expect(screen.getByText(/since deleted/)).toBeInTheDocument();
    expect(screen.getByText(/Version 1/).closest('a')).toBeNull();
  });

  it('links to the template version it was generated from', async () => {
    renderPage();
    const link = (await screen.findByText('Version 1')).closest('a')!;
    expect(link).toHaveAttribute(
      'data-to',
      '/$teamId/$projectSlug/reports/templates/$templateId/versions/$version'
    );
    expect(JSON.parse(link.dataset.params!)).toMatchObject({
      templateId: report.template,
      version: '1'
    });
  });
});
