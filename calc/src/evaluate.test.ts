import { describe, expect, it } from 'vitest';

import { decimalText, readDecimal } from './decimal';
import { evaluate, type Operand } from './evaluate';
import { parseFormula } from './formula';

type Given = Record<string, number | string | null | 'REDACTED'>;

function run(source: string, given: Given = {}) {
  return evaluate(parseFormula(source), (key): Operand => {
    if (!(key in given)) {
      return { kind: 'unknown' };
    }
    const v = given[key];
    if (v === null) {
      return { kind: 'null' };
    }
    if (v === 'REDACTED') {
      return { kind: 'redacted' };
    }
    const d = readDecimal(v);
    return d ? { kind: 'number', value: d } : { kind: 'text' };
  });
}

function value(source: string, given: Given = {}): string {
  const r = run(source, given);
  if (r.kind !== 'number') {
    throw new Error(`${source} gave ${JSON.stringify(r)}`);
  }
  return decimalText(r.value);
}

describe('evaluate', () => {
  it('uses exact decimals, not floats', () => {
    expect(value('0.1 + 0.2')).toBe('0.3');
    expect(value('1.005 * 1000')).toBe('1005');
    expect(value('1 / 3')).toBe('0.3333333333333333333333333333333333');
  });

  it('reads a float as the decimal the engine computed', () => {
    expect(value('x', { x: 245.07870000000003 })).toBe('245.07870000000003');
    expect(value('x', { x: '0.03157025' })).toBe('0.03157025');
  });

  it('rounds halves away from zero, as spreadsheets do', () => {
    expect(value('round(2.5, 0)')).toBe('3');
    expect(value('round(-2.5, 0)')).toBe('-3');
    expect(value('round(1.005, 2)')).toBe('1.01');
    expect(value('mround(1.025, 0.05)')).toBe('1.05');
    expect(value('mround(-1.025, 0.05)')).toBe('-1.05');
  });

  it('floors and ceils towards their direction, to a step', () => {
    expect(value('floor(-1.5)')).toBe('-2');
    expect(value('ceil(-1.5)')).toBe('-1');
    expect(value('floor(7, 5)')).toBe('5');
    expect(value('floor(2000 * 0.2 / 1.7)')).toBe('235');
  });

  it('works out min, max, clamp, abs, sum and if', () => {
    expect(value('min(3, 1, 2)')).toBe('1');
    expect(value('max(-1, 0)')).toBe('0');
    expect(value('clamp(50.6 - 20.71, 0, 20.39)')).toBe('20.39');
    expect(value('clamp(5, 10, 1)')).toBe('1');
    expect(value('abs(2 - 5)')).toBe('3');
    expect(value('sum(1, 2, 3.5)')).toBe('6.5');
    expect(value('if(a > 0 and not b = 1, 1, 2)', { a: 1, b: 2 })).toBe('1');
    expect(value('-2 ^ 2')).toBe('-4');
    expect(value('2 ^ -2')).toBe('0.25');
  });

  it('only evaluates the branch of if() that is taken', () => {
    expect(value('if(a > 0, a, missing)', { a: 1, missing: null })).toBe('1');
  });

  it('passes not-calculated, redacted and text values up, worst first', () => {
    expect(run('a + n', { a: 1, n: null })).toEqual({ kind: 'null', key: 'n' });
    expect(run('a + r', { a: 1, r: 'REDACTED' })).toEqual({
      kind: 'unverifiable',
      key: 'r'
    });
    expect(run('n + r', { n: null, r: 'REDACTED' }).kind).toBe('unverifiable');
    expect(run('t * 2', { t: 'Unlimited' }).kind).toBe('error');
    expect(run('n + t', { n: null, t: 'Unlimited' }).kind).toBe('error');
  });

  it('refuses work that would be unbounded, as an error result', () => {
    expect(run('1 / 0').kind).toBe('error');
    expect(run('10 ^ 1001').kind).toBe('error');
    expect(run('10 ^ 31').kind).toBe('error');
    expect(run('(-4) ^ 0.5').kind).toBe('error');
    expect(run('x * 1', { x: 1e15 }).kind).toBe('error');
    expect(run('round(1, 13)').kind).toBe('error');
    expect(run('floor(1, 0)').kind).toBe('error');
    expect(run('mround(1, -0.05)').kind).toBe('error');
  });

  it('marks a fractional power as approximate', () => {
    expect(run('4 ^ 0.5')).toMatchObject({ kind: 'number', approximate: true });
    expect(value('4 ^ 0.5')).toBe('2');
    expect(run('4 ^ 2')).toMatchObject({ approximate: false });
  });

  it('works out a loan repayment exactly', () => {
    expect(
      value('round(p * r / (1 - (1 + r) ^ -n), 2)', {
        p: 500000,
        r: '0.005',
        n: 360
      })
    ).toBe('2997.75');
  });
});
