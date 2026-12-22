import { describe, expect, it } from 'vitest';

import { evaluateCalculation } from './calculate';
import cases from './conformance/cases.json';
import { drawCalculation, toTableSection, type DrawOptions } from './draw';
import type { Calculation, Line } from './types';

const draw = (calc: Calculation, options?: DrawOptions) =>
  drawCalculation(calc, evaluateCalculation(calc), options);

const cells = (calc: Calculation, key: string, options?: DrawOptions) => {
  const row = draw(calc, options).rows.find(
    (r) => r.type === 'line' && r.key === key
  );
  return row?.type === 'line' ? row : undefined;
};

// From the conformance suite: tiered charges and a chain of steps.
const charges = (cases as unknown as { calculation: Calculation }[])[0]
  .calculation;
const steps = (cases as unknown as { calculation: Calculation }[])[3]
  .calculation;

describe('charges layout', () => {
  it('draws a charges breakdown with exact rates', () => {
    const drawn = draw({
      ...charges,
      columnLabels: { rate: 'Rate (incl. GST)', amount: 'Amount (incl. GST)' }
    });
    expect(drawn.columns).toEqual([
      'Charge',
      'Quantity',
      'Rate (incl. GST)',
      'Amount (incl. GST)'
    ]);
    expect(cells(charges, 'supply')?.cells).toEqual([
      'Supply',
      '365.25 days',
      '$0.670883/day',
      '$245.04'
    ]);
    expect(cells(charges, 't1')?.cells).toEqual([
      'Usage tier 1',
      '7,564.33 MJ',
      '$0.03157/MJ',
      '$238.81'
    ]);
    expect(cells(charges, 't1_mj')).toMatchObject({
      cells: ['Tier 1 MJ', '', '', '7,564.33 MJ'],
      highlight: 'muted'
    });
  });

  it('draws a quantity in a currency as money, such as a discount’s base', () => {
    const calc: Calculation = {
      key: 'c',
      currency: 'AUD',
      lines: [
        { key: 'usage', label: 'Usage', value: 540.13 },
        {
          key: 'discount',
          label: 'Discount',
          quantity: 'usage',
          rate: -0.03,
          rateUnit: '%',
          value: -16.2
        },
        {
          key: 'both',
          label: 'Both',
          quantity: 'sum(usage, discount)',
          quantityUnit: 'AUD',
          rate: 0.1,
          rateUnit: '%'
        }
      ]
    };
    expect(cells(calc, 'discount')?.cells).toEqual([
      'Discount',
      '$540.13',
      '-3%',
      '-$16.20'
    ]);
    expect(cells(calc, 'both')?.cells[1]).toBe('$523.93');
  });

  it("draws a formula that couldn't be evaluated as such, not as not calculated", () => {
    const calc: Calculation = {
      key: 'c',
      currency: 'AUD',
      lines: [
        { key: 'a', label: 'Broken', formula: 'nope * 2' },
        { key: 'b', label: 'Broken, stated', formula: 'nope * 2', value: 5 },
        { key: 'c', label: 'Missing', value: null }
      ]
    };
    expect(cells(calc, 'a')?.cells[3]).toBe("Couldn't be evaluated");
    expect(cells(calc, 'b')?.cells[3]).toBe('$5.00');
    expect(cells(calc, 'c')?.cells[3]).toBe('Not calculated');
  });

  it('draws totals and info lines full width, as "Label: value"', () => {
    expect(cells(charges, 'total')).toMatchObject({
      cells: ['Estimated cost (incl. GST): $796.69'],
      fullWidth: true,
      highlight: 'info'
    });
    expect(cells(charges, 'gst')).toMatchObject({
      cells: ['Includes GST: $72.43'],
      highlight: 'muted'
    });
  });

  it('shows money signs, not-calculated and redacted values in words', () => {
    const calc: Calculation = {
      key: 'c',
      currency: 'AUD',
      inputs: [
        { key: 'days', value: 1, unit: 'days' },
        { key: 'secret', value: { __redacted: true } }
      ],
      lines: [
        { key: 'discount', label: 'Discount', formula: '-7.35', value: -7.35 },
        {
          key: 'cl',
          label: 'Controlled load supply',
          quantity: 'days',
          rate: 'secret',
          value: null
        },
        { key: 'fee', label: 'Fee', value: { __redacted: true } }
      ]
    };
    expect(cells(calc, 'discount')?.cells[3]).toBe('-$7.35');
    expect(cells(calc, 'cl')?.cells).toEqual([
      'Controlled load supply',
      '1 day',
      '',
      'Not calculated'
    ]);
    expect(cells(calc, 'fee')?.cells[3]).toBe('Redacted');
  });

  it('marks failed checks only when asked to', () => {
    const calc: Calculation = {
      key: 'c',
      currency: 'AUD',
      lines: [
        {
          key: 'a',
          label: 'A',
          quantity: 1,
          rate: 10,
          value: 11,
          highlight: 'success'
        }
      ]
    };
    expect(cells(calc, 'a')?.highlight).toBe('success');
    expect(cells(calc, 'a', { showChecks: true })?.highlight).toBe('danger');
  });
});

