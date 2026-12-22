// The canonical, hashed CSV: every byte is fixed by the rows. UTF-8 with a BOM
// (so Excel reads it as UTF-8), RFC 4180 quoting, LF endings, ISO timestamps
// in UTC, exact decimals, and "Redacted" for redacted values.
//
// Values starting with =, +, -, @, tab or CR get a ' prefix so spreadsheets
// can't run them as formulas, except plain decimals in non-text columns (so
// -0.10 stays a number). The rule is part of the canonical bytes.

import { valueText, type FieldType, type RecordRow } from 'db';

export const BOM = '\uFEFF';

const FORMULA_START = /^[=+\-@\t\r]/;

export type CsvColumn = {
  // A field key, or one of the record's own columns.
  field: string;
  header: string;
  type: FieldType;
};

export const LEADING_HEADERS = [
  'Trace ID',
  'Item',
  'Time (UTC)',
  'Local date',
  'Workflow',
  'Environment',
  'Status',
  'Definition version'
] as const;

function escape(text: string): string {
  return /[",\n\r]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
}

export function csvCell(value: unknown, type: FieldType | 'text'): string {
  const text = valueText(value);
  const isText = type === 'text' || type === 'id';
  const guarded =
    FORMULA_START.test(text) && (isText || !isDecimal(text))
      ? `'${text}`
      : text;
  return escape(guarded);
}

export function csvLine(cells: string[]): string {
  return `${cells.join(',')}\n`;
}

export function csvHeader(columns: CsvColumn[]): string {
  return (
    BOM +
    csvLine(
      [...LEADING_HEADERS, ...columns.map((c) => c.header)].map((h) =>
        csvCell(h, 'text')
      )
    )
  );
}

// `workflow` is the label as the audience sees it.
export function csvRow(
  row: RecordRow,
  columns: CsvColumn[],
  workflow: string,
  columnValue: (row: RecordRow, field: string) => unknown
): string {
  return csvLine([
    csvCell(row.trace, 'id'),
    csvCell(row.item === null ? '' : String(row.item), 'number'),
    csvCell(row.dateCreated, 'datetime'),
    csvCell(row.date, 'date'),
    csvCell(workflow, 'text'),
    csvCell(row.environment, 'text'),
    csvCell(row.status, 'text'),
    csvCell(String(row.recordSetVersion), 'number'),
    ...columns.map((c) => csvCell(columnValue(row, c.field), c.type))
  ]);
}

// No floats, so a total is exactly the sum of what the CSV shows.
export function addDecimal(a: string, b: string): string {
  const scale = (s: string) => (s.includes('.') ? s.split('.')[1].length : 0);
  const digits = Math.max(scale(a), scale(b));
  const asInt = (s: string) => {
    const negative = s.startsWith('-');
    const [whole, fraction = ''] = s.replace('-', '').split('.');
    const value = BigInt(whole + fraction.padEnd(digits, '0'));
    return negative ? -value : value;
  };
  const sum = asInt(a) + asInt(b);
  const negative = sum < 0n;
  const text = (negative ? -sum : sum).toString().padStart(digits + 1, '0');
  const result =
    digits === 0 ? text : `${text.slice(0, -digits)}.${text.slice(-digits)}`;
  return negative ? `-${result}` : result;
}

export function isDecimal(value: unknown): value is string {
  return typeof value === 'string' && /^-?\d+(\.\d+)?$/.test(value);
}
