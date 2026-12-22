import { describe, it, expect } from 'vitest';
import { evaluateCalculation, type Calculation } from 'calc';

import type { TraceDetail } from '@/types/trace';
import {
  changesExtraction,
  itemHasValue,
  columnPlace,
  inPlaceOrder,
  sameForEachItem,
  calculationFieldType,
  calculationGrid,
  calculationsOf,
  childSpans,
  definitionProblem,
  descendants,
  describeSource,
  fieldKeyFrom,
  guessType,
  jsonLeaves,
  labelCellValue,
  labelPrefix,
  pickedField,
  rowName,
  steadyLabel,
  tableCellSource,
  tableOf,
  textAfterLabel,
  tierFields,
  type PickCalculation
} from './recordFields';
import type {
  CatalogPlace,
  RecordSetDefinition,
  TrackedField
} from '@/types/record';

describe('fieldKeyFrom', () => {
  it('makes a key from a label, unlike any taken', () => {
    expect(fieldKeyFrom('Annual cost (incl. GST)', [])).toBe(
      'annual_cost_incl_gst'
    );
    expect(fieldKeyFrom('annualCostWithGST', [])).toBe('annual_cost_with_gst');
    expect(fieldKeyFrom('Postcode', ['postcode'])).toBe('postcode_2');
    expect(fieldKeyFrom('Postcode', ['postcode', 'postcode_2'])).toBe(
      'postcode_3'
    );
  });

  it('starts with a letter and keeps clear of the record’s own columns', () => {
    expect(fieldKeyFrom('2024 rate', [])).toBe('field_2024_rate');
    expect(fieldKeyFrom('Status', [])).toBe('status_value');
    expect(fieldKeyFrom('!!!', [])).toBe('field');
  });
});

describe('guessType', () => {
  it.each([
    [6585, 'number'],
    ['$6,585.00', 'money'],
    ['10% less than ref. price', 'percent'],
    ['1,204', 'number'],
    ['2026-03-14T03:00:00Z', 'datetime'],
    ['2026-03-14', 'date'],
    [true, 'boolean'],
    ['Initech', 'text'],
    [null, 'text']
  ])('reads %j as %s', (value, type) => {
    expect(guessType(value)).toBe(type);
  });
});

describe('jsonLeaves', () => {
  it('lists every value with its pointer, escaping keys', () => {
    expect(
      jsonLeaves({ plan: { id: 'A1', 'a/b': 1 }, rates: [0.3, { peak: 0.4 }] })
    ).toEqual([
      { pointer: '/plan/id', value: 'A1' },
      { pointer: '/plan/a~1b', value: 1 },
      { pointer: '/rates/0', value: 0.3 },
      { pointer: '/rates/1/peak', value: 0.4 }
    ]);
  });

  it('stops at the limit, and has nothing to pick in a bare value', () => {
    expect(jsonLeaves({ a: 1, b: 2, c: 3 }, 2)).toHaveLength(2);
    expect(jsonLeaves('just text')).toEqual([]);
  });
});

