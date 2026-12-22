import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, fireEvent, screen } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';

vi.mock('@tanstack/react-router', () => ({
  useParams: vi.fn(),
  useNavigate: vi.fn(),
  useSearch: vi.fn(),
  Link: ({
    children,
    onClick
  }: {
    children: React.ReactNode;
    onClick?: () => void;
  }) => <a onClick={onClick}>{children}</a>
}));

vi.mock('@/auth', () => ({
  useAuth: () => ({ getToken: vi.fn().mockResolvedValue('token') })
}));

vi.mock('@/components/Skeleton', () => ({
  TableSkeleton: () => null,
  useMinLoadingTime: () => false
}));

vi.mock('@/api/traces', () => ({
  getTraces: vi.fn(),
  getTraceFilterKeys: vi.fn(),
  getTraceEnvironments: vi.fn()
}));

vi.mock('@/api/projects', () => ({
  getProject: vi.fn().mockResolvedValue({ timezone: 'Australia/Sydney' })
}));

vi.mock('@/api/traceGroups', () => ({
  getTraceGroups: vi.fn()
}));

// The sandbox's onboarding offers to make a key, for those allowed to.
vi.mock('@/contexts/TeamContext', async (importOriginal) => {
  const actual =
    await importOriginal<typeof import('@/contexts/TeamContext')>();
  return { ...actual, useTeam: () => ({ myRole: 'developer' }) };
});
vi.mock('@/api/keys', () => ({
  getApiKeys: vi.fn().mockResolvedValue([]),
  createApiKey: vi.fn()
}));

vi.mock('@/components/SearchBar', () => ({
  // Stubbed to skip SearchBar's debounce; keeps the page's environment picker.
  default: ({
    onNameChange,
    envSelect
  }: {
    onNameChange?: (v: string) => void;
    envSelect?: React.ReactNode;
  }) => (
    <>
      <button onClick={() => onNameChange?.('')}>Clear search (stub)</button>
      {envSelect}
    </>
  )
}));

import { useParams, useNavigate, useSearch } from '@tanstack/react-router';
import {
  getTraces,
  getTraceFilterKeys,
  getTraceEnvironments
} from '@/api/traces';
import { getTraceGroups } from '@/api/traceGroups';
import { renderHook } from '@testing-library/react';
import { useTraceMemory } from '@/hooks/useTraceMemory';
import TracesPage from './TracesPage';
import { DOCS_URL } from '@/config';

const remembered = () => renderHook(() => useTraceMemory()).result.current;

const emptyResponse = {
  data: [],
  meta: { total: 0, totalPages: 1, pageSize: 20, page: 1 }
};

