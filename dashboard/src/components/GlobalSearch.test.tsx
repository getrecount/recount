import { describe, it, expect, vi, beforeEach } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';

const navigate = vi.fn();
vi.mock('@tanstack/react-router', () => ({
  linkOptions: <T,>(options: T) => options,
  useNavigate: () => navigate,
  useParams: vi.fn(),
  useMatchRoute: vi.fn(),
  useSearch: vi.fn()
}));

vi.mock('@/auth', () => ({
  useAuth: () => ({ getToken: vi.fn().mockResolvedValue('token') })
}));
vi.mock('@/api/projects', () => ({ getProjects: vi.fn() }));
vi.mock('@/api/traces', () => ({ getTraces: vi.fn() }));
vi.mock('@/api/traceGroups', () => ({ getTraceGroups: vi.fn() }));

import { useMatchRoute, useParams, useSearch } from '@tanstack/react-router';
import { getProjects } from '@/api/projects';
import { getTraces } from '@/api/traces';
import { getTraceGroups } from '@/api/traceGroups';
import GlobalSearch from './GlobalSearch';

type Route = 'traces' | 'sandbox' | 'other';

function setup({
  projectSlug = 'lending',
  route = 'traces',
  listName,
  // A group per name and environment, so names repeat.
  groupNames = ['Meter check', 'Meter check', 'Meter read', 'Quote'],
  sandboxNames = ['Meter read', 'Meter read']
}: {
  projectSlug?: string | null;
  route?: Route;
  listName?: string;
  groupNames?: string[];
  sandboxNames?: string[];
} = {}) {
  vi.mocked(useParams).mockReturnValue({
    projectSlug: projectSlug ?? undefined
  } as never);
  vi.mocked(useMatchRoute).mockReturnValue((({ to }: { to: string }) =>
    (route === 'traces' && to === '/$teamId/$projectSlug/traces') ||
    (route === 'sandbox' && to === '/$teamId/$projectSlug/traces/sandbox')
      ? {}
      : false) as never);
  vi.mocked(useSearch).mockReturnValue({ name: listName } as never);
  vi.mocked(getTraceGroups).mockResolvedValue(
    groupNames.map((name) => ({ name })) as unknown as Awaited<
      ReturnType<typeof getTraceGroups>
    >
  );
  vi.mocked(getTraces).mockResolvedValue({
    data: sandboxNames.map((name, i) => ({ id: `t${i}`, name })),
    meta: { page: 1, pageSize: 20, total: sandboxNames.length, totalPages: 1 }
  } as unknown as Awaited<ReturnType<typeof getTraces>>);
  vi.mocked(getProjects).mockResolvedValue([
    { id: 'p1', slug: 'lending', name: 'Lending' },
    { id: 'p2', slug: 'billing', name: 'Billing engine' }
  ] as unknown as Awaited<ReturnType<typeof getProjects>>);
  const view = render(
    <QueryClientProvider
      client={
        new QueryClient({ defaultOptions: { queries: { retry: false } } })
      }
    >
      <GlobalSearch teamId="acme" />
    </QueryClientProvider>
  );
  const input = screen.getByRole('combobox', {
    name: 'Search'
  }) as HTMLInputElement;
  return Object.assign(input, { view });
}

// The last navigation's search; a function search is applied to `prev`.
function searchFrom(prev: Record<string, unknown> = {}) {
  const { search } = navigate.mock.lastCall![0];
  return typeof search === 'function' ? search(prev) : search;
}

const options = () => screen.queryAllByRole('option').map((o) => o.textContent);