describe('tables', () => {
  const data = {
    columns: ['Label', { label: 'Value' }, 'Note'],
    sections: [
      { rows: [['Postcode', '3000', 'x']] },
      {
        rows: [
          ['Usage', { __cellSpan: true, span: 2, value: '4,200' }],
          ['', 1, 2],
          ['', 3, 4]
        ]
      }
    ]
  };

  it('lays out sections, each cell at the columns it covers', () => {
    expect(tableOf(data)).toEqual({
      columns: ['Label', 'Value', 'Note'],
      sections: [
        {
          title: null,
          rows: [
            [
              { value: 'Postcode', column: 0, span: 1 },
              { value: '3000', column: 1, span: 1 },
              { value: 'x', column: 2, span: 1 }
            ]
          ]
        },
        {
          title: null,
          rows: [
            [
              { value: 'Usage', column: 0, span: 1 },
              { value: '4,200', column: 1, span: 2 }
            ],
            [
              { value: '', column: 0, span: 1 },
              { value: 1, column: 1, span: 1 },
              { value: 2, column: 2, span: 1 }
            ],
            [
              { value: '', column: 0, span: 1 },
              { value: 3, column: 1, span: 1 },
              { value: 4, column: 2, span: 1 }
            ]
          ]
        }
      ]
    });
    expect(tableOf({ text: 'not a table' })).toBeNull();
  });

  it('finds a cell by its row label, or by position when labels repeat', () => {
    const table = tableOf(data)!;
    expect(
      tableCellSource('Current bill data', 'output', table, 0, 0, 1)
    ).toEqual({
      kind: 'table',
      span: 'Current bill data',
      row: { label: 'Postcode' }
    });
    // Untitled sections can't be named, so positions span all sections.
    expect(tableCellSource('$self', 'input', table, 1, 1, 2)).toEqual({
      kind: 'table',
      span: '$self',
      from: 'input',
      row: { index: 2 },
      column: 'Note'
    });
  });

  describe('titled sections and spanned label cells', () => {
    const cs = (span: number, value: string) => ({
      __cellSpan: true,
      span,
      value
    });
    const plan = tableOf({
      columns: ['Charge', 'Quantity', 'Rate', 'Amount'],
      sections: [
        {
          title: 'Actual usage',
          rows: [
            ['Supply', '365 days', '$1.80/day', '$657.18'],
            [cs(4, 'Total (incl. GST): $4,080.70')]
          ]
        },
        {
          title: 'Benchmarks - ref. price: $2,334.00',
          rows: [
            ['Supply', '365 days', '$1.80/day', '$657.17'],
            [cs(3, 'Unconditional (incl. GST): $2,334.00'), 'equal'],
            [cs(3, 'Conditional (incl. GST): $2,054.00'), '12% less']
          ]
        }
      ]
    })!;

    it('names a section by its title, or how it starts', () => {
      expect(tableCellSource('$self', 'output', plan, 0, 0, 3)).toEqual({
        kind: 'table',
        span: '$self',
        section: 'Actual usage',
        row: { label: 'Supply' },
        column: 'Amount'
      });
      expect(tableCellSource('$self', 'output', plan, 1, 0, 3)).toMatchObject({
        section: 'Benchmarks - ref. price',
        row: { label: 'Supply' }
      });
    });

    it('finds a row whose label carries a value by how it starts', () => {
      expect(rowName(plan, 0, 1)).toBe('Total (incl. GST)');
      expect(labelCellValue(plan, 0, 1)).toBe('$4,080.70');
      expect(tableCellSource('$self', 'output', plan, 0, 1, 1)).toEqual({
        kind: 'table',
        span: '$self',
        section: 'Actual usage',
        row: { label: 'Total (incl. GST)', match: 'prefix' }
      });
      // A cell after a spanned label cell is found by its column.
      expect(tableCellSource('$self', 'output', plan, 1, 2, 3)).toMatchObject({
        row: { label: 'Conditional (incl. GST)', match: 'prefix' },
        column: 'Amount'
      });
      expect(labelCellValue(plan, 0, 0)).toBeNull();
    });

    it('reads a label like the extraction does', () => {
      expect(labelPrefix('Total (incl. GST): $4,080.70')).toBe(
        'Total (incl. GST)'
      );
      expect(labelPrefix('Supply')).toBeNull();
      expect(textAfterLabel('Refund: -$5.00', 'Refund')).toBe('-$5.00');
      expect(textAfterLabel('Refund - $5.00', 'Refund')).toBe('$5.00');
    });
  });
});

describe('descendants', () => {
  it('finds every span under one, at any depth', () => {
    const trace = {
      spans: [
        { order: 1, parentOrder: null },
        { order: 2, parentOrder: 1 },
        { order: 3, parentOrder: 2 },
        { order: 4, parentOrder: null }
      ]
    } as unknown as TraceDetail;
    expect(descendants(trace, 1).map((s) => s.order)).toEqual([2, 3]);
    expect(descendants(trace, 4)).toEqual([]);
  });
});

