import { describe, expect, it } from 'vitest';

import {
  expandSums,
  FormulaError,
  isValidKey,
  parseFormula,
  printFormula,
  references
} from './formula';

const canonical = (source: string) => printFormula(parseFormula(source));

function errorCode(source: string): string | undefined {
  try {
    parseFormula(source);
    return undefined;
  } catch (e) {
    return e instanceof FormulaError ? e.code : 'other';
  }
}

describe('parseFormula', () => {
  it('prints a canonical form that keeps the meaning', () => {
    expect(canonical('max(a/b,0)')).toBe('max(a / b, 0)');
    expect(canonical('a-(b-c)')).toBe('a - (b - c)');
    expect(canonical('(a-b)-c')).toBe('a - b - c');
    expect(canonical('(a+b)*c')).toBe('(a + b) * c');
    expect(canonical('if(a>b and not c=d, 1, 2)')).toBe(
      'if(a > b and not c = d, 1, 2)'
    );
  });

  it('binds ^ tighter than unary minus, and right to left', () => {
    expect(canonical('-2^2')).toBe('-2 ^ 2');
    expect(canonical('(-2)^2')).toBe('(-2) ^ 2');
    expect(canonical('2^3^2')).toBe('2 ^ 3 ^ 2');
    expect(canonical('(2^3)^2')).toBe('(2 ^ 3) ^ 2');
    expect(canonical('(1 + r) ^ -n')).toBe('(1 + r) ^ (-n)');
  });

  it('reparses its own output to the same tree', () => {
    for (const source of [
      "round(sum_kind('charge'), 2)",
      'clamp(daily_usage - 20.71, 0, 20.39) * days',
      'principal * r / (1 - (1 + r) ^ -n)',
      'if(a <= 0 or b <> 1, -a, mround(b, 0.05))'
    ]) {
      const once = parseFormula(source);
      expect(parseFormula(printFormula(once))).toEqual(once);
    }
  });

  it('refuses what the language leaves out, with the reason', () => {
    expect(errorCode('a +')).toBe('syntax');
    expect(errorCode('1e5')).toBe('syntax');
    expect(errorCode('10%')).toBe('syntax');
    expect(errorCode('a > b')).toBe('type');
    expect(errorCode('a < b < c')).toBe('syntax');
    expect(errorCode('if(a, 1, 2)')).toBe('type');
    expect(errorCode('sum_kind(charge)')).toBe('type');
    expect(errorCode('lookup(a)')).toBe('unknown_function');
    expect(errorCode('clamp(1, 2)')).toBe('arity');
    expect(errorCode('min + 1')).toBe('syntax');
    expect(errorCode('')).toBe('syntax');
    expect(errorCode('a'.repeat(513))).toBe('too_long');
    expect(errorCode('('.repeat(40) + '1' + ')'.repeat(40))).toBe('too_deep');
  });

  it('explains a mistake in words', () => {
    expect(() => parseFormula('a > b')).toThrow(
      /comparisons only go in if\(\)/
    );
    expect(() => parseFormula('lookup(a)')).toThrow(
      /There's no function "lookup"/
    );
  });
});

describe('references and expandSums', () => {
  it('lists the keys a formula uses, once each', () => {
    expect(references(parseFormula('a + b * a - min(c, b)'))).toEqual([
      'a',
      'b',
      'c'
    ]);
  });

  it('expands sum_kind() and sum_tagged() into the keys they cover', () => {
    const node = expandSums(
      parseFormula("round(sum_kind('charge'), 2) + sum_tagged('none')"),
      (fn, name) => (fn === 'sum_kind' && name === 'charge' ? ['a', 'b'] : [])
    );
    expect(printFormula(node)).toBe('round(sum(a, b), 2) + 0');
  });
});

describe('isValidKey', () => {
  it('accepts lower-case keys and refuses reserved words', () => {
    expect(isValidKey('usage_1')).toBe(true);
    expect(isValidKey('min')).toBe(false);
    expect(isValidKey('and')).toBe(false);
    expect(isValidKey('Usage')).toBe(false);
    expect(isValidKey('1usage')).toBe(false);
    expect(isValidKey('a'.repeat(65))).toBe(false);
  });
});
