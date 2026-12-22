import assert from 'node:assert/strict';
import { describe, it } from 'vitest';

import {
  convertValue,
  numberToDecimal,
  percentToFraction,
  REDACTED,
  roundDecimal,
  valueText,
  type FieldType
} from './recordValues';

const tz = 'Australia/Sydney';
const convert = (raw: unknown, type: FieldType, required = false) =>
  convertValue(raw, type, { timezone: tz, required });

describe('convertValue', () => {
  it('treats missing values as empty, or a problem when required', () => {
    for (const raw of [undefined, null, '']) {
      assert.deepEqual(convert(raw, 'text'), { value: null });
      assert.deepEqual(convert(raw, 'money', true), {
        value: null,
        problem: 'missing'
      });
    }
  });

  it('keeps redaction markers as markers, whatever the type', () => {
    assert.deepEqual(convert({ __redacted: true }, 'money'), {
      value: REDACTED
    });
    assert.deepEqual(convert({ __redacted: true }, 'text'), {
      value: REDACTED
    });
  });

  it('reads text, joining lists and refusing objects', () => {
    assert.deepEqual(convert('Initech', 'text'), { value: 'Initech' });
    assert.deepEqual(convert(3000, 'id'), { value: '3000' });
    assert.deepEqual(convert(false, 'text'), { value: 'false' });
    assert.deepEqual(convert(['Initech', 'Globex'], 'text'), {
      value: 'Initech; Globex'
    });
    assert.deepEqual(convert({ a: 1 }, 'text'), {
      value: null,
      problem: 'not_a_single_value'
    });
    assert.deepEqual(convert([{ a: 1 }], 'text'), {
      value: null,
      problem: 'not_a_single_value'
    });
  });

  it('keeps JSON numbers as exact decimals', () => {
    assert.deepEqual(convert(6585, 'money'), { value: '6585' });
    assert.deepEqual(convert(0.1, 'number'), { value: '0.1' });
    assert.deepEqual(convert(-0.1, 'percent'), { value: '-0.1' });
  });

  it('parses money strings by the explicit rule', () => {
    const cases: [string, string | null][] = [
      ['$6,585.00', '6585.00'],
      ['A$ 1,200', '1200'],
      ['AUD 12.50', '12.50'],
      ['12.50 AUD', '12.50'],
      ['(12.00)', '-12.00'],
      ['-$3.10', '-3.10'],
      ['$-3.10', '-3.10'],
      ['€0.99', '0.99'],
      ['about $5', null],
      ['$1,23', null]
    ];
    for (const [raw, expected] of cases) {
      assert.deepEqual(
        convert(raw, 'money'),
        expected === null
          ? { value: null, problem: 'unreadable' }
          : { value: expected },
        raw
      );
    }
  });

  it('reads percentages as fractions, and never guesses a sign', () => {
    assert.deepEqual(convert('10%', 'percent'), { value: '0.10' });
    assert.deepEqual(convert('10% less than ref. price', 'percent'), {
      value: '0.10'
    });
    assert.deepEqual(convert('-2.5 %', 'percent'), { value: '-0.025' });
    assert.deepEqual(convert('0.25', 'percent'), { value: '0.25' });
    assert.deepEqual(convert('n/a', 'percent'), {
      value: null,
      problem: 'unreadable'
    });
  });

  it('reads numbers, taking a leading number from text', () => {
    assert.deepEqual(convert('1,234.5', 'number'), { value: '1234.5' });
    assert.deepEqual(convert('4 plans found in CDR', 'number'), {
      value: '4'
    });
    assert.deepEqual(convert('007', 'number'), { value: '7' });
    assert.deepEqual(convert('none', 'number'), {
      value: null,
      problem: 'unreadable'
    });
    assert.deepEqual(convert(true, 'number'), {
      value: null,
      problem: 'unreadable'
    });
    assert.deepEqual(convert([1, 2], 'number'), {
      value: null,
      problem: 'not_a_single_value'
    });
  });

  it('reads dates in the project timezone', () => {
    assert.deepEqual(convert('2026-03-14', 'date'), { value: '2026-03-14' });
    // 10pm UTC on the 13th is the 14th in Sydney.
    assert.deepEqual(convert('2026-03-13T22:00:00Z', 'date'), {
      value: '2026-03-14'
    });
    assert.deepEqual(convert('2026-02-30', 'date'), {
      value: null,
      problem: 'unreadable'
    });
    // A time without a zone is ambiguous.
    assert.deepEqual(convert('2026-03-13T22:00:00', 'date'), {
      value: null,
      problem: 'unreadable'
    });
  });

  it('reads date-times as UTC instants', () => {
    assert.deepEqual(convert('2026-03-14T09:30:00+11:00', 'datetime'), {
      value: '2026-03-13T22:30:00.000Z'
    });
    assert.deepEqual(convert(Date.UTC(2026, 2, 13), 'datetime'), {
      value: '2026-03-13T00:00:00.000Z'
    });
    assert.deepEqual(convert('2026-03-14', 'datetime'), {
      value: null,
      problem: 'unreadable'
    });
  });

  it('reads booleans', () => {
    assert.deepEqual(convert(true, 'boolean'), { value: true });
    assert.deepEqual(convert('Yes', 'boolean'), { value: true });
    assert.deepEqual(convert(0, 'boolean'), { value: false });
    assert.deepEqual(convert('maybe', 'boolean'), {
      value: null,
      problem: 'unreadable'
    });
  });
});