describe('childSpans', () => {
  it('finds the items under the group span', () => {
    const trace = {
      spans: [
        { order: 1, type: 'group', name: 'Compared plans', parentOrder: null },
        { order: 2, type: 'table', name: 'A1 Initech', parentOrder: 1 },
        { order: 3, type: 'table', name: 'Other', parentOrder: null }
      ]
    } as unknown as TraceDetail;
    expect(
      childSpans(trace, { kind: 'child', groupSpan: 'Compared plans' }).map(
        (s) => s.name
      )
    ).toEqual(['A1 Initech']);
    expect(childSpans(trace, { kind: 'trace' })).toEqual([]);
  });

  it('finds them under any span of the name, in order, as extraction does', () => {
    const trace = {
      spans: [
        { order: 1, type: 'table', name: 'Plans', parentOrder: null },
        { order: 3, type: 'table', name: 'B', parentOrder: 1 },
        { order: 2, type: 'table', name: 'A', parentOrder: 1 }
      ]
    } as unknown as TraceDetail;
    expect(
      childSpans(trace, { kind: 'child', groupSpan: 'Plans' }).map(
        (s) => s.name
      )
    ).toEqual(['A', 'B']);
  });
});

describe('describeSource and pickedField', () => {
  it('says what a source reads', () => {
    expect(describeSource({ kind: 'metadata', key: 'Quote ID' })).toBe(
      'Metadata "Quote ID"'
    );
    expect(
      describeSource({
        kind: 'table',
        span: '$self',
        row: { label: 'Annual cost' }
      })
    ).toBe('each item table, row "Annual cost"');
  });

  it('says what a calculation source reads', () => {
    expect(describeSource({ kind: 'calculation', span: '$self' })).toBe(
      'each item calculation, headline line'
    );
    expect(
      describeSource({
        kind: 'calculation',
        span: 'Plan',
        calculation: 'reference',
        line: 'supply',
        value: 'rate'
      })
    ).toBe('"Plan" calculation "reference", line "supply" rate');
  });

  it('makes a field from a picked value', () => {
    expect(
      pickedField({
        label: 'Annual cost',
        value: '$6,585.00',
        source: { kind: 'json', span: '$self', path: '/annualCost' },
        group: 'output',
        taken: []
      })
    ).toEqual({
      key: 'annual_cost',
      label: 'Annual cost',
      description: '',
      group: 'output',
      type: 'money',
      source: { kind: 'json', span: '$self', path: '/annualCost' }
    });
  });
});

describe('definitionProblem', () => {
  const definition = {
    scope: [{ field: 'name', op: 'is', value: 'Order fulfilment' }],
    grain: { kind: 'trace' },
    fields: [
      {
        key: 'order_id',
        label: 'Order ID',
        description: '',
        group: 'input',
        type: 'id',
        source: { kind: 'metadata', key: 'order_id' }
      }
    ],
    retention: '2y'
  };

  it('accepts a definition the editor can show', () => {
    expect(definitionProblem(definition)).toBeNull();
    expect(
      definitionProblem({
        ...definition,
        grain: { kind: 'child', groupSpan: 'Line items' }
      })
    ).toBeNull();
  });

  it.each([
    [[], 'must be an object'],
    [{ ...definition, scope: {} }, '"scope"'],
    [{ ...definition, grain: { kind: 'child' } }, '"grain"'],
    [{ ...definition, fields: undefined }, '"fields"'],
    [
      {
        ...definition,
        fields: [{ ...definition.fields[0], type: 'currency' }]
      },
      'Field 1'
    ],
    [
      { ...definition, fields: [{ ...definition.fields[0], source: null }] },
      'Field 1'
    ],
    [{ ...definition, retention: '5y' }, '"retention"']
  ])('says what is wrong with %j', (value, problem) => {
    expect(definitionProblem(value)).toContain(problem);
  });
});

function ingested(...calcs: Calculation[]) {
  return {
    calculations: calcs,
    results: calcs.map((c) => {
      const { alerts: _alerts, ...result } = evaluateCalculation(c);
      return result;
    })
  };
}

const ESTIMATE: Calculation = {
  key: 'estimate',
  title: 'Estimate',
  inputs: [{ key: 'days', label: 'Days', value: 365.25 }],
  lines: [
    {
      key: 'supply',
      label: 'Supply',
      quantity: 'days',
      rate: 0.5,
      value: 182.63
    },
    { key: 'demand', label: 'Demand', value: 'Per period' }
  ]
};