describe('GlobalSearch', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    sessionStorage.clear();
  });

  it('opens on Ctrl+K or Cmd+K from anywhere', () => {
    const input = setup();
    fireEvent.keyDown(document, { key: 'k', ctrlKey: true, metaKey: true });
    expect(input).toHaveFocus();
  });

  it('lists nothing until something is typed, and never pages', async () => {
    const input = setup();
    fireEvent.focus(input);
    expect(screen.queryByRole('listbox')).toBeNull();
    fireEvent.change(input, { target: { value: 'settings' } });
    expect(options()).toEqual(['Traces matching “settings”Search']);
  });

  it('moves through the matches with the arrow keys', async () => {
    const input = setup();
    fireEvent.change(input, { target: { value: 'meter' } });
    await screen.findByRole('option', { name: /Meter read/ });
    fireEvent.keyDown(input, { key: 'ArrowDown' });
    // Announced to screen readers, though the name has a space in it.
    const activeId = input.getAttribute('aria-activedescendant')!;
    expect(document.getElementById(activeId)).toHaveTextContent('Meter read');
    fireEvent.keyDown(input, { key: 'Enter' });
    expect(searchFrom()).toEqual({ page: 1, name: 'Meter read' });
  });

  it("finds the team's other projects and goes to their traces", async () => {
    const input = setup();
    fireEvent.change(input, { target: { value: 'billing' } });
    await screen.findByRole('option', { name: /Billing engine/ });
    fireEvent.keyDown(input, { key: 'Enter' });
    expect(navigate).toHaveBeenCalledWith({
      to: '/$teamId/$projectSlug/traces',
      params: { teamId: 'acme', projectSlug: 'billing' },
      search: { page: 1 }
    });
  });

  it('says so when nothing matches outside a project', () => {
    const input = setup({ projectSlug: null, route: 'other' });
    fireEvent.change(input, { target: { value: 'zzz' } });
    expect(screen.getByText(/Nothing matches/)).toBeInTheDocument();
  });

  it('closes when focus leaves it, but not when a match is clicked', async () => {
    const input = setup();
    fireEvent.change(input, { target: { value: 'billing' } });
    const option = await screen.findByRole('option', {
      name: /Billing engine/
    });
    // A pick holds focus in the input, so the list is still there for the
    // click.
    expect(fireEvent.mouseDown(option)).toBe(false);
    fireEvent.click(option);
    expect(navigate).toHaveBeenCalledTimes(1);

    // What was typed is still there, so focus brings its matches back.
    fireEvent.focus(input);
    expect(input).toHaveAttribute('aria-expanded', 'true');
    fireEvent.blur(input);
    expect(input).toHaveAttribute('aria-expanded', 'false');
    expect(screen.queryByRole('listbox')).toBeNull();
  });

  it('keeps the first match highlighted after arrowing through no matches', async () => {
    const input = setup();
    fireEvent.change(input, { target: { value: 'zzz' } });
    fireEvent.keyDown(input, { key: 'ArrowDown' });
    fireEvent.change(input, { target: { value: 'billing' } });
    const option = await screen.findByRole('option', {
      name: /Billing engine/
    });
    expect(option).toHaveAttribute('aria-selected', 'true');
  });

  it("suggests the project's trace names first, once each, and opens the traces narrowed to one", async () => {
    // On another of the project's pages.
    const input = setup({ route: 'other' });
    fireEvent.change(input, { target: { value: 'meter' } });
    await screen.findByRole('option', { name: /Meter read/ });
    expect(options()).toEqual([
      'Meter checkTrace',
      'Meter readTrace',
      'Traces matching “meter”Search'
    ]);
    // From the groups, not the latest traces - so one busy name can't
    // crowd out the rest.
    expect(getTraces).not.toHaveBeenCalled();
    fireEvent.keyDown(input, { key: 'Enter' });
    expect(navigate).toHaveBeenCalledWith({
      to: '/$teamId/$projectSlug/traces',
      params: { teamId: 'acme', projectSlug: 'lending' },
      search: { page: 1, name: 'Meter check' }
    });
  });

  it('narrows the traces to whatever was typed from the last row', async () => {
    const input = setup({ groupNames: [], route: 'other' });
    fireEvent.change(input, { target: { value: 'quote' } });
    const row = await screen.findByRole('option', {
      name: /Traces matching “quote”/
    });
    fireEvent.click(row);
    expect(navigate).toHaveBeenCalledWith({
      to: '/$teamId/$projectSlug/traces',
      params: { teamId: 'acme', projectSlug: 'lending' },
      search: { page: 1, name: 'quote' }
    });
  });

  it('searches the sandbox traces from the sandbox list', async () => {
    const input = setup({ route: 'sandbox' });
    fireEvent.change(input, { target: { value: 'meter' } });
    const row = await screen.findByRole('option', { name: /Meter read/ });
    expect(options()).toEqual([
      'Meter readSandbox trace',
      'Traces matching “meter”Search'
    ]);
    expect(getTraces).toHaveBeenCalledWith(
      'token',
      'acme',
      'lending',
      expect.objectContaining({ search: 'meter', sandbox: true })
    );
    expect(getTraceGroups).not.toHaveBeenCalled();
    fireEvent.click(row);
    expect(navigate).toHaveBeenCalledWith(
      expect.objectContaining({ to: '/$teamId/$projectSlug/traces/sandbox' })
    );
    expect(searchFrom()).toEqual({ page: 1, name: 'Meter read' });
  });

  it("keeps the list's other filters when picking a name from it", async () => {
    const input = setup();
    fireEvent.change(input, { target: { value: 'meter' } });
    fireEvent.click(await screen.findByRole('option', { name: /Meter read/ }));
    expect(
      searchFrom({ page: 3, env: 'live', filter: ['region:eu'], range: 30 })
    ).toEqual({
      page: 1,
      env: 'live',
      filter: ['region:eu'],
      range: 30,
      name: 'Meter read'
    });
  });

  it('finds only projects outside a project', async () => {
    const input = setup({ projectSlug: null, route: 'other' });
    fireEvent.change(input, { target: { value: 'billing' } });
    await screen.findByRole('option', { name: /Billing engine/ });
    expect(getTraces).not.toHaveBeenCalled();
    expect(getTraceGroups).not.toHaveBeenCalled();
    expect(options().join('|')).not.toContain('Traces matching');
  });

  it('keeps what was typed when the list closes, and across a reload', () => {
    const input = setup({ projectSlug: null, route: 'other' });
    fireEvent.change(input, { target: { value: 'billing' } });
    fireEvent.keyDown(input, { key: 'Escape' });
    expect(input.value).toBe('billing');
    input.view.unmount();

    const again = setup({ projectSlug: null, route: 'other' });
    expect(again.value).toBe('billing');
  });

  it("shows a traces list's name, and clearing it takes it off the list", () => {
    const input = setup({ listName: 'Meter read' });
    expect(input.value).toBe('Meter read');
    fireEvent.click(screen.getByRole('button', { name: 'Clear search' }));
    expect(input.value).toBe('');
    expect(navigate).toHaveBeenCalledWith(
      expect.objectContaining({ to: '.', replace: true })
    );
  });

  it('puts names that start with what was typed first', async () => {
    const input = setup({ groupNames: ['Bill comparison', 'Comparison run'] });
    fireEvent.change(input, { target: { value: 'compar' } });
    await screen.findByRole('option', { name: /Comparison run/ });
    expect(options().slice(0, 2)).toEqual([
      'Comparison runTrace',
      'Bill comparisonTrace'
    ]);
  });

  it("follows the list's name as it changes", () => {
    const input = setup({ listName: 'Meter read' });
    vi.mocked(useSearch).mockReturnValue({ name: undefined } as never);
    input.view.rerender(
      <QueryClientProvider client={new QueryClient()}>
        <GlobalSearch teamId="acme" />
      </QueryClientProvider>
    );
    expect(input.value).toBe('');
  });
});
