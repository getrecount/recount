import type {
  FieldType,
  RecordDetail,
  RecordGrain,
  RecordSetDefinition
} from '@/types/record';
import type { IssuedFile, RecordsResult } from '@/types/report';

// Matches the PDF's formatRecordValue (reports/src/render/layout.ts), plus
// field rounding. Display only; the CSV keeps exact values.

function groupDigits(whole: string): string {
  return whole.replace(/\B(?=(\d{3})+(?!\d))/g, ',');
}

// "-1234.5" -> "−$1,234.50": grouped, a true minus, padded to `minPlaces`.
function formatDecimal(text: string, symbol: string, minPlaces: number) {
  const [, sign, whole, fraction = ''] = /^(-?)(\d+)(?:\.(\d+))?$/.exec(text)!;
  const shown = fraction.padEnd(minPlaces, '0');
  return `${sign ? '−' : ''}${symbol}${groupDigits(whole)}${shown ? `.${shown}` : ''}`;
}

function isRedacted(value: unknown): boolean {
  return (
    !!value &&
    typeof value === 'object' &&
    (value as { __redacted?: unknown }).__redacted === true
  );
}

// Half away from zero, as roundDecimal in db/src/recordValues.ts. Covers
// records stored before a field's rounding was set.
function roundDecimal(text: string, places: number): string {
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

// "0.1026" -> "10.26", without float error.
function fractionToPercent(text: string): string {
  const negative = text.startsWith('-');
  const [whole, fraction = ''] = text.replace('-', '').split('.');
  const percent = `${whole}${fraction.slice(0, 2).padEnd(2, '0')}`.replace(
    /^0+(?=\d)/,
    ''
  );
  const rest = fraction.slice(2);
  return `${negative ? '-' : ''}${percent}${rest ? `.${rest}` : ''}`;
}

// Without `places`, money shows at least two places and a percent one.
export function formatRecordValue(
  value: unknown,
  type: FieldType,
  timezone?: string,
  places?: number
): string {
  if (value === null || value === undefined || value === '') {
    return '—';
  }
  if (isRedacted(value)) {
    return 'Redacted';
  }
  if (typeof value === 'boolean') {
    return value ? 'Yes' : 'No';
  }
  const text = String(value);
  const decimal = /^-?\d+(\.\d+)?$/.test(text);
  const rounded = (t: string) =>
    places === undefined ? t : roundDecimal(t, places);
  switch (type) {
    case 'money':
      return decimal ? formatDecimal(rounded(text), '$', places ?? 2) : text;
    case 'number':
      return decimal ? formatDecimal(rounded(text), '', 0) : text;
    case 'percent': {
      if (!decimal) {
        return text;
      }
      if (places !== undefined) {
        return `${formatDecimal(rounded(fractionToPercent(text)), '', 0)}%`;
      }
      const percent = Number(text) * 100;
      return `${percent < 0 ? '−' : ''}${Math.abs(percent).toFixed(1)}%`;
    }
    case 'date': {
      const [y, m, d] = text.split('-').map(Number);
      return /^\d{4}-\d{2}-\d{2}$/.test(text)
        ? new Intl.DateTimeFormat('en-GB', {
            day: 'numeric',
            month: 'short',
            year: 'numeric',
            timeZone: 'UTC'
          }).format(new Date(Date.UTC(y, m - 1, d)))
        : text;
    }
    case 'datetime': {
      const instant = new Date(text);
      return Number.isNaN(instant.getTime())
        ? text
        : formatInstant(text, timezone);
    }
    default:
      return text;
  }
}

export function formatInstant(iso: string, timezone?: string): string {
  return new Intl.DateTimeFormat('en-GB', {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    timeZone: timezone
  }).format(new Date(iso));
}

export function isNumericType(type: FieldType): boolean {
  return type === 'number' || type === 'money' || type === 'percent';
}

export function formatBytes(bytes: number): string {
  if (bytes < 1024) {
    return `${bytes} B`;
  }
  if (bytes < 1024 * 1024) {
    return `${(bytes / 1024).toFixed(1)} KB`;
  }
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

export const FILE_KIND_LABELS = {
  csv: 'Records (CSV)',
  manifest: 'Trace manifest',
  traces: 'Traces'
} as const;

// "4,212 of 4,212", "None of 4,212".
export function describeCoverage(supplied: number, of: number): string {
  const count = (n: number) => n.toLocaleString('en');
  if (of === 0) {
    return 'No records';
  }
  return supplied === 0
    ? `None of ${count(of)}`
    : `${count(supplied)} of ${count(of)}`;
}

// Whole days ending today in `timezone` (the browser's until the project's
// is known).
export function lastDays(
  days: number,
  timezone?: string,
  now = new Date()
): { start: string; end: string } {
  const end = new Intl.DateTimeFormat('en-CA', {
    timeZone: timezone
  }).format(now);
  const start = new Date(`${end}T00:00:00Z`);
  start.setUTCDate(start.getUTCDate() - (days - 1));
  return { start: start.toISOString().slice(0, 10), end };
}

export const RETENTION_LABELS: Record<
  RecordSetDefinition['retention'],
  string
> = {
  '30d': '30 days',
  '90d': '90 days',
  '1y': '1 year',
  '2y': '2 years'
};

export function describeGrain(grain: RecordGrain): string {
  return grain.kind === 'trace' ? 'Trace' : `Item in step "${grain.groupSpan}"`;
}

// Its first ID other than the trace ID, else "Record".
export function recordTitle(detail: RecordDetail): string {
  const { record } = detail;
  const id = detail.fields
    .filter((f) => f.type === 'id')
    .map((f) => record.values[f.key])
    .find(
      (v) =>
        (typeof v === 'string' || typeof v === 'number') &&
        String(v) !== '' &&
        String(v) !== record.trace
    );
  const name = id === undefined ? 'Record' : String(id);
  return record.item === null ? name : `${name} · Item ${record.item}`;
}

export type IssuedRecords = Pick<RecordsResult, 'id' | 'title'>[];

// CSVs first in template order (the API sends them by ID), then the rest.
export function orderFiles(files: IssuedFile[], records?: IssuedRecords) {
  const position = (file: IssuedFile) => {
    const at = records?.findIndex((r) => r.id === file.block) ?? -1;
    return at === -1 ? (records?.length ?? 0) : at;
  };
  return [
    ...files
      .filter((f) => f.kind === 'csv')
      .sort((a, b) => position(a) - position(b)),
    ...files.filter((f) => f.kind !== 'csv')
  ];
}

export function fileLabel(file: IssuedFile, records?: IssuedRecords): string {
  const title =
    file.kind === 'csv'
      ? records?.find((r) => r.id === file.block)?.title
      : undefined;
  return title ? `${title} (CSV)` : FILE_KIND_LABELS[file.kind];
}