describe('calculationsOf', () => {
  it('lists each calculation\u2019s inputs and the values each line offers', () => {
    expect(calculationsOf(ingested(ESTIMATE))).toEqual([
      {
        key: 'estimate',
        title: 'Estimate',
        inputs: [{ key: 'days', label: 'Days', value: 365.25 }],
        lines: [
          {
            key: 'supply',
            label: 'Supply',
            money: false,
            values: [
              { read: 'value', value: '182.63' },
              { read: 'quantity', value: '365.25' },
              { read: 'rate', value: '0.5' }
            ]
          },
          {
            key: 'demand',
            label: 'Demand',
            money: false,
            values: [{ read: 'value', value: 'Per period' }]
          }
        ]
      }
    ]);
  });
});

describe('steadyLabel', () => {
  it('drops the bracketed figures that change from run to run', () => {
    expect(steadyLabel('Usage tier 1 (first 11 kWh per day)')).toBe(
      'Usage tier 1'
    );
    expect(steadyLabel('Demand (3.2 kW, charged per bill period)')).toBe(
      'Demand'
    );
    expect(steadyLabel('Total (incl. GST)')).toBe('Total (incl. GST)');
    expect(steadyLabel('(30 days)')).toBe('(30 days)');
  });
});

describe('calculationFieldType', () => {
  it('types a money line as money, and its quantity and rate as numbers', () => {
    expect(calculationFieldType('value', true, '3.31')).toBe('money');
    expect(calculationFieldType('rate', true, '0.301')).toBe('number');
    expect(calculationFieldType('value', false, 'Per period')).toBe('text');
  });
});

// The item shown: a flat-rate plan, with no tiers.
const FLAT: PickCalculation[] = [
  {
    key: 'cost',
    title: 'Plan cost',
    inputs: [],
    lines: [
      {
        key: 'supply',
        label: 'Supply',
        money: true,
        values: [{ read: 'value', value: '412.5' }]
      },
      {
        key: 'usage',
        label: 'Usage',
        money: true,
        values: [{ read: 'value', value: '1203.11' }]
      }
    ]
  }
];

// What the scope's recent runs had: some plans' usage in tiers.
const TIERED: CatalogPlace = {
  span: '$self',
  from: 'output',
  seen: 40,
  calculations: [
    {
      key: 'cost',
      title: 'Plan cost',
      seen: 40,
      example: { trace: 't1', span: 1 },
      inputs: [],
      lines: [
        {
          key: 'supply',
          label: 'Supply',
          money: true,
          seen: 40,
          example: { trace: 't1', span: 1 },
          value: '400'
        },
        ...[1, 2, 10].map((n) => ({
          key: `usage_${n}`,
          label: `Usage tier ${n} (first ${n * 10} kWh per day)`,
          money: true,
          seen: n === 10 ? 1 : 15,
          example: { trace: 't2', span: n },
          value: '3.31',
          quantity: '11',
          rate: '0.301'
        })),
        {
          key: 'usage',
          label: 'Usage',
          money: true,
          seen: 40,
          example: { trace: 't1', span: 1 },
          value: '900'
        }
      ]
    }
  ]
};

describe('calculationGrid', () => {
  it("merges in recent runs' lines the item lacks, with how often each is had and where", () => {
    const [calc] = calculationGrid(FLAT, TIERED);
    expect(
      calc.lines.map((l) => [
        l.key,
        l.here,
        l.seen && `${l.seen.count}/${l.seen.of}`
      ])
    ).toEqual([
      ['supply', true, '40/40'],
      ['usage_1', false, '15/40'],
      ['usage_2', false, '15/40'],
      ['usage_10', false, '1/40'],
      ['usage', true, '40/40']
    ]);
    expect(calc.lines[0].values).toEqual([{ read: 'value', value: '412.5' }]);
    expect(calc.lines[1]).toMatchObject({
      example: { trace: 't2', span: 1 },
      tierOf: 'usage',
      values: [
        { read: 'value', value: '3.31' },
        { read: 'quantity', value: '11' },
        { read: 'rate', value: '0.301' }
      ]
    });
    // Tiers in number order, not as text sorts them.
    expect(calc.lines[4].tiers).toEqual(['usage_1', 'usage_2', 'usage_10']);
  });

  it('lays out the item alone before the catalogue loads', () => {
    const [calc] = calculationGrid(FLAT, null);
    expect(calc.lines.map((l) => [l.key, l.here, l.seen])).toEqual([
      ['supply', true, null],
      ['usage', true, null]
    ]);
  });
});

