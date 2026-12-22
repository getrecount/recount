import { describe, it, expect, vi } from 'vitest';
import { useState } from 'react';
import { fireEvent, render, screen, within } from '@testing-library/react';

import type { TrackedField } from '@/types/record';
import ColumnList from './ColumnList';

const FIELDS: TrackedField[] = [
  {
    key: 'order_id',
    label: 'Order ID',
    description: '',
    group: 'input',
    type: 'id',
    source: { kind: 'metadata', key: 'order_id' }
  },
  {
    key: 'customer',
    label: 'Customer',
    description: '',
    group: 'input',
    type: 'text',
    source: { kind: 'metadata', key: 'customer' }
  },
  {
    key: 'total',
    label: 'Total',
    description: '',
    group: 'output',
    type: 'money',
    source: {
      kind: 'table',
      span: 'Price quote',
      row: { label: 'Total' },
      column: 'Amount'
    }
  }
];

// The list with its own state, as the editor keeps it.
function renderList(
  props: Partial<React.ComponentProps<typeof ColumnList>> = {}
) {
  const onChange = vi.fn();
  const onHover = vi.fn();
  function Harness() {
    const [fields, setFields] = useState(props.fields ?? FIELDS);
    const [open, setOpen] = useState<string | null>(null);
    return (
      <ColumnList
        savedKeys={['order_id']}
        portals={[
          { id: 'portal-1', name: 'Northwind' },
          { id: 'portal-2', name: 'Contoso' }
        ]}
        coverage={
          new Map([
            ['order_id', { found: 50, of: 50 }],
            ['customer', { found: 47, of: 50 }],
            ['total', { found: 12, of: 50 }]
          ])
        }
        grain={{ kind: 'trace' }}
        sample={null}
        open={open}
        onOpenChange={setOpen}
        onHover={onHover}
        {...props}
        fields={fields}
        onChange={(next) => {
          setFields(next);
          onChange(next);
        }}
      />
    );
  }
  render(<Harness />);
  return { onChange, onHover };
}

const lastKeys = (onChange: ReturnType<typeof vi.fn>) =>
  (onChange.mock.lastCall![0] as TrackedField[]).map((f) => f.key);
const lastField = (onChange: ReturnType<typeof vi.fn>, key: string) =>
  (onChange.mock.lastCall![0] as TrackedField[]).find((f) => f.key === key)!;