describe('TracesPage - sandbox prompts', () => {
  let queryClient: QueryClient;

  beforeEach(() => {
    vi.clearAllMocks();
    localStorage.clear();
    sessionStorage.clear();
    queryClient = new QueryClient({
      defaultOptions: { queries: { retry: false } }
    });
    vi.mocked(useNavigate).mockReturnValue(vi.fn());
    vi.mocked(useParams).mockReturnValue({
      teamId: 'acme',
      projectSlug: 'alpha'
    });
    vi.mocked(useSearch).mockReturnValue({ page: 1 });
    vi.mocked(getTraces).mockResolvedValue(emptyResponse);
    vi.mocked(getTraceGroups).mockResolvedValue([]);
    vi.mocked(getTraceFilterKeys).mockResolvedValue([]);
    vi.mocked(getTraceEnvironments).mockResolvedValue([]);
  });

  const wrap = (ui: React.ReactElement) =>
    render(ui, {
      wrapper: ({ children }) => (
        <QueryClientProvider client={queryClient}>
          {children}
        </QueryClientProvider>
      )
    });

  it('offers sandbox mode from the empty state', () => {
    const { getByText } = wrap(<TracesPage />);

    expect(getByText('Try Sandbox first')).toBeInTheDocument();
  });

  it('points to the SDK docs from the empty state', () => {
    const { getByRole } = wrap(<TracesPage />);

    expect(getByRole('link', { name: 'Read the docs' })).toHaveAttribute(
      'href',
      DOCS_URL
    );
  });

  it('marks the sandbox and says how it differs', () => {
    const { getByRole, getByText } = wrap(<TracesPage sandbox />);

    expect(getByRole('heading', { name: 'Traces' })).toBeInTheDocument();
    expect(getByText('Sandbox')).toBeInTheDocument();
    expect(
      getByText(/latest 100 are kept, each for 24 hours/)
    ).toBeInTheDocument();
  });

  it('shows an empty sandbox how to send its first trace', async () => {
    const { findByText, queryByText } = wrap(<TracesPage sandbox />);

    expect(
      await findByText('Send your first sandbox trace')
    ).toBeInTheDocument();
    expect(queryByText('Try Sandbox first')).toBeNull();
  });

  it('watches an empty sandbox for its first trace, and stops once one arrives', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    try {
      const { findByText } = wrap(<TracesPage sandbox />);
      await findByText('Send your first sandbox trace');
      expect(getTraces).toHaveBeenCalledTimes(1);

      vi.mocked(getTraces).mockResolvedValue({
        data: [
          {
            id: 't1',
            name: 'My first trace',
            sandbox: true
          } as never
        ],
        meta: { total: 1, totalPages: 1, pageSize: 20, page: 1 }
      });
      await vi.advanceTimersByTimeAsync(5000);
      expect(getTraces).toHaveBeenCalledTimes(2);

      await vi.advanceTimersByTimeAsync(15000);
      expect(getTraces).toHaveBeenCalledTimes(2);
    } finally {
      vi.useRealTimers();
    }
  });

  it("doesn't watch the live list", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    try {
      vi.mocked(useSearch).mockReturnValue({ page: 1, view: 'all' });
      const { findByText } = wrap(<TracesPage />);
      await findByText('Try Sandbox first');
      const calls = vi.mocked(getTraces).mock.calls.length;

      await vi.advanceTimersByTimeAsync(15000);
      expect(getTraces).toHaveBeenCalledTimes(calls);
    } finally {
      vi.useRealTimers();
    }
  });
});

