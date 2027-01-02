import { describe, expect, it } from 'vitest';

import {
  evaluateCalculation,
  storedResult,
  unevaluatedResult
} from './calculate';
import type { Calculation, Line } from './types';

const calc = (
  lines: Line[],
  extra: Partial<Calculation> = {}
): Calculation => ({
  key: 'estimate',
  title: 'Estimate',
  currency: 'AUD',
  inputs: [{ key: 'days', value: 365.25 }],
  lines,
  ...extra
});

const line = (c: Calculation, key: string) =>
  evaluateCalculation(c).lines.find((l) => l.key === key)!;

describe('checks', () => {
  it('passes a line within half the last shown place, and fails one beyond', () => {
    expect(
      line(calc([{ key: 'a', quantity: 2, rate: 1.0025, value: 2.01 }]), 'a')
        .status
    ).toBe('pass');
    const failed = line(
      calc([{ key: 'a', quantity: 2, rate: 1.0026, value: 2 }]),
      'a'
    );
    expect(failed).toMatchObject({
      status: 'fail',
      evaluated: '2.0052',
      difference: '0.0052'
    });
  });

  it('takes an absolute or a percentage tolerance', () => {
    const lines: Line[] = [{ key: 'a', quantity: 1, rate: 100.5, value: 100 }];
    expect(line(calc(lines), 'a').status).toBe('fail');
    expect(line(calc(lines, { tolerance: 0.5 }), 'a').status).toBe('pass');
    expect(line(calc(lines, { tolerance: '1%' }), 'a').status).toBe('pass');
    expect(line(calc(lines, { tolerance: '0.1%' }), 'a').status).toBe('fail');
  });

  it('defaults a percent tolerance to its 4 places of fraction', () => {
    const c = calc([{ key: 'p', unit: '%', formula: '1 / 3', value: 0.3333 }]);
    expect(line(c, 'p').status).toBe('pass');
    const off = calc([
      { key: 'p', unit: '%', formula: '1 / 3', value: 0.3334 }
    ]);
    expect(line(off, 'p').status).toBe('fail');
  });

  it('never checks a stated line, even with a quantity and rate', () => {
    const c = calc([
      { key: 'fee', quantity: 365, value: 12 },
      { key: 'demand', quantity: 4, rate: 2, formula: null, value: 999 }
    ]);
    expect(line(c, 'fee').status).toBe('stated');
    expect(line(c, 'demand')).toMatchObject({
      status: 'stated',
      quantity: '4',
      rate: '2'
    });
  });

  it('checks each line against the stated values above it, so one error stays one', () => {
    const c = calc([
      { key: 'a', quantity: 1, rate: 10, value: 11 },
      { key: 'b', formula: 'a * 2', value: 22 }
    ]);
    expect(line(c, 'a').status).toBe('fail');
    expect(line(c, 'b').status).toBe('pass');
  });

  it('computes a line with no value of its own, and lets lines below use it', () => {
    const c = calc([
      { key: 'mj', kind: 'working', formula: 'clamp(50.6, 0, 20.71) * days' },
      { key: 't1', quantity: 'mj', rate: 0.03157025, value: 238.81 }
    ]);
    expect(line(c, 'mj')).toMatchObject({
      status: 'computed',
      value: '7564.3275'
    });
    expect(line(c, 't1')).toMatchObject({
      status: 'pass',
      quantity: '7564.3275'
    });
  });

  it('sums only the lines above of the named kind or tag', () => {
    const c = calc([
      { key: 'a', quantity: 1, rate: 10, value: 10, tags: ['gst'] },
      { key: 'w', kind: 'working', formula: '99' },
      { key: 'b', quantity: 1, rate: 5, value: 5, tags: ['tax_free'] },
      { key: 'total', kind: 'total', formula: "sum_kind('charge')", value: 15 },
      { key: 'gst', kind: 'info', formula: "sum_tagged('gst') / 11" },
      { key: 'late', quantity: 1, rate: 1, value: 1 }
    ]);
    expect(line(c, 'total')).toMatchObject({
      status: 'pass',
      formula: 'sum(a, b)'
    });
    expect(line(c, 'gst').formula).toBe('sum(a) / 11');
  });
});