describe('who sees checks', () => {
  const calc = (extra: Partial<Calculation>, line: Partial<Line> = {}) =>
    ({
      key: 'c',
      currency: 'AUD',
      lines: [
        { key: 'a', label: 'A', quantity: 1, rate: 10, value: 11, ...line }
      ],
      ...extra
    }) as Calculation;

  it('shows a portal a failed check only where the line or calculation opts in', () => {
    const portal = { showChecks: 'opted_in' } as const;
    expect(cells(calc({}), 'a', portal)?.highlight).toBeNull();
    expect(cells(calc({ alerts: 'warn' }), 'a', portal)?.highlight).toBe(
      'danger'
    );
    expect(cells(calc({}, { alerts: 'error' }), 'a', portal)?.highlight).toBe(
      'danger'
    );
    expect(
      cells(calc({ alerts: 'warn' }, { alerts: 'none' }), 'a', portal)
        ?.highlight
    ).toBeNull();
  });
});

describe('check marks', () => {
  const calc: Calculation = {
    key: 'c',
    currency: 'AUD',
    inputs: [{ key: 'days', value: 365.25, unit: 'days' }],
    lines: [
      {
        key: 'supply',
        label: 'Supply',
        quantity: 'days',
        rate: 0.670883,
        value: 245.04
      },
      { key: 'fee', label: 'Fee', quantity: 1, rate: 10, value: 11 },
      { key: 'gst', label: 'GST', kind: 'info', formula: 'supply / 11' },
      { key: 'concessions', label: 'Concessions', kind: 'info', value: -20 },
      { key: 'bad', label: 'Bad', kind: 'info', formula: 'nope * 2', value: 3 },
      {
        key: 'total',
        label: 'Total',
        kind: 'total',
        formula: 'supply + fee',
        value: 256.04,
        expected: {
          value: 257,
          source: 'Billing system',
          tolerance: 0.5,
          reason: 'It bills 365 days a year'
        }
      }
    ]
  };
  const check = (key: string, options: DrawOptions = { showChecks: true }) =>
    cells(calc, key, options)?.check;

  it('shows the working with values in place, to the figure the formula gave', () => {
    expect(check('supply')).toEqual({
      status: 'pass',
      label: 'Matches its formula',
      detail: ['365.25 days \u00d7 0.670883 = $245.040016']
    });
    expect(check('gst')).toEqual({
      status: 'computed',
      label: 'Worked out by Recount',
      detail: ['$245.04 \u00f7 11 = $22.276364']
    });
  });

  it('says how far a failed line is from its formula, and why one can’t be checked', () => {
    expect(check('fee')).toEqual({
      status: 'fail',
      label: "Doesn't match its formula",
      detail: ['1 \u00d7 10 = $10.00', 'The line states $11.00, $1.00 off.']
    });
    expect(check('bad')).toEqual({
      status: 'error',
      label: "Its formula couldn't be checked",
      detail: ['nope \u00d7 2', 'There\'s no input or line called "nope".']
    });
  });

  it('adds a comparison with another system, flagged when outside its tolerance', () => {
    expect(check('total')).toEqual({
      status: 'pass',
      outside: true,
      label: 'Matches its formula',
      detail: [
        '$245.04 + $11.00 = $256.04',
        'Billing system: $257.00, $0.96 off, outside tolerance.',
        'It bills 365 days a year'
      ]
    });
  });

  it('says why a line can’t be checked, or agrees it wasn’t calculated', () => {
    const gaps: Calculation = {
      key: 'g',
      currency: 'AUD',
      inputs: [{ key: 'rate', value: null }],
      lines: [
        { key: 'fee', label: 'Fee', value: { __redacted: true } },
        { key: 'hidden', label: 'Hidden', formula: 'fee * 2', value: 4 },
        {
          key: 'cl',
          label: 'Controlled load',
          formula: 'rate * 2',
          value: null
        }
      ]
    };
    expect(cells(gaps, 'hidden', { showChecks: true })?.check).toMatchObject({
      status: 'unverifiable',
      label: "Can't be checked"
    });
    // Neutral, so a portal sees it too.
    expect(cells(gaps, 'cl', { showChecks: 'opted_in' })?.check).toEqual({
      status: 'not_calculated',
      label: 'Not calculated',
      detail: [
        'Not calculated \u00d7 2',
        'It uses "rate", which wasn\'t calculated.'
      ]
    });
  });

  it('has nothing to say about a stated line', () => {
    expect(check('concessions')).toBeUndefined();
  });

  it('shows a portal only the checks that opt in, and working that checks nothing', () => {
    const portal = { showChecks: 'opted_in' } as const;
    expect(check('supply', portal)).toBeUndefined();
    expect(check('fee', portal)).toBeUndefined();
    expect(check('total', portal)).toBeUndefined();
    expect(check('gst', portal)?.status).toBe('computed');
    expect(
      cells({ ...calc, alerts: 'warn' }, 'fee', portal)?.check?.status
    ).toBe('fail');
    // A reconciliation that opts in on its own shows even when the formula check doesn't.
    const reconciled: Calculation = {
      ...calc,
      lines: calc.lines.map((l) =>
        l.key === 'total'
          ? { ...l, expected: { ...l.expected!, level: 'warn' } }
          : l
      )
    };
    expect(cells(reconciled, 'total', portal)?.check).toEqual({
      status: 'stated',
      outside: true,
      label: 'Stated, compared with Billing system',
      detail: [
        'Billing system: $257.00, $0.96 off, outside tolerance.',
        'It bills 365 days a year'
      ]
    });
  });
});

