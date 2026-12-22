import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';

const navigate = vi.hoisted(() => vi.fn());
const params = vi.hoisted(() => ({
  teamId: 'acme',
  projectSlug: 'alpha',
  templateId: 'tpl-1',
  version: '2'
}));
vi.mock('@tanstack/react-router', () => ({
  useParams: () => params,
  useNavigate: () => navigate
}));
vi.mock('@/auth', () => ({
  useAuth: () => ({ getToken: vi.fn().mockResolvedValue('token') })
}));
vi.mock('@/components/Skeleton', () => ({
  default: () => <div data-testid="skeleton" />,
  useMinLoadingTime: (loading: boolean) => loading
}));
vi.mock('@/api/reports', () => ({
  getReportTemplate: vi.fn(),
  getReportTemplateVersion: vi.fn()
}));

import { getReportTemplate, getReportTemplateVersion } from '@/api/reports';
import { ApiError } from '@/api/client';
import ReportTemplateVersionPage from './ReportTemplateVersionPage';
import type {
  ReportTemplate,
  ReportTemplateVersion,
  TemplateDefinition
} from '@/types/report';

const versions: ReportTemplateVersion[] = [
  {
    version: 3,
    current: true,
    definition: {
      scope: [],
      period: { kind: 'previous_month' },
      blocks: [{ id: 'summary', type: 'summary', text: 'Hi' }]
    },
    createdByName: 'Ada Lovelace',
    dateCreated: '2026-09-03T00:00:00Z',
    reportCount: 0
  },
  {
    version: 2,
    current: false,
    definition: {
      scope: [{ field: 'environment', op: 'is', value: 'Production' }],
      period: { kind: 'previous_week' },
      blocks: [
        { id: 'cover', type: 'cover', title: 'Client health' },
        { id: 'attention', type: 'needs_attention' }
      ]
    },
    createdByName: 'Ada Lovelace',
    dateCreated: '2026-09-02T00:00:00Z',
    reportCount: 4
  },
  {
    version: 1,
    current: false,
    definition: {
      scope: [{ field: 'name', op: 'contains', value: 'invoice' }],
      period: { kind: 'previous_month' },
      blocks: [
        { id: 'cover', type: 'cover', title: 'Monthly health' },
        { id: 'summary', type: 'summary', text: 'Hi' }
      ]
    },
    createdByName: null,
    dateCreated: '2026-09-01T00:00:00Z',
    reportCount: 1
  }
];

const client = { current: new QueryClient() };

function ReportTemplateVersionPageWithClient() {
  return (
    <QueryClientProvider client={client.current}>
      <ReportTemplateVersionPage />
    </QueryClientProvider>
  );
}

function renderPage() {
  client.current = new QueryClient({
    defaultOptions: { queries: { retry: false } }
  });
  return render(<ReportTemplateVersionPageWithClient />);
}

beforeEach(() => {
  vi.clearAllMocks();
  params.version = '2';
  vi.mocked(getReportTemplate).mockResolvedValue({
    id: 'tpl-1',
    name: 'Monthly health',
    version: 3,
    definition: versions[0].definition
  } as ReportTemplate);
  vi.mocked(getReportTemplateVersion).mockImplementation(
    async (_t, _team, _proj, _id, n) => {
      const found = versions.find((v) => v.version === n);
      if (!found) {
        throw new ApiError(404, 'Template version not found');
      }
      return found;
    }
  );
});

