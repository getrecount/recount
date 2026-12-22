import { describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';

import type { CalculationCatalog, TrackedField } from '@/types/record';
import type { TraceDetail } from '@/types/trace';
import TracePicker from './TracePicker';

// A plan's cost over `days`, at $2 a day, and its stored result.
const cost = (days: number) => ({
  key: 'cost',
  title: 'Estimated cost',
  inputs: [{ key: 'days', label: 'Days costed', value: days }],
  lines: [{ key: 'supply', label: 'Supply', quantity: 'days', rate: 2 }]
});
const costResult = (days: number) => ({
  key: 'cost',
  lines: [
    {
      key: 'supply',
      value: String(days * 2),
      quantity: String(days),
      rate: '2'
    }
  ]
});
// The reference price comparison's Supply is a year, whatever the cost's.
const referencePrice = {
  key: 'reference_price',
  title: 'Reference price comparison',
  lines: [{ key: 'supply', label: 'Supply', quantity: 365, rate: 2 }]
};
const referencePriceResult = {
  key: 'reference_price',
  lines: [{ key: 'supply', value: '730', quantity: '365', rate: '2' }]
};

// A run with an item per plan under "Plan cost breakdowns".
const trace = (calculations: [unknown[], unknown[]][]) =>
  ({
    id: 'trace-1',
    name: 'Bill comparison',
    metadata: null,
    spans: [
      {
        id: 'g',
        name: 'Plan cost breakdowns',
        type: 'group',
        order: 0,
        parentOrder: null,
        input: null,
        output: null,
        metadata: null
      },
      ...calculations.map(([calcs, results], i) => ({
        id: `p${i}`,
        name: `#${i + 1} Plan ${i + 1}`,
        type: 'table',
        order: i + 1,
        parentOrder: 0,
        visibility: 'portal',
        input: null,
        output: { calculations: calcs, results },
        metadata: null
      }))
    ]
  }) as unknown as TraceDetail;

const grain = { kind: 'child', groupSpan: 'Plan cost breakdowns' } as const;

describe('TracePicker', () => {
  it('names the calculation a value is picked from, even when the item has only one', () => {
    const onPick = vi.fn();
    render(
      <TracePicker
        trace={trace([[[cost(96)], [costResult(96)]]])}
        grain={grain}
        fields={[]}
        onPick={onPick}
      />
    );
    fireEvent.click(screen.getByTitle('Add "Supply quantity" as a column'));
    expect(onPick).toHaveBeenCalledWith(
      expect.objectContaining({
        source: {
          kind: 'calculation',
          span: '$self',
          calculation: 'cost',
          line: 'supply',
          value: 'quantity'
        }
      })
    );
  });

  it('shows a field picked from one item as kept on an item with more calculations', () => {
    const onPick = vi.fn();
    const { rerender } = render(
      <TracePicker
        trace={trace([[[cost(96)], [costResult(96)]]])}
        grain={grain}
        fields={[]}
        onPick={onPick}
      />
    );
    fireEvent.click(screen.getByTitle('Add "Supply quantity" as a column'));
    const picked = onPick.mock.calls[0][0] as TrackedField;

    rerender(
      <TracePicker
        trace={trace([
          [
            [cost(91), referencePrice],
            [costResult(91), referencePriceResult]
          ]
        ])}
        grain={grain}
        fields={[picked]}
        onPick={onPick}
      />
    );
    // The cost's Supply quantity is kept; the reference price's isn't.
    expect(screen.getByTitle(`Kept as ${picked.label}`)).toHaveTextContent(
      '91'
    );
    expect(
      screen.getAllByTitle('Add "Supply quantity" as a column')
    ).toHaveLength(1);
  });

  // Recent runs had a plan with usage in two tiers; the item shown has none.
  const catalog: CalculationCatalog = {
    traces: 50,
    places: [
      {
        span: '$self',
        from: 'output',
        seen: 10,
        calculations: [
          {
            key: 'cost',
            title: 'Estimated cost',
            seen: 10,
            example: { trace: 'trace-1', span: 1 },
            inputs: [],
            lines: [
              {
                key: 'supply',
                label: 'Supply',
                money: true,
                seen: 10,
                example: { trace: 'trace-1', span: 1 },
                value: '192'
              },
              ...[1, 2].map((n) => ({
                key: `usage_${n}`,
                label: `Usage tier ${n} (first ${n * 10} kWh per day)`,
                money: true,
                seen: 3,
                example: { trace: 'trace-9', span: 4 },
                value: '3.31',
                quantity: '11',
                rate: '0.301'
              })),
              {
                key: 'usage',
                label: 'Usage',
                money: true,
                seen: 3,
                example: { trace: 'trace-9', span: 4 },
                value: '6.62'
              }
            ]
          }
        ]
      }
    ]
  };

  it("lists recent runs' lines the item lacks, and loads a run that has one", () => {
    const onPick = vi.fn();
    const onShowExample = vi.fn();
    render(
      <TracePicker
        trace={trace([[[cost(96)], [costResult(96)]]])}
        grain={grain}
        fields={[]}
        onPick={onPick}
        catalog={catalog}
        onShowExample={onShowExample}
      />
    );
    expect(
      screen.getByText('Usage tier 2 (first 20 kWh per day)')
    ).toBeInTheDocument();
    expect(screen.getAllByText('30%')).not.toHaveLength(0);

    // Picked from here, named without the run's figures, typed as money.
    fireEvent.click(
      screen.getByTitle(
        'Add "Usage tier 2" as a column (this value is from another trace)'
      )
    );
    expect(onPick).toHaveBeenCalledWith(
      expect.objectContaining({
        label: 'Usage tier 2',
        type: 'money',
        source: {
          kind: 'calculation',
          span: '$self',
          calculation: 'cost',
          line: 'usage_2'
        }
      })
    );

    fireEvent.click(
      screen.getByLabelText(
        'Show a trace with "Usage tier 1 (first 10 kWh per day)"'
      )
    );
    expect(onShowExample).toHaveBeenCalledWith({
      trace: 'trace-9',
      span: 4,
      calculation: 'cost',
      key: 'usage_1'
    });
  });

  it('adds a column for each tier at once', () => {
    const onPickMany = vi.fn();
    render(
      <TracePicker
        trace={trace([[[cost(96)], [costResult(96)]]])}
        grain={grain}
        fields={[]}
        onPick={vi.fn()}
        onPickMany={onPickMany}
        catalog={catalog}
      />
    );
    fireEvent.click(screen.getByLabelText('Add a column per tier of "Usage"'));
    fireEvent.click(screen.getByLabelText("Each tier's quantity"));
    fireEvent.click(screen.getByText('Add 4 columns'));
    expect(
      (onPickMany.mock.calls[0][0] as TrackedField[]).map((f) => f.label)
    ).toEqual([
      'Usage tier 1',
      'Usage tier 1 rate',
      'Usage tier 2',
      'Usage tier 2 rate'
    ]);
  });

  it("steps to another item, and opens at the item a key's example is on", () => {
    const twoPlans = trace([
      [[cost(96)], [costResult(96)]],
      [[cost(91)], [costResult(91)]]
    ]);
    const { unmount } = render(
      <TracePicker
        trace={twoPlans}
        grain={grain}
        fields={[]}
        onPick={vi.fn()}
      />
    );
    expect(screen.getAllByText('96')).not.toHaveLength(0);
    fireEvent.click(screen.getByLabelText('Next item'));
    expect(screen.getAllByText('91')).not.toHaveLength(0);
    expect(screen.queryAllByText('96')).toHaveLength(0);
    unmount();

    render(
      <TracePicker
        trace={twoPlans}
        grain={grain}
        fields={[]}
        onPick={vi.fn()}
        focus={{ span: 2, calculation: 'cost', key: 'supply' }}
      />
    );
    expect(screen.getAllByText('91')).not.toHaveLength(0);
    expect(screen.getByText('Supply').closest('tr')).toHaveAttribute(
      'data-focus'
    );
  });

  it('marks only the focused calculation\u2019s line when another on the step has its key', () => {
    render(
      <TracePicker
        trace={trace([
          [
            [cost(91), referencePrice],
            [costResult(91), referencePriceResult]
          ]
        ])}
        grain={grain}
        fields={[]}
        onPick={vi.fn()}
        focus={{ span: 1, calculation: 'reference_price', key: 'supply' }}
      />
    );
    const marked = document.querySelectorAll('[data-focus]');
    expect(marked).toHaveLength(1);
    expect(marked[0]).toHaveTextContent('730');
  });

  it('offers a step only another item has, as an item value', () => {
    const run = trace([[[cost(96)], [costResult(96)]]]);
    const withStep = {
      ...run,
      spans: [
        ...run.spans,
        {
          id: 'p2',
          name: '#2 Plan 2',
          type: 'table',
          order: 2,
          parentOrder: 0,
          input: null,
          output: { calculations: [cost(91)], results: [costResult(91)] },
          metadata: null
        },
        {
          id: 'd',
          name: 'Discounts',
          type: 'table',
          order: 3,
          parentOrder: 2,
          input: null,
          output: null,
          metadata: null
        }
      ]
    } as unknown as TraceDetail;
    const onPick = vi.fn();
    render(
      <TracePicker
        trace={withStep}
        grain={grain}
        fields={[]}
        onPick={onPick}
        catalog={{
          traces: 20,
          places: [
            {
              span: 'Discounts',
              from: 'output',
              seen: 1,
              calculations: [
                {
                  key: 'discounts',
                  title: 'Discounts',
                  seen: 1,
                  example: { trace: 'trace-1', span: 3 },
                  inputs: [],
                  lines: [
                    {
                      key: 'pay_on_time',
                      label: 'Pay on time',
                      money: true,
                      seen: 1,
                      example: { trace: 'trace-1', span: 3 },
                      value: '-20'
                    }
                  ]
                }
              ]
            }
          ]
        }}
      />
    );
    expect(screen.getByText(/Not in this item/)).toBeInTheDocument();
    fireEvent.click(
      screen.getByTitle(
        'Add "Pay on time" as a column (this value is from another trace)'
      )
    );
    expect(onPick).toHaveBeenCalledWith(
      expect.objectContaining({ group: 'output' })
    );
  });

  it("offers recent runs' keys only on the step of a name a source reads", () => {
    const step = (id: string, order: number) => ({
      id,
      name: 'Benchmark',
      type: 'table',
      order,
      parentOrder: null,
      input: null,
      output: {
        calculations: [referencePrice],
        results: [referencePriceResult]
      },
      metadata: null
    });
    render(
      <TracePicker
        trace={
          {
            id: 'trace-1',
            name: 'Bill comparison',
            metadata: null,
            spans: [step('b2', 5), step('b1', 4)]
          } as unknown as TraceDetail
        }
        grain={{ kind: 'trace' }}
        fields={[]}
        onPick={vi.fn()}
        catalog={{
          traces: 20,
          places: [
            {
              span: 'Benchmark',
              from: 'output',
              seen: 2,
              calculations: [
                {
                  key: 'reference_price',
                  title: 'Reference price comparison',
                  seen: 2,
                  example: { trace: 'trace-2', span: 4 },
                  inputs: [],
                  lines: [
                    {
                      key: 'usage',
                      label: 'Usage',
                      money: true,
                      seen: 1,
                      example: { trace: 'trace-2', span: 4 },
                      value: '12'
                    }
                  ]
                }
              ]
            }
          ]
        }}
      />
    );
    // Two cards, but only the first by order (b1) offers the line.
    expect(screen.getAllByText('Supply')).toHaveLength(2);
    expect(screen.getAllByText('Usage')).toHaveLength(1);
    const cards = screen
      .getAllByText('Supply')
      .map((el) => el.closest('section')!);
    expect(cards[1]).toHaveTextContent('Usage');
  });
  it('adds the values shift-clicked together, each under its own key', () => {
    const onPick = vi.fn();
    const onPickMany = vi.fn();
    render(
      <TracePicker
        trace={trace([[[cost(96)], [costResult(96)]]])}
        grain={grain}
        fields={[]}
        onPick={onPick}
        onPickMany={onPickMany}
      />
    );
    fireEvent.click(screen.getByTitle('Add "Supply" as a column'), {
      shiftKey: true
    });
    fireEvent.click(screen.getByTitle('Add "Supply quantity" as a column'), {
      shiftKey: true
    });
    fireEvent.click(screen.getByTitle('Add "Days costed" as a column'), {
      shiftKey: true
    });
    // Shift-clicked again, it's let go.
    fireEvent.click(screen.getByTitle('Add "Days costed" as a column'), {
      shiftKey: true
    });
    expect(onPick).not.toHaveBeenCalled();
    fireEvent.click(screen.getByText('Add as columns'));
    const added = onPickMany.mock.calls[0][0] as TrackedField[];
    expect(added.map((f) => f.label)).toEqual(['Supply', 'Supply quantity']);
    expect(new Set(added.map((f) => f.key)).size).toBe(2);
    expect(screen.queryByText('Add as columns')).not.toBeInTheDocument();
  });

  it('adds every value of a calculation line not kept yet', () => {
    const onPickMany = vi.fn();
    const { rerender } = render(
      <TracePicker
        trace={trace([[[cost(96)], [costResult(96)]]])}
        grain={grain}
        fields={[]}
        onPick={vi.fn()}
        onPickMany={onPickMany}
      />
    );
    fireEvent.click(screen.getByLabelText('Add 3 columns from "Supply"'));
    const added = onPickMany.mock.calls[0][0] as TrackedField[];
    expect(added.map((f) => f.label)).toEqual([
      'Supply',
      'Supply quantity',
      'Supply rate'
    ]);
    rerender(
      <TracePicker
        trace={trace([[[cost(96)], [costResult(96)]]])}
        grain={grain}
        fields={added.slice(0, 2)}
        onPick={vi.fn()}
        onPickMany={onPickMany}
      />
    );
    // One left: that's a click on it.
    expect(
      screen.queryByLabelText(/columns from "Supply"/)
    ).not.toBeInTheDocument();
  });

  it("marks where a column's value is, and finds an item that has it", () => {
    // The first plan has no reference price; the second has.
    const twoPlans = trace([
      [[cost(96)], [costResult(96)]],
      [
        [cost(91), referencePrice],
        [costResult(91), referencePriceResult]
      ]
    ]);
    const column: TrackedField = {
      key: 'reference_supply',
      label: 'Reference supply',
      description: '',
      group: 'output',
      type: 'money',
      source: {
        kind: 'calculation',
        span: '$self',
        calculation: 'reference_price',
        line: 'supply'
      }
    };
    render(
      <TracePicker
        trace={twoPlans}
        grain={grain}
        fields={[column]}
        onPick={vi.fn()}
        highlight={column}
        reveal={column}
      />
    );
    expect(
      screen.getByText(/“Reference supply” isn.t in this item/)
    ).toBeInTheDocument();
    fireEvent.click(screen.getByText('Find an item that has it'));
    expect(screen.getByTitle('Kept as Reference supply')).toHaveAttribute(
      'data-highlight'
    );
    expect(screen.getByTitle('Kept as Reference supply')).toHaveTextContent(
      '730'
    );
    expect(screen.queryByText(/isn.t in this item/)).not.toBeInTheDocument();
  });
  it("doesn't add a shift-clicked value again once it's been kept", () => {
    const onPick = vi.fn();
    const onPickMany = vi.fn();
    const props = {
      trace: trace([[[cost(96)], [costResult(96)]]]),
      grain,
      onPick,
      onPickMany
    };
    const { rerender } = render(<TracePicker {...props} fields={[]} />);
    fireEvent.click(screen.getByTitle('Add "Supply" as a column'), {
      shiftKey: true
    });
    fireEvent.click(screen.getByTitle('Add "Supply rate" as a column'), {
      shiftKey: true
    });
    // Then one clicked on its own.
    fireEvent.click(screen.getByTitle('Add "Supply" as a column'));
    rerender(<TracePicker {...props} fields={[onPick.mock.calls[0][0]]} />);
    expect(screen.getByText('1 value picked')).toBeInTheDocument();
    fireEvent.click(screen.getByText('Add as columns'));
    expect(
      (onPickMany.mock.calls[0][0] as TrackedField[]).map((f) => f.label)
    ).toEqual(['Supply rate']);
  });

  it('adds no more columns at once than fit', () => {
    const full = Array.from({ length: 99 }, (_, i): TrackedField => ({
      key: `f${i}`,
      label: `F${i}`,
      description: '',
      group: 'input',
      type: 'text',
      source: { kind: 'metadata', key: `f${i}` }
    }));
    render(
      <TracePicker
        trace={trace([[[cost(96)], [costResult(96)]]])}
        grain={grain}
        fields={full}
        onPick={vi.fn()}
        onPickMany={vi.fn()}
      />
    );
    // A line's three won't fit.
    expect(
      screen.queryByLabelText(/columns from "Supply"/)
    ).not.toBeInTheDocument();
    fireEvent.click(screen.getByTitle('Add "Supply" as a column'), {
      shiftKey: true
    });
    fireEvent.click(screen.getByTitle('Add "Supply rate" as a column'), {
      shiftKey: true
    });
    expect(screen.getByText(/only 1 more column fits/)).toBeInTheDocument();
    expect(screen.getByText('Add as columns')).toBeDisabled();
  });
});
