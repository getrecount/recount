// Turns a raw trace value into a record's typed value. Numbers are exact
// decimal strings ("6585.00", never a float), so totals and hashes are stable.
// Percentages are fractions (0.1 is 10%). Strings are parsed only by explicit
// rules; a sign is never guessed.

import { format } from 'date-fns';
import { TZDate } from '@date-fns/tz';

export type FieldType =
  | 'text'
  | 'id'
  | 'number'
  | 'money'
  | 'percent'
  | 'date'
  | 'datetime'
  | 'boolean';

export const FIELD_TYPES: readonly FieldType[] = [
  'text',
  'id',
  'number',
  'money',
  'percent',
  'date',
  'datetime',
  'boolean'
];

export const NUMERIC_TYPES: ReadonlySet<FieldType> = new Set([
  'number',
  'money',
  'percent'
]);

// Kept as the marker, never as a value.
export const REDACTED = Object.freeze({ __redacted: true as const });
export type Redacted = typeof REDACTED;

export function isRedacted(value: unknown): value is Redacted {
  return (
    !!value &&
    typeof value === 'object' &&
    (value as { __redacted?: unknown }).__redacted === true
  );
}

export type RecordValue = string | boolean | Redacted | null;

export type ValueProblem =
  'missing' | 'ambiguous' | 'unreadable' | 'not_a_single_value';

export type Converted =
  | { value: RecordValue; problem?: undefined }
  | { value: null; problem: ValueProblem };

const unreadable: Converted = { value: null, problem: 'unreadable' };

// Without the exponent notation String() uses for very large or small numbers.
export function numberToDecimal(n: number): string | null {
  if (!Number.isFinite(n)) {
    return null;
  }
  const text = String(n);
  if (!/e/i.test(text)) {
    return text === '-0' ? '0' : text;
  }
  const [mantissa, exponentText] = text.toLowerCase().split('e');
  const exponent = Number(exponentText);
  const negative = mantissa.startsWith('-');
  const [whole, fraction = ''] = mantissa.replace('-', '').split('.');
  const digits = whole + fraction;
  const point = whole.length + exponent;
  let result: string;
  if (point <= 0) {
    result = `0.${'0'.repeat(-point)}${digits}`;
  } else if (point >= digits.length) {
    result = digits + '0'.repeat(point - digits.length);
  } else {
    result = `${digits.slice(0, point)}.${digits.slice(point)}`;
  }
  return normaliseDecimal(`${negative ? '-' : ''}${result}`);
}

const DECIMAL = /^-?\d+(\.\d+)?$/;

// Keeps trailing zeros: "6585.00" is what was quoted.
function normaliseDecimal(text: string): string {
  const negative = text.startsWith('-');
  const [whole, fraction] = text.replace('-', '').split('.');
  const trimmed = whole.replace(/^0+(?=\d)/, '');
  const result = fraction === undefined ? trimmed : `${trimmed}.${fraction}`;
  return negative && /[1-9]/.test(result) ? `-${result}` : result;
}

// "10" -> "0.10", "-12.5" -> "-0.125".
export function percentToFraction(text: string): string {
  const negative = text.startsWith('-');
  const [whole, fraction = ''] = text.replace('-', '').split('.');
  const padded = whole.padStart(3, '0');
  const result = `${padded.slice(0, -2)}.${padded.slice(-2)}${fraction}`;
  return normaliseDecimal(`${negative ? '-' : ''}${result}`);
}

// "$6,585.00", "A$ 1,200", "AUD 12.50", "(12.00)" (negative), "-$3.10".
function parseMoney(text: string): string | null {
  let t = text.trim();
  let negative = false;
  if (/^\(.*\)$/.test(t)) {
    negative = true;
    t = t.slice(1, -1).trim();
  }
  if (t.startsWith('-')) {
    negative = !negative;
    t = t.slice(1).trim();
  }
  t = t
    .replace(/^(?:[A-Z]{3}|[A-Z]{1,2}\$|[$€£¥])\s*/u, '')
    .replace(/\s*(?:[A-Z]{3})$/u, '');
  if (t.startsWith('-')) {
    negative = !negative;
    t = t.slice(1);
  }
  t = t.replace(/,(?=\d{3}(\D|$))/g, '');
  if (!/^\d+(\.\d+)?$/.test(t)) {
    return null;
  }
  return normaliseDecimal(`${negative ? '-' : ''}${t}`);
}

// "4 plans found" -> "4", "1,234.5 kWh" -> "1234.5". Thousands separators only
// in groups of three, so "1,2" reads as 1.
function leadingNumber(text: string): string | null {
  const match = /^\s*(-?)\s*(\d{1,3}(?:,\d{3})+|\d+)(\.\d+)?/.exec(text);
  if (!match) {
    return null;
  }
  return normaliseDecimal(
    `${match[1]}${match[2].replace(/,/g, '')}${match[3] ?? ''}`
  );
}

function toText(raw: unknown): Converted {
  if (typeof raw === 'string') {
    return { value: raw };
  }
  if (typeof raw === 'number') {
    const decimal = numberToDecimal(raw);
    return decimal === null ? unreadable : { value: decimal };
  }
  if (typeof raw === 'boolean') {
    return { value: raw ? 'true' : 'false' };
  }
  if (Array.isArray(raw)) {
    const parts = raw.map((item) => toText(item));
    if (parts.some((p) => p.problem || typeof p.value !== 'string')) {
      return { value: null, problem: 'not_a_single_value' };
    }
    return { value: parts.map((p) => p.value).join('; ') };
  }
  return { value: null, problem: 'not_a_single_value' };
}

