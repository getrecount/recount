import { describe, it, expect, vi, beforeEach } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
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
vi.mock('@/api/reports', () => ({
  getReportLabels: vi.fn(),
  getReportPortals: vi.fn(),
  setReportLabel: vi.fn()
}));

import {
  getReportLabels,
  getReportPortals,
  setReportLabel
} from '@/api/reports';
import ReportLabelsPage from './ReportLabelsPage';

function renderPage() {
  // As the app's (main.tsx): a query stays fresh for 30 seconds.
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false, staleTime: 30_000 } }
  });
  return render(
    <QueryClientProvider client={client}>
      <ReportLabelsPage />
    </QueryClientProvider>
  );
}

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(setReportLabel).mockResolvedValue(undefined);
  vi.mocked(getReportPortals).mockResolvedValue([]);
  vi.mocked(getReportLabels).mockResolvedValue({
    workflows: [
      { raw: 'invoice-v2', label: 'Invoices', seen: true },
      { raw: 'email', label: null, seen: true }
    ],
    reasons: [{ raw: 'Old error', label: 'Something old', seen: false }]
  });
});

describe('ReportLabelsPage', () => {
  it('lists what can be labelled, with current labels', async () => {
    renderPage();
    expect(await screen.findByText('invoice-v2')).toBeInTheDocument();
    expect(screen.getByLabelText('Label for invoice-v2')).toHaveValue(
      'Invoices'
    );
    expect(screen.getByLabelText('Label for email')).toHaveValue('');
    expect(
      screen.getByText('Not seen in the last 90 days')
    ).toBeInTheDocument();
  });

  it('saves a trimmed label when the field loses focus', async () => {
    renderPage();
    const input = await screen.findByLabelText('Label for email');
    fireEvent.change(input, { target: { value: '  Email triage ' } });
    fireEvent.blur(input);
    await vi.waitFor(() =>
      expect(setReportLabel).toHaveBeenCalledWith('token', 'acme', 'alpha', {
        kind: 'workflow',
        raw: 'email',
        label: 'Email triage'
      })
    );
    expect(await screen.findByLabelText('Saved')).toBeInTheDocument();
  });

  it('clears a label left blank, and saves nothing unchanged', async () => {
    renderPage();
    const unchanged = await screen.findByLabelText('Label for invoice-v2');
    fireEvent.blur(unchanged);
    expect(setReportLabel).not.toHaveBeenCalled();

    const input = screen.getByLabelText('Label for Old error');
    fireEvent.change(input, { target: { value: '   ' } });
    fireEvent.blur(input);
    await vi.waitFor(() =>
      expect(setReportLabel).toHaveBeenCalledWith('token', 'acme', 'alpha', {
        kind: 'reason',
        raw: 'Old error',
        label: null
      })
    );
  });

  it('has no portal choice until the project has a portal', async () => {
    renderPage();
    await screen.findByText('invoice-v2');
    expect(screen.queryByLabelText('Names for')).not.toBeInTheDocument();
  });

  it("edits a portal's overrides, falling back to the project's names", async () => {
    vi.mocked(getReportPortals).mockResolvedValue([
      { id: 'portal-acme', name: 'Acme' }
    ]);
    vi.mocked(getReportLabels).mockImplementation(
      async (_token, _team, _project, options) =>
        options?.portal
          ? {
              workflows: [
                {
                  raw: 'invoice-v2',
                  label: null,
                  projectLabel: 'Invoices',
                  seen: true
                }
              ],
              reasons: []
            }
          : {
              workflows: [{ raw: 'invoice-v2', label: 'Invoices', seen: true }],
              reasons: []
            }
    );
    renderPage();
    fireEvent.change(await screen.findByLabelText('Names for'), {
      target: { value: 'portal-acme' }
    });
    expect(
      await screen.findByText("Shown in Acme's reports as")
    ).toBeInTheDocument();
    const field = await screen.findByPlaceholderText('Invoices');
    expect(field).toHaveValue('');

    fireEvent.change(field, { target: { value: 'Order processing' } });
    fireEvent.blur(field);
    await vi.waitFor(() =>
      expect(setReportLabel).toHaveBeenCalledWith('token', 'acme', 'alpha', {
        portal: 'portal-acme',
        kind: 'workflow',
        raw: 'invoice-v2',
        label: 'Order processing'
      })
    );
  });

  it("refreshes a portal's view after the project's names change", async () => {
    vi.mocked(getReportPortals).mockResolvedValue([
      { id: 'portal-acme', name: 'Acme' }
    ]);
    renderPage();
    const select = await screen.findByLabelText('Names for');
    fireEvent.change(select, { target: { value: 'portal-acme' } });
    await screen.findAllByText("Shown in Acme's reports as");
    const portalLoads = () =>
      vi
        .mocked(getReportLabels)
        .mock.calls.filter(([, , , options]) => options?.portal).length;
    expect(portalLoads()).toBe(1);

    fireEvent.change(select, { target: { value: '' } });
    const field = await screen.findByLabelText('Label for email');
    fireEvent.change(field, { target: { value: 'Email triage' } });
    fireEvent.blur(field);
    await vi.waitFor(() => expect(setReportLabel).toHaveBeenCalled());

    fireEvent.change(select, { target: { value: 'portal-acme' } });
    await vi.waitFor(() => expect(portalLoads()).toBe(2));
  });
});
