// Ported from reports/src/engine/format.ts and render/layout.ts so the
// dashboard and PDF agree.

import type {
  Aggregate,
  DateRange,
  ExportSnapshot,
  Period,
  Report,
  Retention,
  TemplateAudience
} from '@/types/report';

export const AGGREGATE_LABELS: Record<Aggregate, string> = {
  count: 'Runs',
  error_count: 'Runs that failed',
  warn_count: 'Runs with warnings',
  successful_count: 'Successful runs',
  error_rate: 'Failure rate',
  warn_rate: 'Warning rate',
  success_rate: 'Success rate',
  p50_duration: 'Typical run',
  p95_duration: 'Slowest 5% took over',
  avg_duration: 'Average run',
  active_days: 'Days with runs',
  last_seen: 'Last run',
  active_workflows: 'Active workflows',
  distinct_error_reasons: 'Kinds of error',
  new_error_reasons: 'New errors this period'
};

const MONTHS = [
  'January',
  'February',
  'March',
  'April',
  'May',
  'June',
  'July',
  'August',
  'September',
  'October',
  'November',
  'December'
];

function isRate(aggregate: Aggregate): boolean {
  return (
    aggregate === 'error_rate' ||
    aggregate === 'warn_rate' ||
    aggregate === 'success_rate'
  );
}

function isDuration(aggregate: Aggregate): boolean {
  return (
    aggregate === 'p50_duration' ||
    aggregate === 'p95_duration' ||
    aggregate === 'avg_duration'
  );
}

export function formatCount(n: number): string {
  return Math.round(n).toLocaleString('en-US');
}

export function formatRate(rate: number): string {
  const pct = rate * 100;
  if (pct > 0 && pct < 0.1) {
    return `${pct.toFixed(2)}%`;
  }
  return `${pct.toFixed(1)}%`;
}

function daysInMonth(year: number, month: number): number {
  return new Date(Date.UTC(year, month, 0)).getUTCDate();
}

// "1 Oct 2026", in the viewer's timezone.
export function formatDay(iso: string): string {
  return new Intl.DateTimeFormat('en-GB', {
    day: 'numeric',
    month: 'short',
    year: 'numeric'
  }).format(new Date(iso));
}

// "September 2026", "1–7 September 2026", "28 September – 4 October 2026".
export function formatRange(range: DateRange): string {
  const [sy, sm, sd] = range.start.split('-').map(Number);
  const [ey, em, ed] = range.end.split('-').map(Number);
  if (sd === 1 && sy === ey && sm === em && ed === daysInMonth(sy, sm)) {
    return `${MONTHS[sm - 1]} ${sy}`;
  }
  if (range.start === range.end) {
    return `${sd} ${MONTHS[sm - 1]} ${sy}`;
  }
  if (sy === ey && sm === em) {
    return `${sd}–${ed} ${MONTHS[sm - 1]} ${sy}`;
  }
  if (sy === ey) {
    return `${sd} ${MONTHS[sm - 1]} – ${ed} ${MONTHS[em - 1]} ${sy}`;
  }
  return `${sd} ${MONTHS[sm - 1]} ${sy} – ${ed} ${MONTHS[em - 1]} ${ey}`;
}

const CROCKFORD = '0123456789ABCDEFGHJKMNPQRSTVWXYZ';

// "R-2609-7F3K9Q", derived as on the PDF.
export function reportCode(reportId: string, periodStart: string): string {
  const bits = parseInt(reportId.replace(/-/g, '').slice(0, 8), 16) >>> 2;
  let code = '';
  for (let shift = 25; shift >= 0; shift -= 5) {
    code += CROCKFORD[(bits >>> shift) & 31];
  }
  return `R-${periodStart.slice(2, 4)}${periodStart.slice(5, 7)}-${code}`;
}

export function shortHash(hash: string): string {
  return hash.length <= 16 ? hash : `${hash.slice(0, 8)}…${hash.slice(-8)}`;
}

// Stored as the start of the first day and the start of the day after the last.
export function reportRange(report: {
  periodStart: string;
  periodEnd: string;
  timezone: string;
}): DateRange {
  const local = (iso: string) =>
    new Intl.DateTimeFormat('en-CA', {
      timeZone: report.timezone,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit'
    }).format(new Date(iso));
  return {
    start: local(report.periodStart),
    end: local(new Date(new Date(report.periodEnd).getTime() - 1).toISOString())
  };
}

// Mirrors reports/src/generator/schedule.ts.
export function isSchedulable(period: Period): boolean {
  return period.kind === 'previous_week' || period.kind === 'previous_month';
}

export function describeSchedule(period: Period): string | null {
  switch (period.kind) {
    case 'previous_week':
      return "Every Monday, for the week before, about an hour after it ends in the project's timezone.";
    case 'previous_month':
      return "On the 1st of every month, for the month before, about an hour after it ends in the project's timezone.";
    default:
      return null;
  }
}

export function describePeriod(period: Period): string {
  switch (period.kind) {
    case 'previous_week':
      return 'Previous week';
    case 'previous_month':
      return 'Previous month';
    case 'this_week':
      return 'This week so far';
    case 'this_month':
      return 'This month so far';
    case 'last_n_days':
      return `Last ${period.days} days`;
    case 'custom':
      return formatRange(period);
  }
}

export const RETENTION_LABELS: Record<Retention, string> = {
  '90d': '90 days',
  '6m': '6 months',
  '1y': '1 year',
  '2y': '2 years',
  '3y': '3 years',
  '7y': '7 years',
  forever: 'Forever'
};

// Stored as fractions and milliseconds, edited as percent and seconds.
export function thresholdUnit(aggregate: Aggregate): string {
  if (isRate(aggregate)) {
    return '%';
  }
  if (isDuration(aggregate)) {
    return 's';
  }
  return '';
}

export function toThresholdInput(aggregate: Aggregate, value?: number): string {
  if (value === undefined) {
    return '';
  }
  if (isRate(aggregate)) {
    return String(Number((value * 100).toFixed(4)));
  }
  if (isDuration(aggregate)) {
    return String(Number((value / 1000).toFixed(3)));
  }
  return String(value);
}

export function fromThresholdInput(
  aggregate: Aggregate,
  input: string
): number | undefined {
  const trimmed = input.trim();
  if (trimmed === '') {
    return undefined;
  }
  const n = Number(trimmed);
  if (!Number.isFinite(n)) {
    return undefined;
  }
  if (isRate(aggregate)) {
    return n / 100;
  }
  if (isDuration(aggregate)) {
    return n * 1000;
  }
  return n;
}

export function pendingRefetch(
  reports: Pick<Report, 'status'>[] | undefined
): number | false {
  return reports?.some((r) => r.status === 'pending') ? 4000 : false;
}

// Null when team-only.
export function describeAudience(audience: TemplateAudience): string | null {
  if (audience.allPortals) {
    return 'Every portal';
  }
  const names = audience.portals.map((p) => p.name);
  if (names.length <= 2) {
    return names.join(' and ') || null;
  }
  return `${names[0]}, ${names[1]} and ${names.length - 2} more`;
}

export function isExportSnapshot(
  snapshot: unknown
): snapshot is ExportSnapshot {
  return (
    !!snapshot &&
    typeof snapshot === 'object' &&
    (snapshot as { kind?: unknown }).kind === 'export'
  );
}

export function requesterOf(report: {
  triggeredByName: string | null;
  triggeredByApiKeyName: string | null;
}): string | null {
  return (
    report.triggeredByName ??
    (report.triggeredByApiKeyName
      ? `API key "${report.triggeredByApiKeyName}"`
      : null)
  );
}
