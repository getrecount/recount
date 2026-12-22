import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';

const mockVerify = vi.hoisted(() => vi.fn());

vi.mock('@/api/reports', () => ({ verifyReportPdf: mockVerify }));
vi.mock('@/contexts/ThemeContext', () => ({
  useTheme: () => ({ theme: 'light' })
}));
vi.mock('@/components/ThemeToggle', () => ({ default: () => null }));

import ReportVerifyPage from './ReportVerifyPage';

function choose(contents: string, name = 'report.pdf') {
  const input = document.querySelector('input[type=file]')!;
  fireEvent.change(input, {
    target: { files: [new File([contents], name, { type: 'application/pdf' })] }
  });
}

beforeEach(() => {
  mockVerify.mockReset();
});

describe('ReportVerifyPage', () => {
  it("sends only the file's SHA-256 and shows a match", async () => {
    mockVerify.mockResolvedValue({
      match: true,
      report: {
        id: '9d2e6f1a-3b4c-4d5e-8f6a-7b8c9d0e1f2a',
        periodStart: '2026-09-01',
        periodEnd: '2026-09-30',
        timezone: 'UTC',
        teamName: 'Northwind Automation',
        dateCreated: '2026-10-01T02:00:00.000Z',
        dateExpires: null,
        dateDeleted: null,
        expired: false
      }
    });
    render(<ReportVerifyPage />);
    choose('abc');

    expect(await screen.findByText('Genuine')).toBeInTheDocument();
    // sha256("abc")
    expect(mockVerify).toHaveBeenCalledWith(
      'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad'
    );
    expect(screen.getByText('September 2026')).toBeInTheDocument();
    expect(screen.getByText('Northwind Automation')).toBeInTheDocument();
    expect(screen.getByText('1 October 2026')).toBeInTheDocument();
  });

  it('still vouches for a report its team has deleted', async () => {
    mockVerify.mockResolvedValue({
      match: true,
      report: {
        id: '9d2e6f1a-3b4c-4d5e-8f6a-7b8c9d0e1f2a',
        periodStart: '2026-09-01',
        periodEnd: '2026-09-30',
        timezone: 'UTC',
        teamName: 'Northwind Automation',
        dateCreated: '2026-10-01T02:00:00.000Z',
        dateExpires: '2027-10-01T02:00:00.000Z',
        dateDeleted: '2026-10-20T09:00:00.000Z',
        expired: false
      }
    });
    render(<ReportVerifyPage />);
    choose('abc');
    expect(await screen.findByText('Genuine')).toBeInTheDocument();
    expect(screen.getByText('Deleted')).toBeInTheDocument();
    expect(screen.getByText('20 October 2026')).toBeInTheDocument();
    expect(
      screen.getByText(/has since deleted their copy/)
    ).toBeInTheDocument();
  });

  it('vouches for a CSV issued with reports, saying how many issued it', async () => {
    const issued = {
      id: '9d2e6f1a-3b4c-4d5e-8f6a-7b8c9d0e1f2a',
      periodStart: '2026-09-01',
      periodEnd: '2026-09-30',
      timezone: 'UTC',
      teamName: 'Northwind Automation',
      dateCreated: '2026-10-01T02:00:00.000Z',
      dateExpires: null,
      dateDeleted: null,
      expired: false
    };
    mockVerify.mockResolvedValue({
      match: true,
      kind: 'csv',
      report: issued,
      reports: [issued, { ...issued, id: 'older' }]
    });
    render(<ReportVerifyPage />);
    choose('a,b\n', 'records.csv');
    expect(await screen.findByText('Genuine')).toBeInTheDocument();
    expect(
      screen.getByText('The records CSV issued with this report')
    ).toBeInTheDocument();
    expect(screen.getByText(/issued by 2 reports/)).toBeInTheDocument();
  });

  it('says when a file was not issued or has changed', async () => {
    mockVerify.mockResolvedValue({ match: false });
    render(<ReportVerifyPage />);
    choose('edited', 'edited.pdf');
    expect(await screen.findByText('No match')).toBeInTheDocument();
    expect(screen.getByText('edited.pdf')).toBeInTheDocument();
  });

  it('shows why a check could not be made', async () => {
    mockVerify.mockRejectedValue(
      new Error('Too many checks. Try again in a minute.')
    );
    render(<ReportVerifyPage />);
    choose('abc');
    expect(
      await screen.findByText('Too many checks. Try again in a minute.')
    ).toBeInTheDocument();
  });
});
