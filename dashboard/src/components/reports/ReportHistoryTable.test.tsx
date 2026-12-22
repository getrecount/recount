import { describe, it, expect, vi } from 'vitest';
import { render, screen } from '@testing-library/react';

vi.mock('@tanstack/react-router', () => ({
  useParams: () => ({ teamId: 'acme', projectSlug: 'alpha' }),
  useNavigate: () => vi.fn()
}));

import ReportHistoryTable, { ReportStatusBadge } from './ReportHistoryTable';
import type { Report } from '@/types/report';

describe('ReportStatusBadge', () => {
  it('shows a deleted report as deleted, whatever else it is', () => {
    render(
      <ReportStatusBadge
        report={{
          status: 'complete',
          dateExpires: '2020-01-01T00:00:00.000Z',
          dateDeleted: '2019-06-01T00:00:00.000Z'
        }}
      />
    );
    expect(screen.getByText('Deleted')).toBeInTheDocument();
  });

  it('shows an expired report as expired', () => {
    render(
      <ReportStatusBadge
        report={{ status: 'complete', dateExpires: '2020-01-01T00:00:00.000Z' }}
      />
    );
    expect(screen.getByText('Expired')).toBeInTheDocument();
  });
});

describe('ReportHistoryTable', () => {
  const report = {
    id: 'rep-1',
    templateName: 'Monthly health',
    status: 'complete',
    periodStart: '2026-09-01T00:00:00.000Z',
    periodEnd: '2026-10-01T00:00:00.000Z',
    timezone: 'UTC',
    final: false,
    dateFiguresChanged: null,
    attentionCount: 0,
    pdfHash: null,
    dateCreated: '2026-10-01T02:00:00.000Z',
    dateExpires: null,
    dateDeleted: null
  } as unknown as Report;

  it('shows the template version each was generated from, when asked', () => {
    const { rerender } = render(
      <ReportHistoryTable reports={[{ ...report, templateVersion: 3 }]} />
    );
    expect(screen.queryByText('Version')).not.toBeInTheDocument();
    rerender(
      <ReportHistoryTable
        reports={[{ ...report, templateVersion: 3 }]}
        showVersion
      />
    );
    expect(screen.getByText('Version')).toBeInTheDocument();
    expect(screen.getByText('v3')).toBeInTheDocument();
  });

  it('notes a report that may still change', () => {
    render(<ReportHistoryTable reports={[report]} />);
    expect(screen.getByText('Provisional')).toBeInTheDocument();
  });

  it('notes, instead, a report whose figures have since changed', () => {
    render(
      <ReportHistoryTable
        reports={[{ ...report, dateFiguresChanged: '2026-10-03T00:00:00Z' }]}
      />
    );
    expect(screen.getByText('Figures changed')).toBeInTheDocument();
    expect(screen.queryByText('Provisional')).not.toBeInTheDocument();
  });
});
