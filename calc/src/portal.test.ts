import { describe, expect, it } from 'vitest';

import { evaluateCalculation } from './calculate';
import { calculationSideForPortal } from './portal';
import type { Calculation, CalculationSide } from './types';

const side = (calc: Calculation): CalculationSide => {
  const { alerts: _alerts, ...result } = evaluateCalculation(calc);
  return { calculations: [calc], results: [result] };
};

const estimate = (extra: Partial<Calculation> = {}): Calculation => ({
  key: 'estimate',
  currency: 'AUD',
  inputs: [{ key: 'days', value: 10, sourceSpan: 'Private lookup' }],
  lines: [
    { key: 'a', quantity: 'days', rate: 1, value: 10 },
    { key: 'b', quantity: 'days', rate: 2, value: 21, sourceSpan: 'Shown' },
    { key: 'c', label: 'Worked out', formula: 'a * 2' },
    {
      key: 'd',
      formula: 'a + b',
      value: 31,
      expected: { value: 40, source: 'Billing system' }
    },
    { key: 'e', formula: 'nope', value: 1 }
  ],
  ...extra
});

const portal = (s: CalculationSide, visible: string[] = []) =>
  calculationSideForPortal(s, new Set(visible)) as CalculationSide;

describe('calculationSideForPortal', () => {
  it('sends no check results for lines that didn’t opt into alerts', () => {
    const result = portal(side(estimate())).results![0];
    expect(result.lines).toEqual([
      {
        key: 'a',
        status: 'stated',
        value: '10',
        formula: 'days * 1',
        quantity: '10',
        rate: '1'
      },
      {
        key: 'b',
        status: 'stated',
        value: '21',
        formula: 'days * 2',
        quantity: '10',
        rate: '2'
      },
      { key: 'c', status: 'computed', value: '20', formula: 'a * 2' },
      { key: 'd', status: 'stated', value: '31', formula: 'a + b' },
      { key: 'e', status: 'stated', value: '1', formula: 'nope' }
    ]);
    expect(Object.values(result.coverage).every((n) => n === 0)).toBe(true);
    expect(result.reconciliations).toEqual({
      within: 0,
      outside: 0,
      largest: null
    });
    expect(result.problems).toEqual([]);
  });

  it('leaves out the alert key, which is the team’s own', () => {
    const sent = portal(side(estimate({ alerts: 'warn', alertKey: 'globex' })));
    expect(sent.calculations[0]).not.toHaveProperty('alertKey');
    expect(sent.calculations[0].key).toBe('estimate');
  });

  it('sends everything when the calculation opts in', () => {
    const team = side(estimate({ alerts: 'warn' }));
    expect(portal(team).results).toEqual(team.results);
  });

  it('sends one line’s check, or one reconciliation, that opted in alone', () => {
    const calc = estimate();
    calc.lines[1] = { ...calc.lines[1], alerts: 'error' };
    calc.lines[3] = {
      ...calc.lines[3],
      expected: { value: 40, source: 'Billing system', level: 'warn' }
    };
    const team = side(calc);
    const lines = portal(team).results![0].lines;
    expect(lines[1]).toEqual(team.results![0].lines[1]);
    expect(lines[1]).toMatchObject({ status: 'fail', difference: '-1' });
    expect(lines[3]).toMatchObject({
      status: 'stated',
      expected: { value: '40', within: false }
    });
    expect(lines[3]).not.toHaveProperty('evaluated');
  });

  it('drops links to spans the portal can’t see', () => {
    const calc = portal(side(estimate()), ['Shown']).calculations[0];
    expect(calc.inputs![0]).not.toHaveProperty('sourceSpan');
    expect(calc.lines[1].sourceSpan).toBe('Shown');
  });

  it('leaves anything that isn’t a calculation side as it is', () => {
    const rows = { columns: ['A'], rows: [['x']] };
    expect(calculationSideForPortal(rows, new Set())).toBe(rows);
    expect(calculationSideForPortal(undefined, new Set())).toBeUndefined();
  });
});