describe('ReportTemplateVersionPage', () => {
  it('shows a version against the one before it', async () => {
    renderPage();
    expect(await screen.findByText('Previous week')).toBeInTheDocument();
    expect(
      screen.getByText('In version 1: Previous month')
    ).toBeInTheDocument();
    expect(screen.getByText('4')).toBeInTheDocument();
    expect(screen.getByLabelText('Compare with')).toHaveValue('1');

    const cover = screen.getByText('Client health').closest('li')!;
    expect(within(cover).getByText('Changed')).toBeInTheDocument();
    expect(within(cover).getByText('Changed: title')).toBeInTheDocument();
    const attention = screen.getByText('Needs attention').closest('li')!;
    expect(within(attention).getByText('Added')).toBeInTheDocument();
    const summary = screen.getByText('Summary').closest('li')!;
    expect(within(summary).getByText('Removed')).toBeInTheDocument();

    expect(screen.getByText('Environment is Production')).toBeInTheDocument();
    expect(screen.getByText('Workflow contains invoice')).toHaveClass(
      'line-through'
    );
  });

  it('compares with another version, or none', async () => {
    renderPage();
    const select = await screen.findByLabelText('Compare with');
    fireEvent.change(select, { target: { value: '' } });
    expect(screen.queryByText('Added')).not.toBeInTheDocument();
    expect(screen.queryByText(/^In version/)).not.toBeInTheDocument();

    // Fetched when chosen.
    fireEvent.change(select, { target: { value: '3' } });
    expect(
      await screen.findByText('In version 3: Previous month')
    ).toBeInTheDocument();
  });

  it('compares with the one before again on moving to another version', async () => {
    const { rerender } = renderPage();
    fireEvent.change(await screen.findByLabelText('Compare with'), {
      target: { value: '3' }
    });
    await screen.findByText('In version 3: Previous month');

    // Back to version 3, on the same page: not compared with itself.
    params.version = '3';
    rerender(<ReportTemplateVersionPageWithClient />);
    expect(await screen.findByLabelText('Compare with')).toHaveValue('2');
  });

  describe('records', () => {
    const quotes = {
      id: 'quotes',
      title: 'Quotes',
      view: { recordSet: 'set-1', columns: [], filters: [], sort: [] }
    } as unknown as NonNullable<TemplateDefinition['records']>[number];
    const withRecords = (version: number, definition: TemplateDefinition) => ({
      ...versions[0],
      version,
      current: false,
      definition
    });

    function mockPair(older: TemplateDefinition, newer: TemplateDefinition) {
      vi.mocked(getReportTemplateVersion).mockImplementation(
        async (_t, _team, _proj, _id, n) =>
          withRecords(n, n === 1 ? older : newer)
      );
    }

    it('shows records and traces added since the version compared with', async () => {
      const plain = versions[2].definition;
      mockPair(plain, { ...plain, records: [quotes], includeTraces: true });
      renderPage();
      const row = (await screen.findByText('Quotes')).closest('li')!;
      expect(within(row).getByText('Added')).toBeInTheDocument();
      expect(
        screen.getByText(
          'Issued as CSVs with each report, with the traces behind every record.'
        )
      ).toBeInTheDocument();
      expect(
        screen.getByText('Traces added compared with version 1.')
      ).toBeInTheDocument();
    });

    it('says none are issued once they were all removed', async () => {
      const plain = versions[2].definition;
      mockPair({ ...plain, records: [quotes] }, plain);
      renderPage();
      expect(await screen.findByText('Quotes')).toHaveClass('line-through');
      expect(
        screen.getByText('None issued with its reports.')
      ).toBeInTheDocument();
    });
  });

  it('loads an earlier version into the editor', async () => {
    renderPage();
    fireEvent.click(await screen.findByText('Load into editor'));
    expect(navigate).toHaveBeenCalledWith(
      expect.objectContaining({
        to: '/$teamId/$projectSlug/reports/templates/$templateId',
        search: { restore: 2 }
      })
    );
  });

  it('offers every other version to compare with, the current one marked', async () => {
    renderPage();
    const select = await screen.findByLabelText('Compare with');
    expect(
      within(select)
        .getAllByRole('option')
        .map((o) => o.textContent)
    ).toEqual(['Nothing', 'Version 3 (current)', 'Version 1']);
  });

  it("won't load a version that reads the same as the current one", async () => {
    params.version = '1';
    vi.mocked(getReportTemplate).mockResolvedValue({
      id: 'tpl-1',
      name: 'Monthly health',
      version: 3,
      definition: versions[2].definition
    } as ReportTemplate);
    renderPage();
    expect(
      await screen.findByText('Reports the same as the current version')
    ).toBeInTheDocument();
    const load = screen.getByText('Load into editor').closest('button')!;
    expect(load).toBeDisabled();
    expect(load).toHaveAttribute(
      'title',
      'It reports the same as the current version'
    );
  });

  it("doesn't offer to load the current version", async () => {
    params.version = '3';
    renderPage();
    expect(await screen.findByText('The current version')).toBeInTheDocument();
    expect(screen.queryByText('Load into editor')).not.toBeInTheDocument();
  });

  it.each(['9', 'abc'])('says when there is no version %s', async (v) => {
    params.version = v;
    renderPage();
    expect(
      await screen.findByText(`This template has no version ${v}.`)
    ).toBeInTheDocument();
  });

  it("says when a version couldn't be loaded, not that there's none", async () => {
    vi.mocked(getReportTemplateVersion).mockRejectedValue(
      new ApiError(500, 'Internal error')
    );
    renderPage();
    expect(
      await screen.findByText("This version couldn't be loaded.", undefined, {
        timeout: 3000
      })
    ).toBeInTheDocument();
  });
});
