import { describe, expect, it } from 'vitest';
import { evaluateCalculation, type Calculation } from 'calc';

import { catalogCalculations, type CatalogSpan } from './calculationCatalog';

const side = (...calcs: Calculation[]) => ({
  calculations: calcs,
  results: calcs.map(evaluateCalculation)
});

// Supply, then usage in `tiers` bands (or one charge).
const cost = (tiers: number): Calculation => ({
  key: 'cost',
  title: 'Plan cost',
  currency: 'AUD',
  inputs: [{ key: 'days', label: 'Days', value: 365 }],
  lines: [
    { key: 'supply', label: 'Supply', quantity: 'days', rate: 1, value: 365 },
    ...(tiers === 0
      ? [{ key: 'usage', label: 'Usage', quantity: 100, rate: 0.3, value: 30 }]
      : [
          ...Array.from({ length: tiers }, (_, i) => ({
            key: `usage_${i + 1}`,
            label: `Usage tier ${i + 1} (first ${10 * (i + 1)} kWh)`,
            quantity: 10,
            rate: 0.3,
            value: 3
          })),
          {
            key: 'usage',
            label: 'Usage',
            kind: 'subtotal' as const,
            formula: `sum(${Array.from({ length: tiers }, (_, i) => `usage_${i + 1}`).join(', ')})`,
            value: 3 * tiers
          }
        ]),
    {
      key: 'total',
      label: 'Total',
      kind: 'total',
      formula: 'sum_kind(charge, subtotal)'
    }
  ]
});

function run(trace: string, plans: Calculation[]): CatalogSpan[] {
  return [
    {
      trace,
      order: 0,
      parentOrder: null,
      name: 'Plans',
      input: null,
      output: null
    },
    ...plans.map((calc, i) => ({
      trace,
      order: i + 1,
      parentOrder: 0,
      name: `#${i + 1} Plan`,
      input: null,
      output: side(calc)
    })),
    {
      trace,
      order: 99,
      parentOrder: null,
      name: 'Summary',
      input: null,
      output: side({
        key: 'summary',
        lines: [{ key: 'best', value: 'Plan A' }]
      })
    }
  ];
}

const grain = { kind: 'child', groupSpan: 'Plans' } as const;

describe('catalogCalculations', () => {
  it('lists a line only some items have, in order, with how many had it and where to see one', () => {
    const catalog = catalogCalculations(
      [...run('t1', [cost(0), cost(2)]), ...run('t2', [cost(3), cost(0)])],
      grain,
      2
    );
    const items = catalog.places.find((p) => p.span === '$self')!;
    expect(items.seen).toBe(4);
    const calc = items.calculations[0];
    expect(calc).toMatchObject({ key: 'cost', title: 'Plan cost', seen: 4 });
    expect(calc.lines.map((l) => [l.key, l.seen])).toEqual([
      ['supply', 4],
      ['usage_1', 2],
      ['usage_2', 2],
      ['usage_3', 1],
      ['usage', 4],
      ['total', 4]
    ]);
    // The third tier is only in the second run's first plan.
    expect(calc.lines[3]).toMatchObject({
      label: 'Usage tier 3 (first 30 kWh)',
      money: true,
      example: { trace: 't2', span: 1 },
      value: '3',
      quantity: '10',
      rate: '0.3'
    });
    expect(calc.inputs).toEqual([
      {
        key: 'days',
        label: 'Days',
        seen: 4,
        example: { trace: 't1', span: 1 },
        value: 365
      }
    ]);
  });

  it('reads a span outside the items by its name', () => {
    const catalog = catalogCalculations(run('t1', [cost(0)]), grain, 1);
    expect(catalog.places.map((p) => [p.span, p.from])).toEqual([
      ['$self', 'output'],
      ['Summary', 'output']
    ]);
  });

  it('names every span by its name in trace grain', () => {
    const catalog = catalogCalculations(
      run('t1', [cost(0)]),
      { kind: 'trace' },
      1
    );
    expect(catalog.places.map((p) => p.span)).toEqual(['#1 Plan', 'Summary']);
  });

  it('counts only the first calculation of a key on a side, as a source reads it', () => {
    const catalog = catalogCalculations(
      [
        {
          trace: 't1',
          order: 0,
          parentOrder: null,
          name: 'Cost',
          input: null,
          output: side(cost(0), cost(2))
        }
      ],
      { kind: 'trace' },
      1
    );
    const calc = catalog.places[0].calculations[0];
    expect(calc.seen).toBe(1);
    expect(calc.lines.map((l) => l.key)).toEqual(['supply', 'usage', 'total']);
  });

  it('counts a key a calculation repeats once, as a source reads the first', () => {
    const calc: Calculation = {
      key: 'cost',
      lines: [
        { key: 'supply', value: 1 },
        { key: 'supply', value: 2 }
      ]
    };
    const catalog = catalogCalculations(
      [
        {
          trace: 't1',
          order: 0,
          parentOrder: null,
          name: 'Cost',
          input: null,
          output: side(calc)
        }
      ],
      { kind: 'trace' },
      1
    );
    expect(catalog.places[0].calculations[0].lines).toEqual([
      expect.objectContaining({ key: 'supply', seen: 1, value: '1' })
    ]);
  });

  it('takes a quantity and rate from a later item when the first had none', () => {
    const stated: Calculation = {
      key: 'cost',
      lines: [{ key: 'usage', value: 30 }]
    };
    const charged: Calculation = {
      key: 'cost',
      lines: [{ key: 'usage', quantity: 100, rate: 0.3, value: 30 }]
    };
    const catalog = catalogCalculations(run('t1', [stated, charged]), grain, 1);
    expect(catalog.places[0].calculations[0].lines[0]).toMatchObject({
      example: { trace: 't1', span: 1 },
      quantity: '100',
      rate: '0.3'
    });
  });

  it('reads the items under any span of the grain\u2019s name, as extraction does', () => {
    const catalog = catalogCalculations(
      [
        {
          trace: 't1',
          order: 0,
          parentOrder: null,
          name: 'Plans',
          input: null,
          output: { columns: [] }
        },
        {
          trace: 't1',
          order: 1,
          parentOrder: 0,
          name: '#1 Plan',
          input: null,
          output: side(cost(0))
        }
      ],
      grain,
      1
    );
    expect(catalog.places.map((p) => p.span)).toEqual(['$self']);
  });
});
