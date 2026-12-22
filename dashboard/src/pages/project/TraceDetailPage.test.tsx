import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, renderHook, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';

vi.mock('@tanstack/react-router', () => ({
  useParams: vi.fn(),
  useNavigate: vi.fn()
}));

vi.mock('@/auth', () => ({
  useAuth: () => ({ getToken: vi.fn().mockResolvedValue('token') })
}));

vi.mock('@/components/Skeleton', () => ({
  default: () => null,
  useMinLoadingTime: () => false
}));

vi.mock('@/api/projects', () => ({
  getProject: vi.fn().mockResolvedValue({ timezone: 'UTC' })
}));

vi.mock('@/api/traces', () => ({
  getTrace: vi.fn(),
  deleteTrace: vi.fn()
}));

vi.mock('@/api/lookups', () => ({
  getTraceLookups: vi.fn(),
  runTraceLookup: vi.fn()
}));

vi.mock('@/contexts/SidebarNavContext', () => ({
  usePageName: vi.fn()
}));

vi.mock('@/contexts/TeamContext', async (importOriginal) => {
  const actual =
    await importOriginal<typeof import('@/contexts/TeamContext')>();
  return {
    ...actual,
    useIsPortalContext: vi.fn().mockReturnValue(false)
  };
});

import { useParams, useNavigate } from '@tanstack/react-router';
import { deleteTrace, getTrace } from '@/api/traces';
import { getTraceLookups, runTraceLookup } from '@/api/lookups';
import { ApiError } from '@/api/client';
import { useIsPortalContext } from '@/contexts/TeamContext';
import { useTraceMemory } from '@/hooks/useTraceMemory';
import TraceDetailPage from './TraceDetailPage';

const baseTrace = {
  id: 'trace-123',
  name: 'Insurance claim',
  durationMs: 100,
  sandbox: false,
  environment: null,
  dateCreated: new Date().toISOString(),
  dateExpires: new Date(Date.now() + 86400000).toISOString(),
  alertStatus: null,
  spans: [],
  metadata: null
};