describe('tierFields', () => {
  it("makes a column per tier and value asked for, named without each run's figures", () => {
    const [calc] = calculationGrid(FLAT, TIERED);
    const base = calc.lines.find((l) => l.key === 'usage')!;
    const kept = {
      key: 'usage_tier_1',
      source: {
        kind: 'calculation',
        span: '$self',
        calculation: 'cost',
        line: 'usage_1'
      }
    } as unknown as TrackedField;
    const made = tierFields({
      calculation: calc,
      base,
      reads: ['value', 'rate'],
      span: '$self',
      from: 'output',
      group: 'output',
      fields: [kept]
    });
    expect(made.map((f) => [f.key, f.label, f.type])).toEqual([
      ['usage_tier_1_rate', 'Usage tier 1 rate', 'number'],
      ['usage_tier_2', 'Usage tier 2', 'money'],
      ['usage_tier_2_rate', 'Usage tier 2 rate', 'number'],
      ['usage_tier_10', 'Usage tier 10', 'money'],
      ['usage_tier_10_rate', 'Usage tier 10 rate', 'number']
    ]);
    expect(made[1].source).toEqual({
      kind: 'calculation',
      span: '$self',
      calculation: 'cost',
      line: 'usage_2'
    });
  });
});

describe('where a column comes from', () => {
  const grain = { kind: 'child', groupSpan: 'Compared plans' } as const;
  // A trace with two items, each with a "Cost" step, and a run-level
  // "Request" step.
  const sample = {
    spans: [
      { order: 1, type: 'json', name: 'Request', parentOrder: null },
      { order: 2, type: 'group', name: 'Compared plans', parentOrder: null },
      { order: 3, type: 'table', name: 'A1 Initech', parentOrder: 2 },
      { order: 4, type: 'table', name: 'Cost', parentOrder: 3 },
      { order: 5, type: 'table', name: 'B2 Contoso', parentOrder: 2 },
      { order: 6, type: 'table', name: 'Cost', parentOrder: 5 }
    ]
  } as unknown as TraceDetail;
  const field = (
    key: string,
    source: TrackedField['source'],
    group: TrackedField['group'] = 'input'
  ): TrackedField => ({
    key,
    label: key,
    description: '',
    group,
    type: 'text',
    source
  });
  const time = field('time', { kind: 'builtin', field: 'time' });
  const status = field('status', { kind: 'builtin', field: 'status' });
  const client = field('client', { kind: 'metadata', key: 'Client' });
  const postcode = field('postcode', {
    kind: 'json',
    span: 'Request',
    path: '/postcode'
  });
  const name = field('name', { kind: 'span_name', span: '$self' }, 'output');
  const cost = field('cost', { kind: 'json', span: 'Cost', path: '/total' });

  it("places each by whether it's built in, the trace's or each item's", () => {
    expect(
      [time, client, postcode, name, cost].map((f) =>
        columnPlace(f, grain, sample)
      )
    ).toEqual(['builtin', 'trace', 'trace', 'item', 'item']);
  });

  it("goes by how it was picked when there's no sample", () => {
    expect(columnPlace(cost, grain, null)).toBe('trace');
    expect(columnPlace({ ...cost, group: 'output' }, grain, null)).toBe('item');
  });

  it('has no items in a set with a row per trace', () => {
    expect(columnPlace(cost, { kind: 'trace' }, sample)).toBe('trace');
  });

  it('says which are the same on every row a trace makes', () => {
    expect(
      [time, status, client, cost].map((f) => sameForEachItem(f, grain, sample))
    ).toEqual([true, false, true, false]);
    expect(sameForEachItem(client, { kind: 'trace' }, sample)).toBe(false);
  });

  it('orders columns by place, keeping their order within each', () => {
    expect(
      inPlaceOrder([cost, client, time, name, postcode], grain, sample).map(
        (f) => f.key
      )
    ).toEqual(['time', 'client', 'postcode', 'cost', 'name']);
  });
});

