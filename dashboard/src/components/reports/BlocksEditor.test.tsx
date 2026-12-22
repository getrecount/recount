import { describe, it, expect, vi, beforeEach } from 'vitest';
import { fireEvent, render, screen, within } from '@testing-library/react';
import { useState } from 'react';

import type { RecordSet, TrackedField } from '@/types/record';
import type { TemplateDefinition } from '@/types/report';
import BlocksEditor from './BlocksEditor';
import RecordsEditor from './RecordsEditor';

const field = (
  key: string,
  type: TrackedField['type'] = 'text',
  sortable = false
): TrackedField => ({
  key,
  label: key.replace(/_/g, ' '),
  description: '',
  group: 'output',
  type,
  sortable,
  source: { kind: 'metadata', key }
});

const SET: RecordSet = {
  id: 'set-1',
  name: 'Quoted plans',
  version: 1,
  retention: '2y',
  definition: {
    scope: [],
    grain: { kind: 'trace' },
    fields: [
      field('comparison_id', 'id'),
      field('retailer'),
      field('plan_id'),
      field('plan_name'),
      field('postcode'),
      field('state'),
      field('annual_cost', 'money', true),
      field('discounted', 'money')
    ],
    retention: '2y'
  },
  rebuilding: false,
  dateCreated: '2026-10-01T00:00:00Z',
  dateUpdated: '2026-10-01T00:00:00Z'
};

const BASE: TemplateDefinition = {
  scope: [],
  period: { kind: 'previous_month' },
  blocks: [{ id: 'cover', type: 'cover', title: 'Monthly pack' }]
};

// Every change the editor makes, newest last.
const changed = vi.fn<(definition: TemplateDefinition) => void>();
const latest = () => changed.mock.lastCall![0];

// Both editors over one definition, as the template page has them.
function Harness({
  initial = BASE,
  recordSets = [SET]
}: {
  initial?: TemplateDefinition;
  recordSets?: RecordSet[];
}) {
  const [definition, setDefinition] = useState(initial);
  const onChange = (next: TemplateDefinition) => {
    setDefinition(next);
    changed(next);
  };
  return (
    <>
      <BlocksEditor
        definition={definition}
        onChange={onChange}
        onValidChange={() => {}}
      />
      <RecordsEditor
        definition={definition}
        recordSets={recordSets}
        onChange={onChange}
      />
    </>
  );
}

beforeEach(() => {
  changed.mockClear();
});

function add(type: string) {
  fireEvent.change(screen.getByLabelText('Add a block'), {
    target: { value: type }
  });
}

const addRecords = () => fireEvent.click(screen.getByText('Add records'));
const records = () => latest().records ?? [];

