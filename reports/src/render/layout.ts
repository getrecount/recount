// Pure layout decisions for the PDF, kept apart from react-pdf so they can be
// tested directly.

import { format } from 'date-fns';
import { TZDate } from '@date-fns/tz';

import type {
  AttentionItem,
  BlockResult,
  ChangeItem,
  KpiTile,
  SeriesValue
} from '../engine/compute';
import type { GroupBy } from '../engine/definition';
import { formatValue, isDuration, isRate } from '../engine/format';
import { isRedacted, type FieldType } from 'db';
import { addDays, monthEnd, type DateRange } from '../engine/periods';

// Everything about the report that isn't a computed figure.
export type ReportMeta = {
  reportId: string;
  // The cover block's title wins when the template has one.
  title: string;
  // The portal's client name, or the project name.
  subject: string;
  timezone: string;
  generatedAt: string;
  // false: some days in the period weren't final yet.
  final: boolean;
  snapshotHash: string;
  // YYYY-MM-DD, or null when kept forever.
  keptUntil: string | null;
  comparedWith: { reportId: string } | null;
  // YYYY-MM-DD the template changed, so comparison figures were recalculated.
  templateChangedOn: string | null;
  // e.g. "Workflows visible in the Acme portal".
  scope: string;
  branding: {
    // A data: URL, so rendering never touches the network.
    logo: string | null;
    accent: string | null;
    // Shown when there's no logo.
    name: string;
  };
  verifyUrl: string;
};

// The full list stays in the snapshot.
export const APPENDIX_LIMIT = 1000;
export const CHANGES_LIMIT = 12;

export function formatTimestamp(iso: string, timezone: string): string {
  return format(new TZDate(iso, timezone), 'd MMM yyyy, HH:mm');
}

// "1 Sep 09:14", for dense tables.
export function formatShortTimestamp(iso: string, timezone: string): string {
  return format(new TZDate(iso, timezone), 'd MMM HH:mm');
}

export function formatShortDate(date: string, withYear = false): string {
  return format(
    new Date(`${date}T00:00:00`),
    withYear ? 'd MMM yyyy' : 'd MMM'
  );
}

export function formatDay(
  iso: string,
  timezone: string,
  withYear = false
): string {
  return format(new TZDate(iso, timezone), withYear ? 'd MMM yyyy' : 'd MMM');
}

export function shortId(id: string): string {
  return id.replace(/-/g, '').slice(0, 8);
}

const CROCKFORD = '0123456789ABCDEFGHJKMNPQRSTVWXYZ';

// e.g. "R-2603-7F3K9Q": the period's start month, then 30 bits of the UUID in
// Crockford base32. Derived, so any copy of a report can work it out.
export function reportCode(reportId: string, periodStart: string): string {
  const bits = parseInt(reportId.replace(/-/g, '').slice(0, 8), 16) >>> 2;
  let code = '';
  for (let shift = 25; shift >= 0; shift -= 5) {
    code += CROCKFORD[(bits >>> shift) & 31];
  }
  return `R-${periodStart.slice(2, 4)}${periodStart.slice(5, 7)}-${code}`;
}

// "9f2c41d8…07b3e41a"
export function shortHash(hash: string): string {
  return hash.length <= 16 ? hash : `${hash.slice(0, 8)}…${hash.slice(-8)}`;
}

export function groupColumnTitle(groupBy: GroupBy): string {
  if (groupBy === 'name') {
    return 'Workflow';
  }
  if (groupBy === 'environment') {
    return 'Environment';
  }
  return { day: 'Day', week: 'Week', month: 'Month' }[groupBy.time];
}

// Partial buckets look low, so the chart marks them.
export function isPartialBucket(
  key: string,
  groupBy: GroupBy,
  period: DateRange
): boolean {
  if (typeof groupBy !== 'object' || groupBy.time === 'day') {
    return false;
  }
  const end = groupBy.time === 'week' ? addDays(key, 6) : monthEnd(key);
  return key < period.start || end > period.end;
}

// Tables with at most one row say nothing their KPIs don't. Other blocks show
// even when empty: "nothing happened" is worth saying.
export function isShown(block: BlockResult): boolean {
  if (block.type === 'table' && block.result.grouped) {
    return block.result.rows.length > 1;
  }
  return true;
}

