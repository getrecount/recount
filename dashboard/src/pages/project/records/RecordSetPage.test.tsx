import { describe, it, expect, vi, beforeEach } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';

const params = vi.hoisted(() => ({
  teamId: 'acme',
  projectSlug: 'alpha',
  recordSetId: 'new'
}));
const navigate = vi.hoisted(() => vi.fn());
vi.mock('@tanstack/react-router', () => ({
  useParams: () => params,
  useNavigate: () => navigate
}));
vi.mock('@/auth', () => ({
  useAuth: () => ({ getToken: vi.fn().mockResolvedValue('token') })
}));
vi.mock('@/api/records', () => ({
  calculationCatalog: vi.fn(async () => ({ traces: 0, places: [] })),
  createRecordSet: vi.fn(),
  deleteRecordSet: vi.fn(),
  getRecordSet: vi.fn(),
  previewRecordSet: vi.fn(),
  sampleTrace: vi.fn(),
  updateRecordSet: vi.fn()
}));
vi.mock('@/api/reports', () => ({
  getReportPortals: vi.fn(async () => [{ id: 'portal-acme', name: 'Acme' }])
}));
vi.mock('@/hooks/useTraceData', () => ({
  useProject: () => ({ data: { timezone: 'UTC' } }),
  useProjectDays: () => ({
    from: '2026-09-02',
    to: '2026-10-01',
    timezone: 'UTC',
    ready: true
  }),
  useTraceGroups: () => ({
    data: [
      { name: 'Postcode comparison', environment: 'production', total: 40 },
      { name: 'Postcode comparison', environment: 'staging', total: 2 },
      { name: 'Meter read', environment: 'production', total: 7 }
    ]
  }),
  useTraceEnvironments: () => ({ data: ['production', 'staging'] })
}));
vi.mock('@/contexts/TeamContext', () => ({
  useTeam: () => ({ myRole: 'admin' })
}));

import {
  calculationCatalog,
  createRecordSet,
  getRecordSet,
  previewRecordSet,
  sampleTrace,
  updateRecordSet
} from '@/api/records';
import type { TraceDetail } from '@/types/trace';
import { ApiError } from '@/api/client';
import type { RecordSetDetail } from '@/types/record';
import RecordSetPage from './RecordSetPage';

const SAVED: RecordSetDetail = {
  id: 'set-1',
  name: 'Quoted plans',
  version: 2,
  retention: '2y',
  definition: {
    scope: [{ field: 'name', op: 'is', value: 'Postcode comparison' }],
    grain: { kind: 'child', groupSpan: 'Compared plans' },
    fields: [
      {
        key: 'annual_cost',
        label: 'Annual cost',
        description: '',
        group: 'output',
        type: 'money',
        source: {
          kind: 'table',
          span: '$self',
          row: { label: 'Annual cost (incl. GST)' }
        }
      }
    ],
    retention: '2y'
  },
  rebuilding: false,
  dateCreated: '2026-10-01T00:00:00.000Z',
  dateUpdated: '2026-10-02T00:00:00.000Z',
  versions: [
    {
      version: 2,
      dateCreated: '2026-10-02T00:00:00.000Z',
      createdByName: 'Ada'
    },
    {
      version: 1,
      dateCreated: '2026-10-01T00:00:00.000Z',
      createdByName: 'Ada'
    }
  ]
};

function renderPage() {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } }
  });
  return render(
    <QueryClientProvider client={client}>
      <RecordSetPage />
    </QueryClientProvider>
  );
}