describe('problems stay on their line', () => {
  it('records a formula that can’t be read and keeps going', () => {
    const r = evaluateCalculation(
      calc([
        { key: 'a', formula: 'days *', value: 1 },
        { key: 'b', formula: 'nope(1)' },
        { key: 'c', formula: 'a + 1', value: 2 },
        { key: 'd', formula: 'b + 1' }
      ])
    );
    const [a, b, c, d] = r.lines;
    expect(a.status).toBe('error');
    expect(b).toMatchObject({
      status: 'error',
      reason: expect.stringMatching(/no function "nope"/)
    });
    expect(c.status).toBe('pass');
    expect(d).toMatchObject({
      status: 'error',
      reason: '"b" couldn\'t be evaluated.'
    });
  });

  it('explains a reference to a later line, the line itself, or nothing', () => {
    const r = evaluateCalculation(
      calc([
        { key: 'a', formula: 'b', value: 1 },
        { key: 'b', formula: 'b', value: 1 },
        { key: 'c', formula: 'missing', value: 1 }
      ])
    );
    expect(r.lines[0].reason).toMatch(/"b" is a later line/);
    expect(r.lines[1].reason).toMatch(/its own line/);
    expect(r.lines[2].reason).toMatch(/no input or line called "missing"/);
  });

  it('tells a stated number from a formula that couldn’t be calculated', () => {
    const c = calc(
      [
        { key: 'a', formula: 'gone * 2', value: null },
        { key: 'b', formula: 'gone * 2', value: 4 },
        { key: 'c', formula: 'days', value: null },
        { key: 'd', formula: 'days', value: 'Unlimited' }
      ],
      {
        inputs: [
          { key: 'days', value: 365.25 },
          { key: 'gone', value: null }
        ]
      }
    );
    expect(line(c, 'a').status).toBe('not_calculated');
    expect(line(c, 'b')).toMatchObject({
      status: 'fail',
      reason: expect.stringMatching(/wasn't calculated/)
    });
    expect(line(c, 'c')).toMatchObject({
      status: 'fail',
      reason: expect.stringMatching(/gives 365.25/)
    });
    expect(line(c, 'd').status).toBe('error');
  });

  it('treats a quantity × rate with a part not calculated as not calculated', () => {
    const c = calc([
      { key: 'cl', quantity: 'days', rate: null, value: null },
      { key: 'odd', quantity: 'days', rate: null, value: 12 },
      { key: 'shown', quantity: null, rate: 1, value: null, formula: null }
    ]);
    expect(line(c, 'cl')).toMatchObject({
      status: 'not_calculated',
      rate: null,
      reason: "Its rate wasn't calculated."
    });
    expect(line(c, 'odd')).toMatchObject({
      status: 'fail',
      reason: "The line states 12, but its rate wasn't calculated."
    });
    // A stated line's quantity and rate are only shown.
    expect(line(c, 'shown').status).toBe('stated');
  });

  it('names inputs and lines in reasons by their labels, not their keys', () => {
    const c = calc(
      [
        { key: 'cl', label: 'Controlled load', value: null },
        { key: 'total', label: 'Total', formula: 'cl + 1', value: 5 },
        { key: 'text', label: 'Plan', formula: 'plan_name * 2' },
        { key: 'early', label: 'Early', formula: 'late * 2' },
        { key: 'late', label: 'Late', value: 1 },
        { key: 'over', label: 'Over {days}', value: null },
        { key: 'uses_over', label: 'Uses over', formula: 'over * 2', value: 1 },
        { key: 'typo', label: 'Typo', formula: 'dayz * 2' }
      ],
      {
        inputs: [
          { key: 'days', value: 365.25 },
          { key: 'plan_name', label: 'Plan name', value: 'Basic' }
        ]
      }
    );
    expect(line(c, 'total').reason).toBe(
      'The line states 5, but its formula uses "Controlled load", which wasn\'t calculated.'
    );
    expect(line(c, 'text').reason).toBe('"Plan name" isn\'t a number.');
    expect(line(c, 'early').reason).toBe(
      '"Late" is a later line; a formula can only use inputs and lines above it.'
    );
    // A templated label, or a key with no label, keeps the key.
    expect(line(c, 'uses_over').reason).toMatch(/uses "over"/);
    expect(line(c, 'typo').reason).toBe(
      'There\'s no input or line called "dayz".'
    );
  });

  it('treats a redacted stated value as unverifiable', () => {
    const c = calc([
      { key: 'a', quantity: 1, rate: 1, value: { __redacted: true } }
    ]);
    expect(line(c, 'a').status).toBe('unverifiable');
  });

  it('lists keys that clash or can’t be used, and versions it can’t read', () => {
    const r = evaluateCalculation(
      calc(
        [
          { key: 'days', formula: '1', value: 1 },
          { key: 'min', formula: '1', value: 1 }
        ],
        { version: 2 }
      )
    );
    expect(r.problems).toEqual([
      expect.stringMatching(/version 2 isn't supported/),
      expect.stringMatching(/"days" is used more than once/),
      expect.stringMatching(/"min" isn't a usable key/)
    ]);
  });
});

describe('reconciling with another system', () => {
  it('reports each line within or outside its tolerance, and the largest gap', () => {
    const r = evaluateCalculation(
      calc([
        {
          key: 'a',
          quantity: 1,
          rate: 1018.6,
          value: 1018.6,
          expected: {
            value: 1019.3,
            source: 'Billing system',
            tolerance: '0.1%'
          }
        },
        {
          key: 'b',
          quantity: 1,
          rate: 2186.46,
          value: 2186.46,
          expected: { value: 2190, source: 'Billing system', tolerance: '0.1%' }
        }
      ])
    );
    expect(r.lines[0].expected).toMatchObject({
      within: true,
      difference: '-0.7',
      source: 'Billing system'
    });
    expect(r.lines[1].expected).toMatchObject({
      within: false,
      difference: '-3.54'
    });
    expect(r.reconciliations).toEqual({
      within: 1,
      outside: 1,
      largest: '3.54'
    });
  });
});

describe('primary line', () => {
  it('is the marked line, else the last total, else the last line', () => {
    expect(
      evaluateCalculation(
        calc([
          { key: 'a', primary: true },
          { key: 't', kind: 'total' }
        ])
      ).primary
    ).toBe('a');
    expect(
      evaluateCalculation(
        calc([
          { key: 't', kind: 'total' },
          { key: 'i', kind: 'info' }
        ])
      ).primary
    ).toBe('t');
    expect(
      evaluateCalculation(
        calc([{ key: 'x' }, { key: 'y' }], { layout: 'steps' })
      ).primary
    ).toBe('y');
  });
});

describe('alerts are opt-in', () => {
  const wrong: Line[] = [
    { key: 'a', label: 'Supply', quantity: 1, rate: 10, value: 11 }
  ];

  it('raises none without an opt-in, however a line fares', () => {
    const r = evaluateCalculation(
      calc([...wrong, { key: 'b', formula: 'x(' }])
    );
    expect(r.coverage).toMatchObject({ fail: 1, error: 1 });
    expect(r.alerts).toEqual([]);
  });

  it('shortens a long title so the label fits an alert’s 128 characters', () => {
    const [alert] = evaluateCalculation(
      calc(wrong, {
        alerts: 'warn',
        title: 'Estimated annual cost '.repeat(10)
      })
    ).alerts;
    expect(alert.label).toHaveLength(128);
    expect(alert.label).toMatch(/…: 1 line doesn't match its formula$/);
  });

  it('keys alerts by alertKey too, beside the calculation’s own key', () => {
    const r = evaluateCalculation(
      calc([...wrong, { key: 'b', formula: 'x(' }], {
        alerts: 'warn',
        alertKey: 'globex'
      })
    );
    expect(r.key).toBe('estimate');
    expect(r.alerts.map((a) => a.key)).toEqual([
      'estimate:globex:mismatch',
      'estimate:globex:unreadable'
    ]);
  });

  it('raises one alert per kind of problem when the calculation opts in', () => {
    const r = evaluateCalculation(
      calc([...wrong, { key: 'b', formula: 'x(' }], { alerts: 'warn' })
    );
    expect(r.alerts).toEqual([
      {
        key: 'estimate:mismatch',
        label: "Estimate: 1 line doesn't match its formula",
        level: 'warn',
        origin: 'recount',
        checks: [{ target: 'Supply', value: -1 }]
      },
      expect.objectContaining({
        label: "Estimate: 1 formula couldn't be evaluated",
        level: 'error'
      })
    ]);
  });

  it('gives a failure with no number a reason instead of a difference', () => {
    const r = evaluateCalculation(
      calc(
        [
          {
            key: 'total',
            label: 'Total',
            formula: 'gone * 2',
            value: 4,
            expected: {
              value: null,
              source: 'Billing system',
              reason: 'Not costed'
            }
          }
        ],
        {
          alerts: 'warn',
          inputs: [{ key: 'gone', value: null }]
        }
      )
    );
    expect(r.alerts.map((a) => a.checks)).toEqual([
      [
        {
          target:
            'Total: The line states 4, but its formula uses "gone", which wasn\'t calculated.'
        }
      ]
    ]);
  });

  it('alerts on placeholders that name nothing, beside broken formulas', () => {
    const lines: Line[] = [{ key: 'a', label: 'Supply over {dayz}', value: 1 }];
    const notes = ['Per {rte}.'];
    expect(evaluateCalculation(calc(lines, { notes })).alerts).toEqual([]);
    expect(
      evaluateCalculation(calc(lines, { notes, alerts: 'warn' })).alerts
    ).toEqual([
      {
        key: 'estimate:unreadable',
        label: 'Estimate: 2 placeholders name nothing',
        level: 'warn',
        origin: 'recount',
        checks: [
          {
            target: expect.stringMatching(/^Supply over \{dayz\}: \{dayz\}/)
          },
          { target: expect.stringMatching(/^\{rte\}/) }
        ]
      }
    ]);
    const [alert] = evaluateCalculation(
      calc([...lines, { key: 'b', formula: 'x(' }], { alerts: 'warn' })
    ).alerts;
    expect(alert).toMatchObject({
      label:
        "Estimate: 1 formula couldn't be evaluated, 1 placeholder names nothing",
      level: 'error'
    });
  });

  it('lets a line opt in or out on its own', () => {
    expect(
      evaluateCalculation(calc([{ ...wrong[0], alerts: 'error' }])).alerts[0]
        .level
    ).toBe('error');
    expect(
      evaluateCalculation(
        calc([{ ...wrong[0], alerts: 'none' }], { alerts: 'warn' })
      ).alerts
    ).toEqual([]);
  });

  it('lets an expected entry opt in its reconciliation alone', () => {
    const r = evaluateCalculation(
      calc([
        {
          key: 'a',
          quantity: 1,
          rate: 100,
          value: 100,
          expected: { value: 110, source: 'Billing system', level: 'warn' }
        }
      ])
    );
    expect(r.alerts).toEqual([
      {
        key: 'estimate:expected',
        label: 'Estimate: 1 line differs from Billing system',
        level: 'warn',
        origin: 'recount',
        checks: [{ target: 'a', value: -10 }]
      }
    ]);
  });
});

describe('quantity and rate formulas', () => {
  it('shows a quantity of sum_kind() as the sum its check uses', () => {
    const gst = line(
      calc([
        { key: 'a', value: 10 },
        { key: 'b', value: 5 },
        {
          key: 'gst',
          kind: 'info',
          quantity: "sum_kind('charge')",
          rate: 0.1,
          value: 1.5
        }
      ]),
      'gst'
    );
    expect(gst).toMatchObject({ status: 'pass', quantity: '15' });
  });
});

describe('placeholders', () => {
  it('records a {key} that names nothing on its line, or on the calculation', () => {
    const c = calc(
      [
        { key: 'a', label: 'Supply for {days}', value: 1 },
        { key: 'b', label: 'Usage', detail: 'At {rte}', value: 2 }
      ],
      { notes: ['Over {dayz}.'] }
    );
    const result = evaluateCalculation(c);
    expect(result.lines[0].problems).toBeUndefined();
    expect(result.lines[1]).toMatchObject({
      status: 'stated',
      problems: [expect.stringMatching(/^\{rte\} doesn't name/)]
    });
    expect(result.problems).toEqual([
      expect.stringMatching(/^\{dayz\} doesn't name/)
    ]);
  });
});

describe('exact values', () => {
  it('writes a tiny result as a plain decimal, never in exponent form', () => {
    expect(line(calc([{ key: 'x', formula: '0.1 ^ 45' }]), 'x').value).toBe(
      `0.${'0'.repeat(44)}1`
    );
  });
});

describe('an unevaluated calculation', () => {
  const c = calc([
    { key: 'supply', quantity: 'days', rate: 2, value: 730.5 },
    { key: 'fee', value: 5 },
    { key: 'note', value: 'Unlimited' },
    { key: 'total', kind: 'total', formula: "sum_kind('charge')" }
  ]);

  it('keeps every stated value, and marks the claimed lines with the reason', () => {
    const result = unevaluatedResult(c, 'internal');
    expect(result.lines).toEqual([
      { key: 'supply', status: 'error', value: '730.5', reason: 'internal' },
      { key: 'fee', status: 'stated', value: '5' },
      { key: 'note', status: 'stated', value: null },
      { key: 'total', status: 'error', value: null, reason: 'internal' }
    ]);
    expect(result.primary).toBe('total');
    expect(result.coverage).toMatchObject({ error: 2, stated: 2 });
  });

  it('is what a reader gets for a side stored without results', () => {
    const evaluated = evaluateCalculation(c);
    const { alerts: _alerts, ...stored } = evaluated;
    expect(storedResult({ calculations: [c], results: [stored] }, 0)).toEqual(
      evaluated
    );
    expect(storedResult({ calculations: [c] }, 0).lines[0]).toMatchObject({
      status: 'error',
      value: '730.5',
      reason: "This calculation wasn't evaluated."
    });
  });
});