// "Up 12.0% from 16,446", "Down from 48.1s", "Unchanged from 0.4%".
export function describeComparison(value: SeriesValue): string {
  const { previous } = value;
  if (
    previous === undefined ||
    previous === null ||
    typeof previous === 'string' ||
    typeof value.value !== 'number'
  ) {
    return '';
  }
  const was = formatValue(value.aggregate, previous);
  if (value.value === previous) {
    return `Unchanged from ${was}`;
  }
  const direction = value.value > previous ? 'Up' : 'Down';
  // Rates and durations read better without a percentage of a percentage.
  if (isRate(value.aggregate) || isDuration(value.aggregate)) {
    return `${direction} from ${was}`;
  }
  if (value.change === null) {
    return `${direction} from ${was}`;
  }
  return `${direction} ${formatValue('error_rate', Math.abs(value.change))} from ${was}`;
}

// Without a previous period, says so, unless the tile never asked to compare.
export function describeTile(tile: KpiTile, hasPrevious: boolean): string {
  if (hasPrevious) {
    return describeComparison(tile);
  }
  return tile.compare ? 'No previous period' : '';
}

// "from 0.9%".
export function describePrevious(value: SeriesValue): string {
  if (value.previous === undefined || value.previous === null) {
    return '';
  }
  return `from ${formatValue(value.aggregate, value.previous)}`;
}

export function attentionTag(item: AttentionItem): string {
  switch (item.kind) {
    case 'stopped':
      return 'Stopped running';
    case 'threshold':
      return item.severity === 'critical' ? 'Critical' : 'Above threshold';
    case 'volume_drop':
      return 'Volume drop';
    case 'new_error':
      return 'New error';
  }
}

export function changeTag(item: ChangeItem): string {
  const many = (item.count ?? 1) > 1;
  if (item.kind === 'error_reason') {
    if (item.change === 'new') {
      return many ? 'New errors' : 'New error';
    }
    return many ? 'Errors resolved' : 'Error resolved';
  }
  const noun = item.kind === 'workflow' ? 'workflow' : 'environment';
  const nouns = many ? `${noun}s` : noun;
  return item.change === 'new' ? `New ${nouns}` : `Stopped ${nouns}`;
}

// Only paragraphs and "- " bullet lists; anything else is plain text.
export type TextPart =
  { type: 'paragraph'; text: string } | { type: 'bullets'; items: string[] };

export function parseText(markdown: string): TextPart[] {
  const parts: TextPart[] = [];
  for (const chunk of markdown.split(/\n\s*\n/)) {
    const lines = chunk
      .split('\n')
      .map((l) => l.trim())
      .filter(Boolean);
    if (lines.length === 0) {
      continue;
    }
    if (lines.every((l) => /^[-*] /.test(l))) {
      parts.push({ type: 'bullets', items: lines.map((l) => l.slice(2)) });
    } else {
      parts.push({ type: 'paragraph', text: lines.join(' ') });
    }
  }
  return parts;
}

function groupDigits(whole: string): string {
  return whole.replace(/\B(?=(\d{3})+(?!\d))/g, ',');
}

// Display only; the CSV keeps the exact stored value.
export function formatRecordValue(
  value: unknown,
  type: FieldType,
  timezone: string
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
  const decimal = /^(-?)(\d+)(?:\.(\d+))?$/.exec(text);
  switch (type) {
    case 'money':
      if (!decimal) {
        return text;
      }
      return `${decimal[1] ? '−' : ''}$${groupDigits(decimal[2])}.${(decimal[3] ?? '').padEnd(2, '0')}`;
    case 'number':
      if (!decimal) {
        return text;
      }
      return `${decimal[1] ? '−' : ''}${groupDigits(decimal[2])}${decimal[3] ? `.${decimal[3]}` : ''}`;
    case 'percent': {
      if (!decimal) {
        return text;
      }
      const percent = Number(text) * 100;
      return `${percent < 0 ? '−' : ''}${Math.abs(percent).toFixed(1)}%`;
    }
    case 'date':
      return /^\d{4}-\d{2}-\d{2}$/.test(text)
        ? formatShortDate(text, true)
        : text;
    case 'datetime': {
      const instant = new Date(text);
      return Number.isNaN(instant.getTime())
        ? text
        : formatTimestamp(text, timezone);
    }
    default:
      return text;
  }
}

// "4,212 of 4,212", "none of 4,212".
export function describeCoverage(supplied: number, of: number): string {
  if (of === 0) {
    return 'No records';
  }
  if (supplied === 0) {
    return `None of ${formatValue('count', of)}`;
  }
  return `${formatValue('count', supplied)} of ${formatValue('count', of)}`;
}