const SAMPLE = {
  id: 'trace-1',
  dateCreated: '2026-10-01T03:00:00.000Z',
  metadata: { Client: 'ACME' },
  spans: [
    {
      id: 's1',
      order: 1,
      parentOrder: null,
      type: 'table',
      name: 'Current bill data',
      input: null,
      output: {
        columns: ['Field', 'Value'],
        rows: [
          ['Postcode', '3000'],
          ['State', 'VIC']
        ]
      }
    },
    {
      id: 's2',
      order: 2,
      parentOrder: null,
      type: 'group',
      name: 'Compared plans',
      input: null,
      output: null
    },
    {
      id: 's3',
      order: 3,
      parentOrder: 2,
      type: 'json',
      name: 'A1 Initech',
      input: null,
      output: { annualCost: 6585 }
    },
    {
      id: 's4',
      order: 4,
      parentOrder: 2,
      type: 'json',
      name: 'O1 Globex',
      input: null,
      output: { annualCost: 7012 }
    }
  ]
} as unknown as TraceDetail;

beforeEach(() => {
  vi.clearAllMocks();
  params.recordSetId = 'new';
  vi.mocked(sampleTrace).mockResolvedValue(SAMPLE);
  vi.mocked(calculationCatalog).mockResolvedValue({ traces: 0, places: [] });
  vi.mocked(previewRecordSet).mockResolvedValue({
    traces: 0,
    records: [],
    hitRates: [],
    unknownSpans: []
  });
});