function toNumber(
  raw: unknown,
  type: 'number' | 'money' | 'percent'
): Converted {
  if (typeof raw === 'number') {
    const decimal = numberToDecimal(raw);
    return decimal === null ? unreadable : { value: decimal };
  }
  if (typeof raw !== 'string') {
    return Array.isArray(raw) || (raw && typeof raw === 'object')
      ? { value: null, problem: 'not_a_single_value' }
      : unreadable;
  }
  const text = raw.trim();
  if (type === 'money') {
    const money = parseMoney(text);
    return money === null ? unreadable : { value: money };
  }
  if (type === 'percent') {
    // A JSON number is already a fraction; a string is a percentage when it
    // says so ("10%").
    const number = leadingNumber(text);
    if (number === null) {
      return unreadable;
    }
    const percent = /^\s*-?\s*[\d,.]+\s*%/.test(text);
    return { value: percent ? percentToFraction(number) : number };
  }
  if (DECIMAL.test(text)) {
    return { value: normaliseDecimal(text) };
  }
  const number = leadingNumber(text);
  return number === null ? unreadable : { value: number };
}

// As many as a calculation line's value can be shown to.
export const MAX_PLACES = 6;

// Half away from zero, padded ("6585" -> "6585.00"). Digits, never floats.
export function roundDecimal(text: string, places: number): string {
  const negative = text.startsWith('-');
  const [whole, fraction = ''] = text.replace('-', '').split('.');
  let digits = BigInt(whole + fraction.slice(0, places).padEnd(places, '0'));
  if ((fraction[places] ?? '0') >= '5') {
    digits += 1n;
  }
  const padded = digits.toString().padStart(places + 1, '0');
  const result =
    places === 0
      ? padded
      : `${padded.slice(0, -places)}.${padded.slice(-places)}`;
  return negative && /[1-9]/.test(result) ? `-${result}` : result;
}

// A zoned date-time or epoch ms is read as the local date in the project's
// timezone.
function toDate(raw: unknown, timezone: string): Converted {
  if (typeof raw === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(raw.trim())) {
    const text = raw.trim();
    return validDate(text) ? { value: text } : unreadable;
  }
  const instant = toInstant(raw);
  return instant === null
    ? unreadable
    : { value: format(new TZDate(instant, timezone), 'yyyy-MM-dd') };
}

function validDate(text: string): boolean {
  const [y, m, d] = text.split('-').map(Number);
  const date = new Date(Date.UTC(y, m - 1, d));
  return (
    date.getUTCFullYear() === y &&
    date.getUTCMonth() === m - 1 &&
    date.getUTCDate() === d
  );
}

function toInstant(raw: unknown): Date | null {
  if (typeof raw === 'number' && Number.isFinite(raw)) {
    return new Date(raw);
  }
  if (typeof raw !== 'string') {
    return null;
  }
  // A time without a zone is ambiguous: refused rather than guessed.
  const text = raw.trim();
  if (
    !/^\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}(:\d{2}(\.\d+)?)?(Z|[+-]\d{2}:?\d{2})$/i.test(
      text
    )
  ) {
    return null;
  }
  const instant = new Date(text.replace(' ', 'T'));
  return Number.isNaN(instant.getTime()) ? null : instant;
}

function toDateTime(raw: unknown): Converted {
  const instant = toInstant(raw);
  return instant === null ? unreadable : { value: instant.toISOString() };
}

function toBoolean(raw: unknown): Converted {
  if (typeof raw === 'boolean') {
    return { value: raw };
  }
  if (raw === 1 || raw === 0) {
    return { value: raw === 1 };
  }
  if (typeof raw === 'string') {
    const text = raw.trim().toLowerCase();
    if (['true', 'yes', 'y', '1'].includes(text)) {
      return { value: true };
    }
    if (['false', 'no', 'n', '0'].includes(text)) {
      return { value: false };
    }
  }
  return unreadable;
}

// Null and undefined are missing, a problem only for required fields. For a
// percent, `places` counts places of the percentage: 2 keeps 10.25% (0.1025).
export function convertValue(
  raw: unknown,
  type: FieldType,
  options: { timezone: string; required?: boolean; places?: number }
): Converted {
  if (raw === undefined || raw === null || raw === '') {
    return options.required
      ? { value: null, problem: 'missing' }
      : { value: null };
  }
  if (isRedacted(raw)) {
    return { value: REDACTED };
  }
  switch (type) {
    case 'text':
    case 'id':
      return toText(raw);
    case 'number':
    case 'money':
    case 'percent': {
      const converted = toNumber(raw, type);
      const { places } = options;
      return places === undefined || typeof converted.value !== 'string'
        ? converted
        : {
            value: roundDecimal(
              converted.value,
              type === 'percent' ? places + 2 : places
            )
          };
    }
    case 'date':
      return toDate(raw, options.timezone);
    case 'datetime':
      return toDateTime(raw);
    case 'boolean':
      return toBoolean(raw);
  }
}

// For CSVs and the explorer.
export function valueText(value: unknown): string {
  if (value === null || value === undefined) {
    return '';
  }
  if (isRedacted(value)) {
    return 'Redacted';
  }
  if (typeof value === 'boolean') {
    return value ? 'true' : 'false';
  }
  return String(value);
}