describe('values', () => {
  it('marks a value Recount worked out with a fractional power as approximate', () => {
    const calc: Calculation = {
      key: 'c',
      layout: 'steps',
      lines: [
        { key: 'root', label: 'Root', formula: '2 ^ 0.5' },
        { key: 'given', label: 'Given', formula: '2 ^ 0.5', value: 1.41 }
      ]
    };
    expect(cells(calc, 'root')?.cells[2]).toBe('\u2248 1.41');
    expect(cells(calc, 'given')?.cells[2]).toBe('1.41');
    expect(cells(calc, 'root', { showChecks: true })?.check?.detail).toEqual([
      '2 ^ 0.5 \u2248 1.414214'
    ]);
  });

  it('shows an input quantity to 2 places, as a line in that unit', () => {
    const calc: Calculation = {
      key: 'c',
      layout: 'steps',
      inputs: [{ key: 'q', value: 7564.327512, unit: 'MJ' }],
      lines: [{ key: 'y', label: 'Y', formula: 'q * 2', unit: 'MJ' }],
      notes: ['{q}']
    };
    const drawn = draw(calc);
    expect(cells(calc, 'y')?.cells[1]).toBe('7,564.33 MJ \u00d7 2');
    expect(drawn.rows.at(-1)).toMatchObject({ text: '7,564.33 MJ' });
  });
});