describe('changesExtraction', () => {
  const definition = {
    scope: [{ field: 'name', op: 'is', value: 'Quotes' }],
    grain: { kind: 'trace' },
    retention: '2y',
    fields: [
      {
        key: 'a',
        label: 'A',
        description: '',
        group: 'input',
        type: 'number',
        source: { kind: 'metadata', key: 'a' }
      },
      {
        key: 'b',
        label: 'B',
        description: '',
        group: 'output',
        type: 'text',
        source: { kind: 'metadata', key: 'b' }
      }
    ]
  } as RecordSetDefinition;

  it('ignores labels, descriptions, groups and column order', () => {
    expect(
      changesExtraction(definition, {
        ...definition,
        fields: [...definition.fields]
          .reverse()
          .map((f) => ({ ...f, label: 'x', description: 'y', group: 'input' }))
      })
    ).toBe(false);
  });

  it('counts what a column reads and how', () => {
    const changed = (patch: Partial<TrackedField>) =>
      changesExtraction(definition, {
        ...definition,
        fields: [{ ...definition.fields[0], ...patch }, definition.fields[1]]
      });
    expect(changed({ type: 'text' })).toBe(true);
    expect(changed({ places: 2 })).toBe(true);
    expect(changed({ required: true })).toBe(true);
    expect(changed({ source: { kind: 'metadata', key: 'c' } })).toBe(true);
    expect(
      changesExtraction(definition, {
        ...definition,
        grain: { kind: 'child', groupSpan: 'Plans' }
      })
    ).toBe(true);
  });
});

describe('itemHasValue', () => {
  const grain = { kind: 'child', groupSpan: 'Plans' } as const;
  const calc = (key: string, line: string) => ({
    key,
    lines: [{ key: line, label: line, value: 1 }]
  });
  const trace = {
    spans: [
      {
        order: 1,
        type: 'json',
        name: 'Request',
        parentOrder: null,
        input: { postcode: '3000' },
        output: null
      },
      { order: 2, type: 'group', name: 'Plans', parentOrder: null },
      {
        order: 3,
        type: 'table',
        name: 'A',
        parentOrder: 2,
        output: { calculations: [calc('cost', 'supply')] }
      },
      {
        order: 4,
        type: 'table',
        name: 'B',
        parentOrder: 2,
        output: {
          calculations: [calc('cost', 'supply'), calc('discount', 'usage')]
        }
      },
      {
        order: 5,
        type: 'json',
        name: 'Tariff',
        parentOrder: 4,
        output: { name: 'Flexi' }
      }
    ]
  } as unknown as TraceDetail;
  const [a, b] = childSpans(trace, grain);
  const field = (source: TrackedField['source']): TrackedField => ({
    key: 'k',
    label: 'K',
    description: '',
    group: 'output',
    type: 'text',
    source
  });

  it("checks an item's calculation for the line a column reads", () => {
    const discount = field({
      kind: 'calculation',
      span: '$self',
      calculation: 'discount',
      line: 'usage'
    });
    expect(itemHasValue(discount, trace, grain, a)).toBe(false);
    expect(itemHasValue(discount, trace, grain, b)).toBe(true);
  });

  it("checks an item's own step for the JSON value a column reads", () => {
    const tariff = field({ kind: 'json', span: 'Tariff', path: '/name' });
    expect(itemHasValue(tariff, trace, grain, a)).toBe(false);
    expect(itemHasValue(tariff, trace, grain, b)).toBe(true);
  });

  it("counts a value of the trace's own as every item's", () => {
    const postcode = field({
      kind: 'json',
      span: 'Request',
      from: 'input',
      path: '/postcode'
    });
    expect(itemHasValue(postcode, trace, grain, a)).toBe(true);
    expect(
      itemHasValue(field({ kind: 'metadata', key: 'x' }), trace, grain, a)
    ).toBe(true);
    expect(
      itemHasValue(
        field({ kind: 'json', span: 'Nowhere', path: '/x' }),
        trace,
        grain,
        a
      )
    ).toBe(false);
  });
});