describe('rounding', () => {
  it('rounds numbers half away from zero, padded to the places', () => {
    const round = (raw: unknown, type: FieldType, places: number) =>
      convertValue(raw, type, { timezone: tz, places });
    assert.deepEqual(round(511.459575, 'money', 2), { value: '511.46' });
    assert.deepEqual(round('$6,585', 'money', 2), { value: '6585.00' });
    assert.deepEqual(round('-2.345', 'number', 2), { value: '-2.35' });
    assert.deepEqual(round(365.25, 'number', 0), { value: '365' });
    // A percent's places are the percentage's: 10.255% to 10.26%.
    assert.deepEqual(round(0.10255, 'percent', 2), { value: '0.1026' });
    assert.deepEqual(round('10.255%', 'percent', 0), { value: '0.10' });
    // Problems and redactions are left as they are.
    assert.deepEqual(round('n/a', 'money', 2), {
      value: null,
      problem: 'unreadable'
    });
    assert.deepEqual(round({ __redacted: true }, 'money', 2), {
      value: REDACTED
    });
    assert.deepEqual(round('Initech', 'text', 2), { value: 'Initech' });
  });

  it('carries into the whole number, pads, and never leaves a -0', () => {
    assert.equal(roundDecimal('9.995', 2), '10.00');
    assert.equal(roundDecimal('0.5', 0), '1');
    assert.equal(roundDecimal('-0.004', 2), '0.00');
    assert.equal(roundDecimal('0.0049', 3), '0.005');
    assert.equal(roundDecimal('13680.87989895', 2), '13680.88');
    assert.equal(roundDecimal('1.4003', 6), '1.400300');
  });
});

describe('numberToDecimal', () => {
  it('avoids exponent notation', () => {
    assert.equal(numberToDecimal(1e21), '1000000000000000000000');
    assert.equal(numberToDecimal(1.5e-7), '0.00000015');
    assert.equal(numberToDecimal(-2.5e-7), '-0.00000025');
    assert.equal(numberToDecimal(-0), '0');
    assert.equal(numberToDecimal(Number.NaN), null);
  });
});

describe('percentToFraction', () => {
  it('moves the point two places', () => {
    assert.equal(percentToFraction('10'), '0.10');
    assert.equal(percentToFraction('100'), '1.00');
    assert.equal(percentToFraction('5'), '0.05');
    assert.equal(percentToFraction('-12.5'), '-0.125');
    assert.equal(percentToFraction('0'), '0.00');
  });
});

describe('valueText', () => {
  it('prints values as stored', () => {
    assert.equal(valueText('6585.00'), '6585.00');
    assert.equal(valueText(true), 'true');
    assert.equal(valueText(REDACTED), 'Redacted');
    assert.equal(valueText(null), '');
  });
});