describe('RecordsEditor', () => {
  it('adds records reading the first record set, open to edit', () => {
    render(<Harness />);
    addRecords();
    expect(records()).toEqual([
      {
        id: 'records',
        title: 'Quoted plans',
        view: {
          recordSet: 'set-1',
          columns: SET.definition.fields.map((f) => ({ field: f.key })),
          filters: [],
          sort: [{ field: 'time', dir: 'desc' }]
        }
      }
    ]);
    // The blocks are untouched.
    expect(latest().blocks.map((b) => b.type)).toEqual(['cover']);
    // Every field leads the CSV already: none left to add.
    expect(screen.queryByLabelText('Add a column')).toBeNull();
    addRecords();
    expect(records().map((r) => r.id)).toEqual(['records', 'records-2']);
  });

  it('leads with only the fields every portal may see', () => {
    const narrowed: RecordSet = {
      ...SET,
      definition: {
        ...SET.definition,
        fields: SET.definition.fields.map((f) =>
          f.key === 'retailer' ? { ...f, portals: ['portal-1'] } : f
        )
      }
    };
    render(<Harness recordSets={[narrowed]} />);
    addRecords();
    expect(records()[0].view.columns.map((c) => c.field)).not.toContain(
      'retailer'
    );
  });

  it('orders the CSV columns', () => {
    render(<Harness />);
    addRecords();
    const columns = () => records()[0].view.columns.map((c) => c.field);
    fireEvent.click(screen.getAllByLabelText('Move up')[1]);
    expect(columns().slice(0, 2)).toEqual(['retailer', 'comparison_id']);
    fireEvent.click(screen.getAllByLabelText('Remove column')[0]);
    expect(columns()[0]).toBe('comparison_id');
    fireEvent.change(screen.getByLabelText('Add a column'), {
      target: { value: 'retailer' }
    });
    expect(columns().at(-1)).toBe('retailer');
  });

  it('sets the sort and totals', () => {
    render(<Harness />);
    addRecords();
    fireEvent.change(screen.getByLabelText('Sort by'), {
      target: { value: 'annual_cost' }
    });
    const totals = screen.getByText(
      /Totals, over every matching record/
    ).parentElement!;
    fireEvent.click(within(totals).getByLabelText('discounted'));
    expect(records()[0].view.sort).toEqual([
      { field: 'annual_cost', dir: 'desc' }
    ]);
    expect(records()[0].totals).toEqual(['discounted']);
  });

  it('keeps the sort keys after the first', () => {
    render(
      <Harness
        initial={{
          ...BASE,
          records: [
            {
              id: 'records',
              title: 'From the explorer',
              view: {
                recordSet: 'set-1',
                columns: [{ field: 'retailer' }],
                filters: [],
                sort: [
                  { field: 'time', dir: 'desc' },
                  { field: 'annual_cost', dir: 'asc' }
                ]
              }
            }
          ]
        }}
      />
    );
    fireEvent.click(screen.getByText('From the explorer'));
    fireEvent.change(screen.getByLabelText('Sort direction'), {
      target: { value: 'asc' }
    });
    expect(records()[0].view.sort).toEqual([
      { field: 'time', dir: 'asc' },
      { field: 'annual_cost', dir: 'asc' }
    ]);
    // Sorting first by the second key moves it, rather than repeating it.
    fireEvent.change(screen.getByLabelText('Sort by'), {
      target: { value: 'annual_cost' }
    });
    expect(records()[0].view.sort).toEqual([
      { field: 'annual_cost', dir: 'asc' }
    ]);
  });

  it('drops traces, methodology and data integrity with the last records', () => {
    render(<Harness />);
    addRecords();
    add('methodology');
    add('data_integrity');
    fireEvent.click(
      screen.getByLabelText(
        'Issue the traces behind every record with the report'
      )
    );
    expect(latest().includeTraces).toBe(true);
    fireEvent.click(screen.getByLabelText('Remove Quoted plans'));
    expect(latest().records).toBeUndefined();
    expect(latest().includeTraces).toBeUndefined();
    expect(latest().blocks.map((b) => b.type)).toEqual(['cover']);
  });
});

describe('BlocksEditor', () => {
  it('offers methodology and data integrity once there are records', () => {
    render(<Harness />);
    const options = () =>
      within(screen.getByLabelText('Add a block'))
        .getAllByRole('option')
        .map((o) => o.textContent);
    expect(options()).not.toContain('Methodology');
    addRecords();
    expect(options()).toEqual(
      expect.arrayContaining(['Methodology', 'Data integrity'])
    );
    add('methodology');
    expect(latest().blocks.map((b) => b.id)).toEqual(['cover', 'methodology']);
  });

  it('moves and removes blocks', () => {
    render(<Harness />);
    add('text');
    fireEvent.click(screen.getByLabelText('Move Text up'));
    expect(latest().blocks.map((b) => b.type)).toEqual(['text', 'cover']);
    fireEvent.click(screen.getByLabelText('Remove Text'));
    expect(latest().blocks.map((b) => b.type)).toEqual(['cover']);
  });

  it('edits other blocks as JSON, keeping their ID and type', () => {
    render(<Harness />);
    fireEvent.click(screen.getByText('Cover'));
    fireEvent.change(screen.getByLabelText('Settings'), {
      target: {
        value: JSON.stringify({ id: 'x', type: 'text', title: 'Audit pack' })
      }
    });
    expect(latest().blocks[0]).toEqual({
      id: 'cover',
      type: 'cover',
      title: 'Audit pack'
    });
  });
});