describe('TraceDetailPage', () => {
  const mockNavigate = vi.fn();
  let queryClient: QueryClient;

  beforeEach(() => {
    vi.clearAllMocks();
    queryClient = new QueryClient({
      defaultOptions: { queries: { retry: false } }
    });
    vi.mocked(useNavigate).mockReturnValue(mockNavigate);
    localStorage.clear();
    sessionStorage.clear();
    vi.mocked(useParams).mockReturnValue({
      teamId: 'my-team',
      projectSlug: 'my-project',
      traceId: 'trace-123'
    });
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  const wrap = (ui: React.ReactElement) =>
    render(ui, {
      wrapper: ({ children }) => (
        <QueryClientProvider client={queryClient}>
          {children}
        </QueryClientProvider>
      )
    });

  it('redirects to traces list on 404', async () => {
    vi.mocked(getTrace).mockRejectedValue(new ApiError(404));

    wrap(<TraceDetailPage />);

    await waitFor(() => {
      expect(mockNavigate).toHaveBeenCalledWith({
        to: '/$teamId/$projectSlug/traces',
        params: { teamId: 'my-team', projectSlug: 'my-project' },
        search: { page: 1 },
        replace: true
      });
    });
  });

  it('redirects to sandbox traces list on 404 in sandbox mode', async () => {
    vi.mocked(getTrace).mockRejectedValue(new ApiError(404));

    wrap(<TraceDetailPage sandbox />);

    await waitFor(() => {
      expect(mockNavigate).toHaveBeenCalledWith({
        to: '/$teamId/$projectSlug/traces/sandbox',
        params: { teamId: 'my-team', projectSlug: 'my-project' },
        search: { page: 1 },
        replace: true
      });
    });
  });

  it('does not redirect on non-404 errors', async () => {
    vi.mocked(getTrace).mockRejectedValue(new ApiError(500));

    wrap(<TraceDetailPage />);

    await waitFor(() => {
      expect(getTrace).toHaveBeenCalled();
    });
    expect(mockNavigate).not.toHaveBeenCalled();
  });

  it('does not redirect on success', async () => {
    vi.mocked(getTrace).mockResolvedValue(baseTrace);

    wrap(<TraceDetailPage />);

    await waitFor(() => {
      expect(getTrace).toHaveBeenCalled();
    });
    expect(mockNavigate).not.toHaveBeenCalled();
  });

  it('renders the trace name as the page heading when loaded', async () => {
    vi.mocked(getTrace).mockResolvedValue(baseTrace);

    const { findByRole } = wrap(<TraceDetailPage />);

    expect(
      await findByRole('heading', { level: 1, name: 'Insurance claim' })
    ).toBeInTheDocument();
  });

  it('places the run under Traces and its group in the breadcrumbs', async () => {
    vi.mocked(getTrace).mockResolvedValue({
      ...baseTrace,
      environment: 'production'
    });

    const { findByRole, getByRole } = wrap(<TraceDetailPage />);
    const nav = await findByRole('navigation', { name: 'Breadcrumb' });
    await waitFor(() => expect(nav.textContent).toContain('Insurance claim'));

    getByRole('button', { name: 'Traces' }).click();
    expect(mockNavigate).toHaveBeenLastCalledWith({
      to: '/$teamId/$projectSlug/traces',
      params: { teamId: 'my-team', projectSlug: 'my-project' },
      search: { page: 1 }
    });

    getByRole('button', { name: 'Insurance claim' }).click();
    expect(mockNavigate).toHaveBeenLastCalledWith({
      to: '/$teamId/$projectSlug/traces/group',
      params: { teamId: 'my-team', projectSlug: 'my-project' },
      search: expect.objectContaining({
        name: 'Insurance claim',
        env: 'production'
      })
    });
  });

  it('goes back to its group as it was left', async () => {
    renderHook(() => useTraceMemory()).result.current.saveGroupSearch(
      'Insurance claim',
      'production',
      { range: 30, filter: ['state:NSW'], status: 'error' }
    );
    vi.mocked(getTrace).mockResolvedValue({
      ...baseTrace,
      environment: 'production'
    });

    const { findByRole } = wrap(<TraceDetailPage />);
    (await findByRole('button', { name: 'Insurance claim' })).click();

    expect(mockNavigate).toHaveBeenLastCalledWith(
      expect.objectContaining({
        search: expect.objectContaining({
          range: 30,
          filter: ['state:NSW'],
          status: 'error'
        })
      })
    );
  });

  it('has no group crumb for sandbox traces, which have no groups', async () => {
    vi.mocked(getTrace).mockResolvedValue({ ...baseTrace, sandbox: true });

    const { findByRole, queryByRole } = wrap(<TraceDetailPage sandbox />);
    await findByRole('heading', { level: 1, name: 'Insurance claim' });

    expect(
      queryByRole('button', { name: 'Sandbox traces' })
    ).toBeInTheDocument();
    expect(queryByRole('button', { name: 'Insurance claim' })).toBeNull();
  });

  it('explains a trace with no spans, instead of asking to pick one', async () => {
    vi.mocked(getTrace).mockResolvedValue({
      ...baseTrace,
      spans: []
    });

    const { findByText, queryByText } = wrap(<TraceDetailPage />);

    expect(await findByText('No spans recorded')).toBeInTheDocument();
    expect(queryByText('Select a span to view details')).toBeNull();
  });

  it("tells a portal user the run's steps aren't shared with them", async () => {
    vi.mocked(useIsPortalContext).mockReturnValue(true);
    vi.mocked(getTrace).mockResolvedValue({ ...baseTrace, spans: [] });

    const { findByText, getByText } = wrap(<TraceDetailPage />);

    expect(
      await findByText('No steps shared for this run')
    ).toBeInTheDocument();
    expect(getByText('0 steps')).toBeInTheDocument();
    vi.mocked(useIsPortalContext).mockReturnValue(false);
  });

  it('renders span names in the document', async () => {
    vi.mocked(getTrace).mockResolvedValue({
      ...baseTrace,
      spans: [
        {
          id: 'span-1',
          name: 'Policy lookup',
          type: 'http',
          order: 0,
          parentOrder: null,
          durationMs: 50,
          input: null,
          output: null,
          metadata: null,
          alerts: [],
          description: null,
          visibility: 'internal'
        }
      ]
    });

    const { getAllByText } = wrap(<TraceDetailPage />);

    await waitFor(() => {
      expect(getAllByText('Policy lookup').length).toBeGreaterThan(0);
    });
  });

  it('opens the group to pick a run to compare with, this one ticked', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true, toFake: ['Date'] });
    vi.setSystemTime(new Date('2026-09-25T12:00:00.000Z'));
    vi.mocked(getTrace).mockResolvedValue({
      ...baseTrace,
      environment: 'production',
      dateCreated: '2026-09-15T12:00:00.000Z'
    });

    const { findByRole } = wrap(<TraceDetailPage />);
    (
      await findByRole('button', { name: 'Compare with another trace' })
    ).click();

    // Ten days old, so the 14-day window; the default 7 wouldn't list it.
    expect(mockNavigate).toHaveBeenCalledWith({
      to: '/$teamId/$projectSlug/traces/group',
      params: { teamId: 'my-team', projectSlug: 'my-project' },
      search: expect.objectContaining({
        name: 'Insurance claim',
        env: 'production',
        range: 14,
        compare: 'trace-123'
      })
    });
    vi.useRealTimers();
  });

  it('offers no comparison for sandbox traces', async () => {
    vi.mocked(getTrace).mockResolvedValue({ ...baseTrace, sandbox: true });

    const { findByRole, queryByRole } = wrap(<TraceDetailPage sandbox />);
    await findByRole('heading', { level: 1, name: 'Insurance claim' });

    expect(
      queryByRole('button', { name: 'Compare with another trace' })
    ).toBeNull();
  });

  it('offers Delete to team members behind the More menu, but not in a portal', async () => {
    vi.mocked(getTrace).mockResolvedValue(baseTrace);

    const first = wrap(<TraceDetailPage />);
    expect(first.queryByRole('button', { name: 'Delete trace' })).toBeNull();
    (await first.findByRole('button', { name: 'More' })).click();
    expect(
      await first.findByRole('button', { name: 'Delete trace' })
    ).toBeInTheDocument();
    first.unmount();

    vi.mocked(useIsPortalContext).mockReturnValue(true);
    const portal = wrap(<TraceDetailPage />);
    await portal.findByRole('heading', { level: 1, name: 'Insurance claim' });
    expect(portal.queryByRole('button', { name: 'More' })).toBeNull();
    vi.mocked(useIsPortalContext).mockReturnValue(false);
  });

  it('deletes the trace from the menu once confirmed', async () => {
    vi.mocked(getTrace).mockResolvedValue(baseTrace);
    vi.mocked(deleteTrace).mockResolvedValue(undefined);
    vi.stubGlobal(
      'confirm',
      vi.fn(() => true)
    );

    const { findByRole } = wrap(<TraceDetailPage />);
    (await findByRole('button', { name: 'More' })).click();
    (await findByRole('button', { name: 'Delete trace' })).click();

    await waitFor(() => expect(deleteTrace).toHaveBeenCalled());
  });

  describe('lookups', () => {
    const withMetadata = {
      ...baseTrace,
      metadata: { 'Customer ID': 'cus_42', Plan: 'Basic', Region: 'AU' }
    };

    beforeEach(() => {
      vi.mocked(getTrace).mockResolvedValue(withMetadata);
      vi.mocked(getTraceLookups).mockResolvedValue([
        {
          id: 'lookup-1',
          kind: 'fetch',
          label: 'View customer',
          metadataKey: 'Customer ID',
          href: null
        },
        {
          id: 'lookup-2',
          kind: 'link',
          label: 'Open plan',
          metadataKey: 'Plan',
          href: 'https://admin.example.com/plans/Basic'
        }
      ]);
      vi.mocked(runTraceLookup).mockResolvedValue({
        status: 'ok',
        title: 'Ada Lovelace',
        url: null,
        sections: [
          { label: 'Account', fields: [{ label: 'Tier', value: 'Gold' }] }
        ],
        raw: {},
        durationMs: 12
      });
    });

    it('opens the record beside the trace, and closes it again', async () => {
      const user = userEvent.setup();
      const page = wrap(<TraceDetailPage />);

      const button = await page.findByRole('button', { name: 'View customer' });
      expect(runTraceLookup).not.toHaveBeenCalled();
      await user.click(button);

      const drawer = await page.findByRole('complementary', {
        name: 'View customer'
      });
      expect(
        await within(drawer).findByRole('heading', { name: 'Ada Lovelace' })
      ).toBeInTheDocument();
      expect(within(drawer).getByText('Gold')).toBeInTheDocument();
      expect(button).toHaveAttribute('aria-expanded', 'true');
      expect(runTraceLookup).toHaveBeenCalledWith(
        'token',
        {
          teamSlug: 'my-team',
          projectSlug: 'my-project',
          portalSlug: undefined,
          traceId: 'trace-123',
          sandbox: false
        },
        'lookup-1',
        expect.anything()
      );

      await user.click(button);
      expect(page.queryByRole('complementary')).toBeNull();
    });

    it("opens a link lookup's page in a new tab", async () => {
      const page = wrap(<TraceDetailPage />);
      const link = await page.findByRole('link', { name: 'Open plan' });
      expect(link).toHaveAttribute(
        'href',
        'https://admin.example.com/plans/Basic'
      );
      expect(link).toHaveAttribute('target', '_blank');
    });

    it('asks for none on a trace without metadata', async () => {
      vi.mocked(getTrace).mockResolvedValue(baseTrace);
      const page = wrap(<TraceDetailPage />);
      await page.findByRole('heading', { level: 1, name: 'Insurance claim' });
      expect(getTraceLookups).not.toHaveBeenCalled();
    });
  });
});
