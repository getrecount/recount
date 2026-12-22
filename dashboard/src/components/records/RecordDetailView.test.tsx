import { describe, expect, it, vi } from 'vitest';
import { render, screen, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';

import type { RecordsApi } from '@/api/records';
import type { RecordDetail, RecordRow } from '@/types/record';
import RecordDetailView from './RecordDetailView';

const record = (overrides: Partial<RecordRow> = {}): RecordRow => ({
  trace: 'trace-1',
  childOrder: null,
  item: null,
  date: '2026-09-14',
  dateCreated: '2026-09-14T03:00:00.000Z',
  name: 'Credit decision',
  environment: 'production',
  status: null,
  recordSetVersion: 2,
  values: { application_id: 'APP-1', lender: 'Corella', amount: '9500.00' },
  problems: null,
  alerts: null,
  live: false,
  ...overrides
});

const detail = (overrides: Partial<RecordDetail> = {}): RecordDetail => ({
  recordSet: {
    id: 'set-1',
    name: 'Credit decisions',
    grain: { kind: 'trace' }
  },
  fields: [
    {
      key: 'application_id',
      label: 'Application ID',
      description: '',
      group: 'input',
      type: 'id'
    },
    {
      key: 'lender',
      label: 'Lender',
      description: '',
      group: 'input',
      type: 'text'
    },
    {
      key: 'amount',
      label: 'Amount',
      description: '',
      group: 'output',
      type: 'money'
    }
  ],
  record: record(),
  trace: null,
  includedIn: [],
  ...overrides
});

function renderDetail(data: RecordDetail) {
  const api = {
    scope: ['test', 'records'],
    record: vi.fn().mockResolvedValue(data)
  } as unknown as RecordsApi;
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } }
  });
  return render(
    <QueryClientProvider client={client}>
      <RecordDetailView
        api={api}
        recordSetId="set-1"
        traceId="trace-1"
        childOrder={null}
        portal
        timezone="UTC"
      />
    </QueryClientProvider>
  );
}

describe('RecordDetailView', () => {
  it('heads the record with its set, version and environment', async () => {
    renderDetail(detail());
    expect(
      await screen.findByText('Credit decisions · version 2')
    ).toBeInTheDocument();
    expect(screen.getByText('production')).toBeInTheDocument();
    expect(screen.queryByText('Provisional')).not.toBeInTheDocument();
  });

  it('names its status and says when it may still change', async () => {
    renderDetail(detail({ record: record({ status: 'warn', live: true }) }));
    expect(await screen.findByText('Warning')).toBeInTheDocument();
    expect(screen.getByText('Provisional')).toBeInTheDocument();
  });

  it('lists inputs and outputs as labelled values, each in its own group', async () => {
    renderDetail(detail());
    const inputs = (
      await screen.findByRole('heading', { name: 'Inputs' })
    ).closest('section')!;
    const outputs = screen
      .getByRole('heading', { name: 'Outputs' })
      .closest('section')!;
    expect(within(inputs).getByText('Application ID')).toBeInTheDocument();
    expect(within(inputs).getByText('APP-1')).toBeInTheDocument();
    expect(within(inputs).getByText('Corella')).toBeInTheDocument();
    expect(within(outputs).getByText('Amount')).toBeInTheDocument();
    expect(within(outputs).queryByText('Lender')).not.toBeInTheDocument();
  });

  it('leaves out a group with no fields', async () => {
    renderDetail(
      detail({
        fields: detail().fields.filter((f) => f.group === 'input')
      })
    );
    await screen.findByRole('heading', { name: 'Inputs' });
    expect(
      screen.queryByRole('heading', { name: 'Outputs' })
    ).not.toBeInTheDocument();
  });

  it('flags a value that had a problem', async () => {
    renderDetail(
      detail({ record: record({ problems: { lender: 'missing' } }) })
    );
    expect(await screen.findByText('Missing')).toBeInTheDocument();
  });

  it('marks a run read from the archive', async () => {
    renderDetail(
      detail({
        trace: { source: 'archive', data: { id: 'trace-1', spans: [] } }
      })
    );
    expect(await screen.findByText('From the archive')).toBeInTheDocument();
  });

  it('says when the run is no longer kept', async () => {
    renderDetail(detail());
    expect(
      await screen.findByText(/This run is no longer kept/)
    ).toBeInTheDocument();
  });
});