describe('RecordSetPage', () => {
  it('creates a record set from its name and definition', async () => {
    vi.mocked(createRecordSet).mockResolvedValue(SAVED);
    renderPage();
    fireEvent.change(screen.getByLabelText('Name'), {
      target: { value: 'Quoted plans' }
    });
    fireEvent.click(screen.getByText('Create record set'));
    await waitFor(() =>
      expect(navigate).toHaveBeenCalledWith(
        expect.objectContaining({
          params: expect.objectContaining({ recordSetId: 'set-1' }),
          replace: true
        })
      )
    );
    expect(createRecordSet).toHaveBeenCalledWith(
      'token',
      'acme',
      'alpha',
      expect.objectContaining({ name: 'Quoted plans' })
    );
  });

  it("only takes JSON that's a definition, and only on Apply", async () => {
    vi.mocked(createRecordSet).mockResolvedValue(SAVED);
    renderPage();
    fireEvent.change(screen.getByLabelText('Name'), {
      target: { value: 'Quoted plans' }
    });
    fireEvent.click(screen.getByLabelText('More'));
    fireEvent.click(screen.getByText('Edit as JSON'));
    const editor = screen.getByLabelText(
      "Traces, rows, columns and how long they're kept"
    );
    const apply = screen.getByRole('button', { name: 'Apply' });

    fireEvent.change(editor, { target: { value: '{ "scope": ' } });
    expect(screen.getByText(/Not valid JSON/)).toBeInTheDocument();
    expect(apply).toBeDisabled();

    // JSON, but not a shape the editor can show.
    fireEvent.change(editor, { target: { value: '{ "scope": [] }' } });
    expect(screen.getByText(/"grain" must be/)).toBeInTheDocument();
    expect(apply).toBeDisabled();

    fireEvent.change(editor, {
      target: { value: JSON.stringify(SAVED.definition) }
    });
    fireEvent.click(apply);
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    // The editor shows it: one row per item under the group.
    expect(screen.getByLabelText('One row per')).toHaveValue('Compared plans');
    fireEvent.click(screen.getByText('Create record set'));
    await waitFor(() => expect(createRecordSet).toHaveBeenCalled());
    expect(vi.mocked(createRecordSet).mock.calls[0][3].definition).toEqual(
      SAVED.definition
    );
  });

  it('leaves the definition as it was when JSON edits are cancelled', () => {
    renderPage();
    fireEvent.click(screen.getByLabelText('More'));
    fireEvent.click(screen.getByText('Edit as JSON'));
    fireEvent.change(
      screen.getByLabelText("Traces, rows, columns and how long they're kept"),
      { target: { value: JSON.stringify({ ...SAVED.definition, fields: [] }) } }
    );
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(screen.getByText('Trace ID')).toBeInTheDocument();
  });

  it('keeps a value from the latest run as a field with a click', async () => {
    renderPage();
    fireEvent.change(screen.getByLabelText('Name'), {
      target: { value: 'Quoted plans' }
    });
    fireEvent.click(await screen.findByText('3000'));
    expect(screen.getByDisplayValue('postcode')).toBeInTheDocument();
    expect(
      screen.getAllByText('"Current bill data" table, row "Postcode"')
    ).toHaveLength(2);
    // Picked once: it's marked kept.
    expect(screen.getByText('3000').closest('button')).toBeDisabled();

    fireEvent.click(screen.getByText('Create record set'));
    await waitFor(() => expect(createRecordSet).toHaveBeenCalled());
    const { definition } = vi.mocked(createRecordSet).mock.calls[0][3];
    expect(definition.fields.at(-1)).toEqual({
      key: 'postcode',
      label: 'Postcode',
      description: '',
      group: 'input',
      type: 'number',
      source: {
        kind: 'table',
        span: 'Current bill data',
        row: { label: 'Postcode' }
      }
    });
  });

  it("reads each item's values from every item, per item", async () => {
    renderPage();
    await screen.findByText('3000');
    fireEvent.change(screen.getByLabelText('One row per'), {
      target: { value: 'Compared plans' }
    });
    expect(await screen.findByLabelText('Next item')).toBeInTheDocument();
    expect(
      screen.getByText('The trace below makes 2 rows')
    ).toBeInTheDocument();
    fireEvent.click(screen.getByText('6585'));
    expect(screen.getByDisplayValue('annual_cost')).toBeInTheDocument();
    expect(screen.getAllByText('each item /annualCost')).toHaveLength(2);
  });

  it('chooses the workflow to keep a record of from recent ones', async () => {
    vi.mocked(createRecordSet).mockResolvedValue(SAVED);
    renderPage();
    fireEvent.change(screen.getByLabelText('Name'), {
      target: { value: 'Quoted plans' }
    });
    expect(
      screen.getByText(/every trace of every workflow gets a row/)
    ).toBeInTheDocument();
    fireEvent.click(screen.getByLabelText('Workflow'));
    // One entry a workflow, its runs in every environment added up.
    expect(screen.getByText('42 traces')).toBeInTheDocument();
    fireEvent.click(screen.getByText('Postcode comparison'));
    fireEvent.change(screen.getByLabelText('Environment'), {
      target: { value: 'production' }
    });
    fireEvent.click(screen.getByText('Create record set'));
    await waitFor(() => expect(createRecordSet).toHaveBeenCalled());
    expect(
      vi.mocked(createRecordSet).mock.calls[0][3].definition.scope
    ).toEqual([
      { field: 'name', op: 'is', value: 'Postcode comparison' },
      { field: 'environment', op: 'is', value: 'production' }
    ]);
  });

  it('keeps every workflow whose name contains what was typed', async () => {
    renderPage();
    fireEvent.click(screen.getByLabelText('Workflow'));
    fireEvent.change(screen.getByLabelText('Find a workflow'), {
      target: { value: 'comparison' }
    });
    fireEvent.click(
      screen.getByText('Every workflow whose name contains “comparison”')
    );
    expect(screen.getByLabelText('Workflow')).toHaveTextContent(
      'workflows containing “comparison”'
    );
  });

  it("shows the API's reason a save was refused", async () => {
    vi.mocked(createRecordSet).mockRejectedValue(
      new ApiError(400, 'A record set needs at least one field.')
    );
    renderPage();
    fireEvent.change(screen.getByLabelText('Name'), {
      target: { value: 'Quoted plans' }
    });
    fireEvent.click(screen.getByText('Create record set'));
    expect(
      await screen.findByText('A record set needs at least one field.')
    ).toBeInTheDocument();
  });

  it('previews hit rates, and warns of spans no recent run had', async () => {
    params.recordSetId = 'set-1';
    vi.mocked(getRecordSet).mockResolvedValue(SAVED);
    vi.mocked(previewRecordSet).mockResolvedValue({
      traces: 20,
      records: [
        {
          trace: 'trace-1',
          childOrder: 4,
          dateCreated: '2026-10-01T00:00:00.000Z',
          values: { annual_cost: '6585.00' },
          problems: null,
          privateFields: []
        }
      ],
      hitRates: [{ field: 'annual_cost', found: 14, of: 20 }],
      unknownSpans: ['Compared plans']
    });
    renderPage();
    expect(await screen.findByText('3000')).toBeInTheDocument();
    // The run to pick from is the saved scope's, from the first request.
    expect(sampleTrace).toHaveBeenCalledTimes(1);
    expect(vi.mocked(sampleTrace).mock.calls[0][3]).toEqual(
      SAVED.definition.scope
    );
    // Live: once the saved definition has loaded and settled.
    expect(
      await screen.findByText('70%', {}, { timeout: 3000 })
    ).toBeInTheDocument();
    expect(previewRecordSet).toHaveBeenCalledTimes(1);
    expect(vi.mocked(previewRecordSet).mock.calls[0][3]).toEqual(
      SAVED.definition
    );
    expect(screen.getByText('$6,585.00')).toBeInTheDocument();
    expect(
      screen.getByText(/No trace in the last week had "Compared plans"/)
    ).toBeInTheDocument();
  });

  it('loads a run that has a calculation line the latest lacks, and goes back', async () => {
    vi.mocked(calculationCatalog).mockResolvedValue({
      traces: 50,
      places: [
        {
          span: 'Reference price',
          from: 'output',
          seen: 4,
          calculations: [
            {
              key: 'reference',
              title: 'Reference price',
              seen: 4,
              example: { trace: 'trace-older', span: 7 },
              inputs: [],
              lines: [
                {
                  key: 'usage_3',
                  label: 'Usage tier 3',
                  money: true,
                  seen: 1,
                  example: { trace: 'trace-older', span: 7 },
                  value: '9.1'
                }
              ]
            }
          ]
        }
      ]
    });
    vi.mocked(sampleTrace).mockImplementation(
      async (_t, _team, _project, _scope, _signal, trace) =>
        trace ? ({ ...SAMPLE, id: trace } as TraceDetail) : SAMPLE
    );
    renderPage();
    expect(await screen.findByText('Usage tier 3')).toBeInTheDocument();
    expect(screen.getByText(/Not in this trace/)).toBeInTheDocument();
    fireEvent.click(screen.getAllByText('Show one')[0]);
    await waitFor(() =>
      expect(sampleTrace).toHaveBeenLastCalledWith(
        'token',
        'acme',
        'alpha',
        [],
        expect.anything(),
        'trace-older'
      )
    );
    expect(await screen.findByText('A trace that has it')).toBeInTheDocument();
    const calls = vi.mocked(sampleTrace).mock.calls.length;
    fireEvent.click(await screen.findByText('Back to the latest trace'));
    expect(
      screen.queryByText('Back to the latest trace')
    ).not.toBeInTheDocument();
    // The latest is fetched again, not shown from the cache.
    await waitFor(() =>
      expect(vi.mocked(sampleTrace).mock.calls.length).toBeGreaterThan(calls)
    );
    expect(vi.mocked(sampleTrace).mock.lastCall?.[5]).toBeUndefined();
  });

  it("doesn't show the last grain's calculations while the next grain's load", async () => {
    vi.mocked(calculationCatalog)
      .mockResolvedValueOnce({
        traces: 20,
        places: [
          {
            span: 'Reference price',
            from: 'output',
            seen: 1,
            calculations: [
              {
                key: 'reference',
                title: 'Benchmark cost',
                seen: 1,
                example: { trace: 'trace-older', span: 7 },
                inputs: [],
                lines: []
              }
            ]
          }
        ]
      })
      .mockReturnValueOnce(new Promise(() => {}));
    renderPage();
    expect(await screen.findByText('Benchmark cost')).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText('One row per'), {
      target: { value: 'Compared plans' }
    });
    await waitFor(() => expect(calculationCatalog).toHaveBeenCalledTimes(2));
    expect(screen.queryByText('Benchmark cost')).not.toBeInTheDocument();
  });

  it('stays on the item shown while a run with a key loads', async () => {
    const side = {
      calculations: [{ key: 'cost', lines: [{ key: 'supply', value: 1 }] }]
    };
    vi.mocked(sampleTrace).mockImplementation(
      async (_t, _team, _project, _scope, _signal, trace) =>
        trace
          ? new Promise(() => {})
          : ({
              ...SAMPLE,
              spans: SAMPLE.spans.map((span) =>
                span.parentOrder === 2
                  ? { ...span, type: 'table', output: side }
                  : span
              )
            } as unknown as TraceDetail)
    );
    vi.mocked(calculationCatalog).mockResolvedValue({
      traces: 20,
      places: [
        {
          span: '$self',
          from: 'output',
          seen: 2,
          calculations: [
            {
              key: 'cost',
              title: 'Plan cost',
              seen: 2,
              example: { trace: 'trace-1', span: 3 },
              inputs: [],
              lines: [
                {
                  key: 'usage_3',
                  label: 'Usage tier 3',
                  money: true,
                  seen: 1,
                  example: { trace: 'trace-older', span: 9 },
                  value: '9.1'
                }
              ]
            }
          ]
        }
      ]
    });
    renderPage();
    await screen.findByText('3000');
    fireEvent.change(screen.getByLabelText('One row per'), {
      target: { value: 'Compared plans' }
    });
    fireEvent.click(await screen.findByLabelText('Next item'));
    expect(screen.getByLabelText('Item')).toHaveValue('1');
    fireEvent.click(
      await screen.findByLabelText('Show a trace with "Usage tier 3"')
    );
    await waitFor(() =>
      expect(vi.mocked(sampleTrace).mock.lastCall?.[5]).toBe('trace-older')
    );
    expect(screen.getByLabelText('Item')).toHaveValue('1');
  });

  it('saves changes as a new version', async () => {
    params.recordSetId = 'set-1';
    vi.mocked(getRecordSet).mockResolvedValue(SAVED);
    vi.mocked(updateRecordSet).mockResolvedValue({ ...SAVED, version: 3 });
    renderPage();
    expect(await screen.findByDisplayValue('Quoted plans')).toBeInTheDocument();
    const save = screen.getByText('Save changes').closest('button')!;
    expect(save).toBeDisabled();
    fireEvent.change(screen.getByLabelText('Name'), {
      target: { value: 'Plans quoted' }
    });
    fireEvent.click(save);
    await waitFor(() =>
      expect(updateRecordSet).toHaveBeenCalledWith(
        'token',
        'acme',
        'alpha',
        'set-1',
        expect.objectContaining({ name: 'Plans quoted' })
      )
    );
  });
  it('explains past records being updated', async () => {
    params.recordSetId = 'set-1';
    vi.mocked(getRecordSet).mockResolvedValue({ ...SAVED, rebuilding: true });
    renderPage();
    fireEvent.click(await screen.findByText('Updating past records'));
    expect(screen.getByText(/starts within the hour/)).toBeInTheDocument();
    expect(
      screen.getByText(/Records from today already match/)
    ).toBeInTheDocument();
  });

  it('says saving updates past records only when what they hold changes', async () => {
    params.recordSetId = 'set-1';
    vi.mocked(getRecordSet).mockResolvedValue(SAVED);
    renderPage();
    fireEvent.click(await screen.findByText('Annual cost'));
    const updates = /Saving updates past records/;
    fireEvent.change(screen.getByLabelText('Column name'), {
      target: { value: 'Yearly cost' }
    });
    expect(screen.getByText('Save changes').closest('button')).toBeEnabled();
    expect(screen.queryByText(updates)).not.toBeInTheDocument();
    fireEvent.change(screen.getByLabelText('Round to'), {
      target: { value: '2' }
    });
    expect(screen.getByText(updates)).toBeInTheDocument();
  });
});
