import { describe, it, expect, vi, beforeEach } from 'vitest';
import {
  fireEvent,
  render,
  screen,
  waitFor,
  within
} from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';

import type { RecordsApi } from '@/api/records';
import type {
  BrowsableRecordSet,
  RecordPage,
  RecordRow,
  SavedView
} from '@/types/record';
import RecordsExplorer from './RecordsExplorer';

const SET: BrowsableRecordSet = {
  id: 'set-1',
  name: 'Quoted plans',
  grain: { kind: 'child', groupSpan: 'Compared plans' },
  fields: [
    {
      key: 'comparison_id',
      label: 'Comparison ID',
      description: '',
      group: 'input',
      type: 'id',
      sortable: true
    },
    {
      key: 'annual_cost',
      label: 'Annual cost',
      description: '',
      group: 'output',
      type: 'money',
      sortable: true
    }
  ]
};

const row = (overrides: Partial<RecordRow> = {}): RecordRow => ({
  trace: 'trace-1',
  childOrder: 4,
  item: 1,
  date: '2026-09-14',
  dateCreated: '2026-09-14T03:00:00.000Z',
  name: 'Postcode comparison',
  environment: 'production',
  status: null,
  recordSetVersion: 1,
  values: { comparison_id: 'c78bebcf', annual_cost: '6585.00' },
  problems: null,
  alerts: null,
  live: false,
  ...overrides
});

function fakeApi(overrides: Partial<RecordsApi> = {}): RecordsApi {
  return {
    scope: ['test', 'records'],
    recordSets: vi.fn().mockResolvedValue([SET]),
    query: vi.fn(async (_set, query): Promise<RecordPage> => ({
      view: query.view!,
      hidden: [],
      rows: [row()],
      next: null,
      total: 1,
      totalCapped: false
    })),
    record: vi.fn(),
    requestExport: vi.fn().mockResolvedValue({ id: 'rep-1' }),
    ...overrides
  };
}

function renderExplorer(
  api: RecordsApi,
  props: Partial<React.ComponentProps<typeof RecordsExplorer>> = {}
) {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } }
  });
  return render(
    <QueryClientProvider client={client}>
      <RecordsExplorer api={api} timezone="UTC" onOpen={vi.fn()} {...props} />
    </QueryClientProvider>
  );
}

beforeEach(() => {
  vi.clearAllMocks();
});