describe('steps layout', () => {
  it('writes the working out with each value in place', () => {
    expect(cells(steps, 'self_consumed')?.cells).toEqual([
      'self_consumed',
      '6,200 kWh/yr × 40%',
      '2,480 kWh/yr'
    ]);
    expect(cells(steps, 'estimated_cost')?.cells[1]).toBe(
      '$401.78 + $966.40 − $186.00'
    );
    expect(cells(steps, 'exported')?.cells[1]).toBe('6,200 kWh/yr × (1 − 40%)');
    expect(cells(steps, 'bill_savings')?.cells).toEqual([
      'bill_savings',
      'round($2,400.00 − $1,182.18, 2)',
      '$1,217.82'
    ]);
  });

  it('prefers an explain template, and shows a stated line’s source', () => {
    const calc: Calculation = {
      key: 'c',
      layout: 'steps',
      currency: 'AUD',
      inputs: [
        { key: 'monthly_bill', value: 121.5, unit: 'AUD' },
        { key: 'days_per_month', value: 30.44, unit: 'days' }
      ],
      lines: [
        {
          key: 'daily_bill',
          label: 'Daily bill',
          unit: 'AUD',
          formula: 'monthly_bill / days_per_month',
          explain: '{monthly_bill} monthly bill ÷ {days_per_month}'
        },
        {
          key: 'production',
          label: 'Annual production',
          unit: 'kWh',
          value: 6200,
          source: 'Supplier estimate'
        }
      ]
    };
    expect(cells(calc, 'daily_bill')?.cells).toEqual([
      'Daily bill',
      '$121.50 monthly bill ÷ 30.44 days',
      '$3.99'
    ]);
    expect(cells(calc, 'production')?.cells[1]).toBe('Supplier estimate');
  });
});

describe('placeholders', () => {
  const lines: Line[] = [
    { key: 'a', label: 'Rate {rate} for {missing}', value: 1 }
  ];
  const calc: Calculation = {
    key: 'c',
    title: 'Costed on {usage}',
    currency: 'AUD',
    inputs: [
      { key: 'rate', value: 0.315, unit: 'AUD/kWh' },
      { key: 'usage', value: 0.4, unit: '%' }
    ],
    lines,
    notes: ['Usage is {usage} of the benchmark.']
  };

  it('fills known keys with their formatted value and leaves unknown ones', () => {
    const drawn = draw(calc);
    expect(drawn.title).toBe('Costed on 40%');
    expect(cells(calc, 'a')?.cells[0]).toBe('Rate $0.315/kWh for {missing}');
    expect(drawn.rows.at(-1)).toEqual({
      type: 'note',
      text: 'Usage is 40% of the benchmark.',
      highlight: 'muted'
    });
  });

  it('formats in the project locale', () => {
    expect(draw(calc, { locale: 'en-US' }).title).toBe('Costed on 40%');
    expect(cells(charges, 'supply', { locale: 'en-US' })?.cells[3]).toBe(
      'A$245.04'
    );
  });
});

describe('toTableSection', () => {
  it('lists each row’s check beside it, only when there is one', () => {
    const calc: Calculation = {
      key: 'c',
      currency: 'AUD',
      lines: [
        { key: 'a', label: 'A', value: 1 },
        { key: 'b', label: 'B', quantity: 1, rate: 2, value: 2 }
      ],
      notes: ['A note']
    };
    const section = toTableSection(draw(calc, { showChecks: true }));
    expect(section.rowChecks?.map((c) => c?.status ?? null)).toEqual([
      null,
      'pass',
      null
    ]);
    expect(toTableSection(draw(calc)).rowChecks).toBeUndefined();
  });

  it("gives today's table data, with spanned full-width rows and details on a new line", () => {
    const calc: Calculation = {
      ...charges,
      lines: charges.lines.map((l) =>
        l.key === 'supply' ? { ...l, detail: 'Plan rate' } : l
      ),
      notes: ['A note']
    };
    const section = toTableSection(draw(calc));
    expect(section.title).toBe(charges.title);
    expect(section.rows[0][0]).toBe('Supply\nPlan rate');
    expect(section.rows.at(-1)).toEqual([
      { __cellSpan: true, span: 4, value: 'A note' }
    ]);
    expect(section.rowHighlights).toHaveLength(section.rows.length);
  });
});