describe('ColumnList', () => {
  it('lists each column with where it reads from, and how often when not always', () => {
    renderList();
    expect(screen.getByText('3 of 100')).toBeInTheDocument();
    expect(screen.getByText('Metadata "order_id"')).toBeInTheDocument();
    expect(
      screen.getByText('"Price quote" table, row "Total", column "Amount"')
    ).toBeInTheDocument();
    expect(screen.getByText('94%')).toHaveAttribute(
      'title',
      'In 47 of the latest 50 rows'
    );
    expect(screen.getByText('24%')).toBeInTheDocument();
    // Found every time: nothing to say.
    expect(screen.queryByText('100%')).not.toBeInTheDocument();
  });

  it("groups a set's columns by the trace and each item", () => {
    renderList({
      grain: { kind: 'child', groupSpan: 'Quotes' },
      fields: [
        ...FIELDS,
        {
          key: 'time_value',
          label: 'Time',
          description: '',
          group: 'input',
          type: 'datetime',
          source: { kind: 'builtin', field: 'time' }
        }
      ]
    });
    const group = (name: string) =>
      within(screen.getByRole('region', { name }))
        .getAllByRole('button', { expanded: false })
        .map((b) => b.textContent);
    expect(group('Built in')).toEqual([expect.stringContaining('Time')]);
    expect(group('Trace')).toEqual([
      expect.stringContaining('Order ID'),
      expect.stringContaining('Customer')
    ]);
    // Picked from an item (output), with no sample to say otherwise.
    expect(group('Each item')).toEqual([expect.stringContaining('Total')]);
  });

  it("opens a column's settings, and changes them", () => {
    const { onChange } = renderList();
    fireEvent.click(screen.getByText('Total'));
    fireEvent.change(screen.getByLabelText('Column name'), {
      target: { value: 'Order total' }
    });
    fireEvent.click(screen.getByRole('checkbox', { name: 'Required' }));
    fireEvent.change(screen.getByLabelText('Type'), {
      target: { value: 'number' }
    });
    fireEvent.click(screen.getByRole('button', { name: 'Inputs' }));
    expect(lastField(onChange, 'total')).toEqual(
      expect.objectContaining({
        label: 'Order total',
        required: true,
        type: 'number',
        group: 'input'
      })
    );
    // Unticked, it's left out rather than kept as false.
    fireEvent.click(screen.getByRole('checkbox', { name: 'Required' }));
    expect(lastField(onChange, 'total').required).toBeUndefined();
  });

  it('rounds a numeric column, and drops the rounding for other types', () => {
    const { onChange } = renderList();
    fireEvent.click(screen.getByText('Total'));
    fireEvent.change(screen.getByLabelText('Round to'), {
      target: { value: '2' }
    });
    expect(lastField(onChange, 'total').places).toBe(2);
    fireEvent.change(screen.getByLabelText('Type'), {
      target: { value: 'text' }
    });
    expect(lastField(onChange, 'total').places).toBeUndefined();
    expect(screen.queryByLabelText('Round to')).not.toBeInTheDocument();
  });

  it("keeps a saved column's key, and lets a new one's change as it's typed", () => {
    renderList();
    fireEvent.click(screen.getByText('Order ID'));
    expect(screen.getByLabelText('Key')).toBeDisabled();
    fireEvent.click(screen.getByText('Total'));
    const key = screen.getByLabelText('Key');
    key.focus();
    fireEvent.change(key, { target: { value: 'grand_total' } });
    // Still the same field, so typing carries on.
    expect(screen.getByLabelText('Key')).toBe(key);
    expect(key).toHaveFocus();
    expect(key).toHaveValue('grand_total');
  });

  it('shows a column to only the portals chosen', () => {
    const { onChange } = renderList();
    fireEvent.click(screen.getByText('Total'));
    fireEvent.click(screen.getByRole('checkbox', { name: 'In every portal' }));
    expect(lastField(onChange, 'total').portals).toEqual([]);
    fireEvent.click(screen.getByRole('button', { name: 'Contoso' }));
    expect(lastField(onChange, 'total').portals).toEqual(['portal-2']);
  });

  it('adds a built-in column under a key no other column has, once', () => {
    const { onChange } = renderList();
    fireEvent.click(screen.getByRole('button', { name: 'Add' }));
    fireEvent.click(screen.getByText('Time'));
    // "time" is a record's own column.
    expect((onChange.mock.lastCall![0] as TrackedField[]).at(-1)).toEqual({
      key: 'time_value',
      label: 'Time',
      description: '',
      group: 'input',
      type: 'datetime',
      source: { kind: 'builtin', field: 'time' }
    });
    fireEvent.click(screen.getByRole('button', { name: 'Add' }));
    expect(
      screen.getByRole('button', { name: /^Time\s*When it started/ })
    ).toBeDisabled();
  });

  it('moves a column within its group by dragging, and not into another', () => {
    const { onChange } = renderList({
      grain: { kind: 'child', groupSpan: 'Quotes' }
    });
    const row = (label: string) => screen.getByText(label).closest('li')!;
    const drag = (from: string, to: string) => {
      const handle = row(from).querySelector('[draggable]')!;
      const dataTransfer = { setData: vi.fn(), effectAllowed: '' };
      fireEvent.dragStart(handle, { dataTransfer });
      fireEvent.dragOver(row(to), { dataTransfer });
      fireEvent.drop(row(to), { dataTransfer });
      fireEvent.dragEnd(handle, { dataTransfer });
    };
    drag('Customer', 'Order ID');
    expect(lastKeys(onChange)).toEqual(['customer', 'order_id', 'total']);
    onChange.mockClear();
    drag('Total', 'Customer');
    expect(onChange).not.toHaveBeenCalled();
  });

  it('moves a column with the arrow keys on its handle, within its group', () => {
    const { onChange } = renderList();
    const handle = screen.getByLabelText('Reorder Order ID');
    fireEvent.keyDown(handle, { key: 'ArrowDown' });
    expect(lastKeys(onChange)).toEqual(['customer', 'order_id', 'total']);
    // Still focused, to keep moving it.
    expect(screen.getByLabelText('Reorder Order ID')).toBe(handle);
    fireEvent.keyDown(handle, { key: 'ArrowDown' });
    expect(lastKeys(onChange)).toEqual(['customer', 'total', 'order_id']);
    onChange.mockClear();
    // Last already.
    fireEvent.keyDown(handle, { key: 'ArrowDown' });
    expect(onChange).not.toHaveBeenCalled();
  });

  it('removes a column from its settings', () => {
    const { onChange } = renderList();
    fireEvent.click(screen.getByText('Total'));
    fireEvent.click(screen.getByRole('button', { name: 'Remove' }));
    expect(lastKeys(onChange)).toEqual(['order_id', 'customer']);
    expect(screen.queryByLabelText('Column name')).not.toBeInTheDocument();
  });

  it('says which column is under the pointer', () => {
    const { onHover } = renderList();
    fireEvent.mouseEnter(screen.getByText('Total').closest('li')!);
    expect(onHover).toHaveBeenLastCalledWith('total');
  });

  it('says how to start when there are no columns', () => {
    renderList({ fields: [] });
    expect(screen.getByText('No columns yet')).toBeInTheDocument();
  });
});
