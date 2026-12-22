// 34 significant digits (decimal128's precision), so money and rates never
// pick up float error. A private clone, so no one else's Decimal settings
// affect ours.

import DecimalJs from 'decimal.js';

export const Decimal = DecimalJs.clone({
  precision: 34,
  // How intermediate results are cut to 34 digits.
  rounding: DecimalJs.ROUND_HALF_EVEN,
  // Results are stored as plain decimals, never in exponent form.
  toExpNeg: -40,
  toExpPos: 40
});
export type Decimal = InstanceType<typeof Decimal>;

// For sent numbers; computed ones use RESULT_LIMIT. Out of range is a line
// error, never a refused trace.
export const INPUT_LIMIT = new Decimal('1e15');
export const RESULT_LIMIT = new Decimal('1e30');
export const MAX_EXPONENT = 1000;
export const MAX_PLACES = 12;

const DECIMAL_STRING = /^-?(\d+(\.\d*)?|\.\d+)$/;

// A float is read as the shortest decimal that round-trips (what String()
// gives), so 245.07870000000003 stays as computed and 0.1 is 0.1. Strings
// keep up to 34 digits.
export function readDecimal(value: unknown): Decimal | null {
  if (typeof value === 'number') {
    return Number.isFinite(value) ? new Decimal(String(value)) : null;
  }
  if (typeof value === 'string') {
    const text = value.trim();
    if (!DECIMAL_STRING.test(text)) {
      return null;
    }
    const d = new Decimal(text);
    return d.sd(false) <= 34 ? d : null;
  }
  return null;
}

// No exponent, no trailing zeros, no negative zero.
export function decimalText(d: Decimal): string {
  return d.isZero() ? '0' : d.toFixed();
}

export function isRedacted(value: unknown): boolean {
  return (
    typeof value === 'object' &&
    value !== null &&
    (value as { __redacted?: unknown }).__redacted === true
  );
}