describe('RecordsExplorer', () => {
  it('shows the records of the last 30 days, formatted by type', async () => {
    const api = fakeApi();
    renderExplorer(api);
    expect(await screen.findByText('$6,585.00')).toBeInTheDocument();
    expect(screen.getByText('c78bebcf')).toBeInTheDocument();
    expect(screen.getByText('1 record')).toBeInTheDocument();
    const [, query] = vi.mocked(api.query).mock.calls[0];
    expect(query.range).not.toBeNull();
    expect(query.view?.sort).toEqual([{ field: 'time', dir: 'desc' }]);
  });

  it('shows a count past its cap as at least that many', async () => {
    const api = fakeApi({
      query: vi.fn(async (_set, query) => ({
        view: query.view!,
        hidden: [],
        rows: [row()],
        next: 'next',
        total: 1000,
        totalCapped: true
      }))
    });
    renderExplorer(api);
    expect(await screen.findByText('1,000+ records')).toBeInTheDocument();
  });

  it('finds a record by its ID across all time', async () => {
    const api = fakeApi();
    renderExplorer(api);
    await screen.findByText('c78bebcf');
    const lookup = screen.getByLabelText('Find by Comparison ID');
    fireEvent.change(lookup, { target: { value: 'c78bebcf' } });
    fireEvent.submit(lookup.closest('form')!);
    await waitFor(() => {
      const [, query] = vi.mocked(api.query).mock.lastCall!;
      expect(query.range).toBeNull();
      expect(query.view?.filters).toEqual([
        { field: 'comparison_id', op: 'is', value: 'c78bebcf' }
      ]);
    });
  });

  it('marks records from days still being collected', async () => {
    const api = fakeApi({
      query: vi.fn(async (_set, query) => ({
        view: query.view!,
        hidden: [],
        rows: [row({ live: true })],
        next: null,
        total: 1
      }))
    });
    renderExplorer(api);
    // Marked on the row, explained once under the table.
    expect(
      await screen.findByRole('row', { name: /Provisional/ })
    ).toBeInTheDocument();
    expect(screen.getByText(/^Provisional:/)).toBeInTheDocument();
  });

  it('leaves the still-changing note out when no row is live', async () => {
    const api = fakeApi({
      query: vi.fn(async (_set, query) => ({
        view: query.view!,
        hidden: [],
        rows: [row({ live: false })],
        next: null,
        total: 1
      }))
    });
    renderExplorer(api);
    await screen.findByText('c78bebcf');
    expect(screen.queryByText(/Provisional/)).not.toBeInTheDocument();
    expect(screen.queryByLabelText('Provisional')).not.toBeInTheDocument();
  });

  it('previews runs not summarised yet on request, and hides them again', async () => {
    const api = fakeApi({
      canSample: true,
      query: vi.fn(async (_set, query) => ({
        view: query.view!,
        hidden: [],
        rows: query.sample ? [row({ live: true }), row()] : [row()],
        next: null,
        total: query.sample ? 2 : 1,
        pending: query.sample ? 3 : 28,
        sampled: query.sample ? 25 : 0
      }))
    });
    renderExplorer(api);
    expect(
      await screen.findByText(/28 recent traces aren’t shown yet/)
    ).toBeInTheDocument();
    expect(vi.mocked(api.query).mock.calls[0][1].sample).toBeUndefined();

    fireEvent.click(screen.getByRole('button', { name: 'Preview them' }));
    expect(
      await screen.findByText(/Including the latest 25 traces not added yet/)
    ).toBeInTheDocument();
    expect(
      screen.getByText(
        /The other 3 traces are added about an hour after their day ends/
      )
    ).toBeInTheDocument();
    expect(vi.mocked(api.query).mock.lastCall![1].sample).toBe(true);
    expect(
      screen.getByRole('row', { name: /Provisional/ })
    ).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Hide them' }));
    expect(
      await screen.findByText(/28 recent traces aren’t shown yet/)
    ).toBeInTheDocument();
  });

  it('says nothing is summarised yet, rather than that nothing matches', async () => {
    const api = fakeApi({
      canSample: true,
      query: vi.fn(async (_set, query) => ({
        view: query.view!,
        hidden: [],
        rows: [],
        next: null,
        total: 0,
        pending: 1,
        sampled: 0
      }))
    });
    renderExplorer(api);
    expect(await screen.findByText('No records yet')).toBeInTheDocument();
    expect(
      screen.getByText(/1 recent trace isn’t shown yet/)
    ).toBeInTheDocument();
    expect(screen.queryByText('No records match')).not.toBeInTheDocument();
  });

  it('drops the notice once a sample finds every run summarised', async () => {
    const api = fakeApi({
      canSample: true,
      query: vi.fn(async (_set, query) => ({
        view: query.view!,
        hidden: [],
        rows: [row()],
        next: null,
        total: 1,
        pending: query.sample ? 0 : 2,
        sampled: 0
      }))
    });
    renderExplorer(api);
    fireEvent.click(
      await screen.findByRole('button', { name: 'Preview them' })
    );
    await waitFor(() =>
      expect(vi.mocked(api.query).mock.lastCall![1].sample).toBe(true)
    );
    await screen.findByText('c78bebcf');
    expect(
      screen.queryByText(/shown yet|not added yet/)
    ).not.toBeInTheDocument();
  });

  it("offers no sample where runs are read live (a portal's explorer)", async () => {
    const api = fakeApi({
      query: vi.fn(async (_set, query) => ({
        view: query.view!,
        hidden: [],
        rows: [row()],
        next: null,
        total: 1,
        pending: 5
      }))
    });
    renderExplorer(api);
    await screen.findByText('c78bebcf');
    expect(
      screen.queryByRole('button', { name: /Preview them/ })
    ).not.toBeInTheDocument();
  });

  it('says what a saved view lost and why', async () => {
    const api = fakeApi({
      query: vi.fn(async (_set, query) => ({
        view: query.view!,
        hidden: [
          { field: 'margin', reason: 'restricted' as const },
          { field: 'postcode', reason: 'not_sortable' as const }
        ],
        rows: [row()],
        next: null,
        total: 1
      }))
    });
    renderExplorer(api);
    expect(
      await screen.findByText(
        /"margin" isn't available here any more; "postcode" can't be sorted by any more/
      )
    ).toBeInTheDocument();
  });

  it('queues an export of the view and dates on screen', async () => {
    const api = fakeApi();
    renderExplorer(api);
    await screen.findByText('c78bebcf');
    fireEvent.click(screen.getByText('Export CSV'));
    expect(await screen.findByText(/Export queued/)).toBeInTheDocument();
    const [input] = vi.mocked(api.requestExport).mock.calls[0];
    expect(input.view.recordSet).toBe('set-1');
    expect(input.range.start <= input.range.end).toBe(true);
  });

  it("asks before exporting from a team member's preview of a portal", async () => {
    const api = fakeApi();
    renderExplorer(api, { preview: true });
    await screen.findByText('c78bebcf');
    fireEvent.click(screen.getByText('Export CSV'));
    expect(screen.getByText('Export into this portal?')).toBeInTheDocument();
    expect(api.requestExport).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(api.requestExport).not.toHaveBeenCalled();

    fireEvent.click(screen.getByText('Export CSV'));
    fireEvent.click(
      within(screen.getByRole('dialog')).getByRole('button', {
        name: 'Export CSV'
      })
    );
    expect(await screen.findByText(/Export queued/)).toBeInTheDocument();
    expect(api.requestExport).toHaveBeenCalledTimes(1);
    expect(
      screen.queryByText('Export into this portal?')
    ).not.toBeInTheDocument();
  });

  it("won't export until it's known whether it's a preview", async () => {
    renderExplorer(fakeApi(), { preview: null });
    await screen.findByText('c78bebcf');
    expect(screen.getByText('Export CSV').closest('button')).toBeDisabled();
  });

  it("won't export all time", async () => {
    renderExplorer(fakeApi());
    await screen.findByText('c78bebcf');
    fireEvent.click(screen.getByText('Last 30 days'));
    fireEvent.click(screen.getByRole('button', { name: 'All time' }));
    expect(screen.getByText('Export CSV').closest('button')).toBeDisabled();
  });

  it('lists the days chosen from a preset', async () => {
    const api = fakeApi();
    renderExplorer(api);
    await screen.findByText('c78bebcf');
    fireEvent.click(screen.getByText('Last 30 days'));
    fireEvent.click(screen.getByRole('button', { name: 'Last 7 days' }));
    await waitFor(() => {
      const [, query] = vi.mocked(api.query).mock.lastCall!;
      const { start, end } = query.range!;
      const days =
        (Date.parse(`${end}T00:00:00Z`) - Date.parse(`${start}T00:00:00Z`)) /
          86_400_000 +
        1;
      expect(days).toBe(7);
    });
  });

  it('filters by a field from the filter menu', async () => {
    const api = fakeApi();
    renderExplorer(api);
    await screen.findByText('c78bebcf');
    fireEvent.click(screen.getByText('Filter'));
    fireEvent.change(screen.getByLabelText('Field'), {
      target: { value: 'annual_cost' }
    });
    fireEvent.change(screen.getByLabelText('Condition'), {
      target: { value: 'gt' }
    });
    fireEvent.change(screen.getByLabelText('Value'), {
      target: { value: '5000' }
    });
    fireEvent.click(screen.getByRole('button', { name: 'Add filter' }));
    expect(
      await screen.findByText('Annual cost is more than 5000')
    ).toBeInTheDocument();
    await waitFor(() => {
      const [, query] = vi.mocked(api.query).mock.lastCall!;
      expect(query.view?.filters).toEqual([
        { field: 'annual_cost', op: 'gt', value: 5000 }
      ]);
    });
  });

  it('saves the view under a name', async () => {
    const created: SavedView = {
      id: 'view-1',
      owner: 'user-1',
      shared: false,
      recordSet: 'set-1',
      name: 'Dear quotes',
      view: {
        recordSet: 'set-1',
        columns: [],
        filters: [],
        sort: []
      },
      dateCreated: '2026-10-01T00:00:00.000Z',
      dateUpdated: '2026-10-01T00:00:00.000Z'
    };
    const views = {
      list: vi.fn().mockResolvedValue([]),
      create: vi.fn().mockResolvedValue(created),
      remove: vi.fn()
    };
    renderExplorer(fakeApi({ views }));
    await screen.findByText('c78bebcf');
    fireEvent.click(screen.getByText('Views'));
    fireEvent.click(screen.getByText('Save current view…'));
    const dialog = await screen.findByRole('dialog');
    fireEvent.change(within(dialog).getByLabelText('Name'), {
      target: { value: '  Dear quotes ' }
    });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Save view' }));
    expect(await screen.findByText('Saved "Dear quotes".')).toBeInTheDocument();
    expect(views.create).toHaveBeenCalledWith(
      'Dear quotes',
      expect.objectContaining({ recordSet: 'set-1' })
    );
  });

  it('shows and hides columns', async () => {
    const api = fakeApi();
    renderExplorer(api);
    await screen.findByText('$6,585.00');
    fireEvent.click(screen.getByText('Columns'));
    fireEvent.click(screen.getByLabelText('Annual cost'));
    await waitFor(() =>
      expect(screen.queryByText('$6,585.00')).not.toBeInTheDocument()
    );
    expect(vi.mocked(api.query).mock.lastCall![1].view?.columns).toEqual([
      { field: 'comparison_id' }
    ]);
    fireEvent.click(screen.getByText('Show all columns'));
    expect(await screen.findByText('$6,585.00')).toBeInTheDocument();
  });

  it('deletes a saved view of its own', async () => {
    const view = {
      recordSet: 'set-1',
      columns: [],
      filters: [],
      sort: []
    };
    const saved = (id: string, name: string, shared: boolean): SavedView => ({
      id,
      owner: shared ? null : 'user-1',
      shared,
      recordSet: 'set-1',
      name,
      view,
      dateCreated: '2026-10-01T00:00:00.000Z',
      dateUpdated: '2026-10-01T00:00:00.000Z'
    });
    const views = {
      list: vi
        .fn()
        .mockResolvedValue([
          saved('view-1', 'Dear quotes', false),
          saved('view-2', 'From the team', true)
        ]),
      create: vi.fn(),
      remove: vi.fn().mockResolvedValue(undefined)
    };
    renderExplorer(fakeApi({ views }));
    await screen.findByText('c78bebcf');
    fireEvent.click(screen.getByText('Views'));
    expect(await screen.findByText('Dear quotes')).toBeInTheDocument();
    // One the team shared can't be deleted here.
    expect(
      screen.queryByLabelText('Delete From the team')
    ).not.toBeInTheDocument();
    fireEvent.click(screen.getByLabelText('Delete Dear quotes'));
    await waitFor(() => expect(views.remove).toHaveBeenCalledWith('view-1'));
  });

  it('shows the record set the page chose, and asks it to change', async () => {
    const other: BrowsableRecordSet = { ...SET, id: 'set-2', name: 'Runs' };
    const api = fakeApi({
      recordSets: vi.fn().mockResolvedValue([SET, other])
    });
    const onActiveSetChange = vi.fn();
    renderExplorer(api, {
      activeSetId: 'set-2',
      onActiveSetChange,
      setActions: (set) => <span>Edit {set.name}</span>
    });
    expect(await screen.findByText('Edit Runs')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Runs' })).toHaveAttribute(
      'aria-pressed',
      'true'
    );
    await waitFor(() =>
      expect(vi.mocked(api.query).mock.lastCall![0]).toBe('set-2')
    );
    fireEvent.click(screen.getByRole('button', { name: 'Quoted plans' }));
    expect(onActiveSetChange).toHaveBeenCalledWith('set-1');
  });

  it('opens a record', async () => {
    const onOpen = vi.fn();
    renderExplorer(fakeApi(), { onOpen });
    fireEvent.click(await screen.findByText('c78bebcf'));
    expect(onOpen).toHaveBeenCalledWith(
      'set-1',
      expect.objectContaining({ trace: 'trace-1', childOrder: 4 })
    );
  });

  it('says so when there are no records yet', async () => {
    renderExplorer(fakeApi({ recordSets: vi.fn().mockResolvedValue([]) }));
    expect(await screen.findByText('No records yet')).toBeInTheDocument();
  });
});