describe('TracesPage - grouped view', () => {
  let queryClient: QueryClient;
  let navigate: ReturnType<typeof vi.fn>;

  const group = {
    name: 'Quote comparison',
    environment: 'production',
    total: 14,
    errorCount: 0,
    warnCount: 3,
    topReason: 'reading differs from bill',
    p50DurationMs: 20,
    p95DurationMs: 30,
    lastSeen: new Date().toISOString(),
    lastStatus: 'ok' as const,
    trend: { total: 3, errorCount: 0, warnCount: 1 }
  };

  beforeEach(() => {
    vi.clearAllMocks();
    localStorage.clear();
    sessionStorage.clear();
    queryClient = new QueryClient({
      defaultOptions: { queries: { retry: false } }
    });
    navigate = vi.fn();
    vi.mocked(useNavigate).mockReturnValue(
      navigate as unknown as ReturnType<typeof useNavigate>
    );
    vi.mocked(useParams).mockReturnValue({
      teamId: 'acme',
      projectSlug: 'alpha'
    });
    vi.mocked(useSearch).mockReturnValue({ page: 1 });
    vi.mocked(getTraces).mockResolvedValue(emptyResponse);
    vi.mocked(getTraceGroups).mockResolvedValue([]);
    vi.mocked(getTraceFilterKeys).mockResolvedValue([]);
    vi.mocked(getTraceEnvironments).mockResolvedValue([]);
  });

  const wrap = (ui: React.ReactElement) =>
    render(ui, {
      wrapper: ({ children }) => (
        <QueryClientProvider client={queryClient}>
          {children}
        </QueryClientProvider>
      )
    });

  it('shows the environment last picked when the link names none', async () => {
    remembered().setEnvironment('staging');
    vi.mocked(getTraceEnvironments).mockResolvedValue([
      'production',
      'staging'
    ]);
    vi.mocked(getTraceGroups).mockResolvedValue([group]);
    wrap(<TracesPage />);

    await vi.waitFor(() =>
      expect(getTraceGroups).toHaveBeenCalledWith(
        'token',
        'acme',
        'alpha',
        expect.objectContaining({ environment: 'staging' })
      )
    );
  });

  it("doesn't hold on to an environment the project no longer has", async () => {
    remembered().setEnvironment('qa');
    vi.mocked(getTraceEnvironments).mockResolvedValue(['production']);
    vi.mocked(getTraceGroups).mockResolvedValue([group]);
    wrap(<TracesPage />);

    await vi.waitFor(() =>
      expect(getTraceGroups).toHaveBeenLastCalledWith(
        'token',
        'acme',
        'alpha',
        expect.objectContaining({ environment: undefined })
      )
    );
  });

  it('remembers the environment a link opens the list on', async () => {
    vi.mocked(useSearch).mockReturnValue({ page: 1, env: 'production' });
    wrap(<TracesPage />);

    await vi.waitFor(() => expect(remembered().environment).toBe('production'));
  });

  it('remembers a picked environment, and shows it', async () => {
    vi.mocked(getTraceEnvironments).mockResolvedValue([
      'production',
      'staging'
    ]);
    vi.mocked(getTraceGroups).mockResolvedValue([group]);
    const { findByRole, findByText } = wrap(<TracesPage />);

    fireEvent.click(await findByRole('button', { name: /Environment/ }));
    fireEvent.click(await findByText('staging'));

    expect(remembered().environment).toBe('staging');
    expect(navigate.mock.calls.at(-1)![0].search({ page: 3 })).toEqual({
      page: 1,
      env: 'staging'
    });
  });

  it('keeps its search for the way back from a group or run', async () => {
    vi.mocked(useSearch).mockReturnValue({
      page: 2,
      name: 'Meter',
      filter: ['customer:ACME'],
      range: 14,
      view: 'all'
    });
    wrap(<TracesPage />);

    await vi.waitFor(() =>
      expect(remembered().backToListSearch()).toEqual({
        name: 'Meter',
        filter: ['customer:ACME'],
        range: 14,
        view: 'all',
        page: 1
      })
    );
  });

  it("asks for groups matching any of the filters' keys", async () => {
    vi.mocked(useSearch).mockReturnValue({
      page: 1,
      filter: ['customer:ACME', 'country:AU'],
      match: 'any'
    });
    vi.mocked(getTraceGroups).mockResolvedValue([group]);
    wrap(<TracesPage />);

    await vi.waitFor(() =>
      expect(getTraceGroups).toHaveBeenCalledWith(
        'token',
        'acme',
        'alpha',
        expect.objectContaining({
          filter: ['customer:ACME', 'country:AU'],
          match: 'any'
        })
      )
    );
  });

  it('sends the run list its environment as a filter, alongside the rest', async () => {
    vi.mocked(useSearch).mockReturnValue({
      page: 1,
      view: 'all',
      env: 'production',
      filter: ['customer:ACME', 'country:AU'],
      match: 'any'
    });
    wrap(<TracesPage />);

    await vi.waitFor(() =>
      expect(getTraces).toHaveBeenCalledWith(
        'token',
        'acme',
        'alpha',
        expect.objectContaining({
          filter: ['customer:ACME', 'country:AU', 'environment:production'],
          match: 'any'
        })
      )
    );
  });

  it('opens a group matching any of the filters, as the list did', async () => {
    vi.mocked(useSearch).mockReturnValue({
      page: 1,
      filter: ['customer:ACME', 'country:AU'],
      match: 'any'
    });
    vi.mocked(getTraceGroups).mockResolvedValue([group]);
    const { findByText } = wrap(<TracesPage />);

    fireEvent.click(await findByText('Quote comparison'));

    expect(navigate.mock.calls.at(-1)![0].search).toEqual(
      expect.objectContaining({
        filter: ['customer:ACME', 'country:AU'],
        match: 'any'
      })
    );
  });

  it('fetches grouped traces by default, not the flat list', async () => {
    vi.mocked(getTraceGroups).mockResolvedValue([group]);
    wrap(<TracesPage />);

    await vi.waitFor(() => expect(getTraceGroups).toHaveBeenCalled());
    expect(getTraces).not.toHaveBeenCalled();
  });

  it('keeps past issues to their counts, calling out only a latest run with one', async () => {
    vi.mocked(getTraceGroups).mockResolvedValue([
      group,
      {
        ...group,
        name: 'Bill comparison',
        errorCount: 1,
        lastStatus: 'error' as const
      }
    ]);
    wrap(<TracesPage />);

    expect(
      await screen.findByRole('button', { name: /Its latest run failed/ })
    ).toHaveTextContent('Bill comparison');
    // Quote comparison's warnings have cleared: no notice, and no reason.
    expect(screen.queryByText(/Its latest run had warnings/)).toBeNull();
    expect(screen.queryByText('reading differs from bill')).toBeNull();
  });

  it("counts groups over days in the project's timezone", async () => {
    vi.mocked(getTraceGroups).mockResolvedValue([group]);
    wrap(<TracesPage />);

    await vi.waitFor(() =>
      expect(getTraceGroups).toHaveBeenCalledWith(
        'token',
        'acme',
        'alpha',
        expect.objectContaining({ timezone: 'Australia/Sydney' })
      )
    );
  });

  it("says so when the groups can't be loaded, rather than looking empty", async () => {
    vi.mocked(getTraceGroups).mockRejectedValue(new Error('boom'));
    const { findByText, queryByText } = wrap(<TracesPage />);

    expect(
      await findByText(
        "Traces couldn't be loaded. Refresh the page to try again."
      )
    ).toBeInTheDocument();
    expect(queryByText('Your traces will land here')).toBeNull();
  });

  it("suggests sandbox mode for testing an integration, under the list's controls", async () => {
    vi.mocked(getTraceGroups).mockResolvedValue([group]);
    const { findByText } = wrap(<TracesPage />);

    expect(await findByText('Sandbox mode')).toBeInTheDocument();
  });

  it('refreshes the list on show', async () => {
    vi.mocked(getTraceGroups).mockResolvedValue([group]);
    const { findByRole } = wrap(<TracesPage />);
    const refresh = await findByRole('button', { name: 'Refresh' });
    await vi.waitFor(() => expect(refresh).toBeEnabled());
    const calls = vi.mocked(getTraceGroups).mock.calls.length;

    fireEvent.click(refresh);

    await vi.waitFor(() =>
      expect(getTraceGroups).toHaveBeenCalledTimes(calls + 1)
    );
    expect(getTraces).not.toHaveBeenCalled();
  });

  it('switches to the flat list when "All traces" is clicked', async () => {
    vi.mocked(getTraceGroups).mockResolvedValue([group]);
    const { findByText } = wrap(<TracesPage />);

    fireEvent.click(await findByText('All traces'));

    expect(navigate).toHaveBeenCalledWith(
      expect.objectContaining({
        to: '/$teamId/$projectSlug/traces'
      })
    );
  });

  it('opens the group page, carrying the range and filters, when a group row is clicked', async () => {
    vi.mocked(useSearch).mockReturnValue({
      page: 1,
      range: 14,
      filter: ['customer:ACME']
    });
    vi.mocked(getTraceGroups).mockResolvedValue([group]);
    const { findByText } = wrap(<TracesPage />);

    fireEvent.click(await findByText('Quote comparison'));

    expect(navigate).toHaveBeenLastCalledWith({
      to: '/$teamId/$projectSlug/traces/group',
      params: { teamId: 'acme', projectSlug: 'alpha' },
      search: {
        name: 'Quote comparison',
        env: 'production',
        range: 14,
        filter: ['customer:ACME']
      }
    });
  });

  it('stays on the flat list when clearing a manually-typed search', async () => {
    vi.mocked(useSearch).mockReturnValue({
      page: 1,
      view: 'all',
      name: 'Quote comparison'
    });
    const { findByText } = wrap(<TracesPage />);

    fireEvent.click(await findByText('Clear search (stub)'));

    const call = navigate.mock.calls.at(-1)![0];
    expect(
      call.search({ page: 1, view: 'all', name: 'Quote comparison' })
    ).toMatchObject({
      view: 'all',
      name: undefined
    });
  });
});
