import { addDays, differenceInCalendarDays, format, parseISO } from 'date-fns';

export const TRACE_RANGES = [7, 14, 30] as const;

export type TraceRangeDays = (typeof TRACE_RANGES)[number];

// A leap year. The API rejects anything longer.
export const MAX_PERIOD_DAYS = 366;

// Days in the project's timezone (useProjectDays).
export type TracePeriod =
  { days: TraceRangeDays } | { from: string; to: string };

export const DEFAULT_PERIOD = { days: 7 } as const satisfies TracePeriod;

// Every key is always present, so spreading one into a search clears the
// other kind.
export type PeriodSearch = {
  range: TraceRangeDays | undefined;
  from: string | undefined;
  to: string | undefined;
};

export const rangeSegments = TRACE_RANGES.map((r) => ({
  value: r,
  label: `${r}d`,
  ariaLabel: `Last ${r} days`
}));

// yyyy-MM-dd.
export function todayIn(timezone: string, now = new Date()): string {
  return new Intl.DateTimeFormat('en-CA', { timeZone: timezone }).format(now);
}

export function isTraceRange(value: unknown): value is TraceRangeDays {
  return TRACE_RANGES.includes(value as TraceRangeDays);
}

// A real yyyy-MM-dd date (not 2026-02-30).
export function isPlainDate(value: unknown): value is string {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) {
    return false;
  }
  const date = parseISO(value);
  return !Number.isNaN(date.getTime()) && format(date, 'yyyy-MM-dd') === value;
}

export function daysInclusive(from: string, to: string): number {
  return differenceInCalendarDays(parseISO(to), parseISO(from)) + 1;
}

// Accepts untrusted input. Valid dates win over a range; otherwise an
// offered range, then nothing.
export function parsePeriodSearch(search: {
  range?: unknown;
  from?: unknown;
  to?: unknown;
}): PeriodSearch {
  const { from, to } = search;
  if (
    isPlainDate(from) &&
    isPlainDate(to) &&
    from <= to &&
    daysInclusive(from, to) <= MAX_PERIOD_DAYS
  ) {
    return { range: undefined, from, to };
  }
  const range = Number(search.range);
  return {
    range: isTraceRange(range) ? range : undefined,
    from: undefined,
    to: undefined
  };
}

// Defaults to a week.
export function periodFromSearch(search: {
  range?: unknown;
  from?: unknown;
  to?: unknown;
}): TracePeriod {
  const { range, from, to } = parsePeriodSearch(search);
  return from && to ? { from, to } : { days: range ?? DEFAULT_PERIOD.days };
}

export function periodToSearch(period: TracePeriod): PeriodSearch {
  return 'days' in period
    ? { range: period.days, from: undefined, to: undefined }
    : { range: undefined, from: period.from, to: period.to };
}

export function samePeriod(a: TracePeriod, b: TracePeriod): boolean {
  return 'days' in a
    ? 'days' in b && a.days === b.days
    : !('days' in b) && a.from === b.from && a.to === b.to;
}

// Picked days are clamped to today.
export function periodDates(
  period: TracePeriod,
  today: string
): { from: string; to: string } {
  if ('days' in period) {
    return {
      from: format(addDays(parseISO(today), 1 - period.days), 'yyyy-MM-dd'),
      to: today
    };
  }
  const to = period.to < today ? period.to : today;
  return { from: period.from < to ? period.from : to, to };
}

export function earliestPickable(today: string): string {
  return format(addDays(parseISO(today), 1 - MAX_PERIOD_DAYS), 'yyyy-MM-dd');
}

// ["3", "18 Nov"], ["28 Oct", "3 Nov"]. The year only when not this year.
function spanEnds(from: string, to: string, today: string): string[] {
  const [a, b] = [parseISO(from), parseISO(to)];
  const thisYear = today.slice(0, 4);
  const sameYear = from.slice(0, 4) === to.slice(0, 4);
  const last = format(
    b,
    sameYear && to.startsWith(thisYear) ? 'd MMM' : 'd MMM yyyy'
  );
  if (from === to) {
    return [last];
  }
  if (from.slice(0, 7) === to.slice(0, 7)) {
    return [format(a, 'd'), last];
  }
  return [format(a, sameYear ? 'd MMM' : 'd MMM yyyy'), last];
}

// "3 Nov", "3–18 Nov", "28 Oct – 3 Nov".
export function formatDateSpan(from: string, to: string, today: string) {
  const ends = spanEnds(from, to, today);
  // Spaced only when an end has spaces of its own.
  return ends.join(ends[0].includes(' ') ? ' – ' : '–');
}

// "Thu 26 Nov"; the year only when not this year.
export function formatDay(
  date: string,
  today: string,
  { weekday = true }: { weekday?: boolean } = {}
): string {
  const day = weekday ? 'EEE d MMM' : 'd MMM';
  return format(
    parseISO(date),
    date.slice(0, 4) === today.slice(0, 4) ? day : `${day} yyyy`
  );
}

// A period in a sentence - "in the last 7 days", "between 3 and 18 Nov",
// "on 3 Nov".
export function describePeriod(period: TracePeriod, today: string): string {
  if ('days' in period) {
    return `in the last ${period.days} days`;
  }
  const [first, last] = spanEnds(period.from, period.to, today);
  return last ? `between ${first} and ${last}` : `on ${first}`;
}

export function periodCovers(
  period: TracePeriod,
  date: string | Date,
  timezone: string
): boolean {
  const today = todayIn(timezone);
  const { from, to } = periodDates(period, today);
  const day = todayIn(timezone, new Date(date));
  return day >= from && day <= to;
}

// The shortest offered range that includes `date`, in calendar days in
// `timezone`. Falls back to the longest.
export function rangeCovering(
  date: string | Date,
  timezone: string
): TraceRangeDays {
  const day = (d: Date) => Date.parse(todayIn(timezone, d));
  const daysBack = Math.round(
    (day(new Date()) - day(new Date(date))) / 86_400_000
  );
  return (
    TRACE_RANGES.find((r) => daysBack < r) ??
    TRACE_RANGES[TRACE_RANGES.length - 1]
  );
}

// Inclusive, so charts get a bar for every day.
export function datesBetween(from: string, to: string): string[] {
  const dates: string[] = [];
  const day = new Date(`${from}T00:00:00.000Z`);
  const end = new Date(`${to}T00:00:00.000Z`);
  while (day <= end) {
    dates.push(day.toISOString().slice(0, 10));
    day.setUTCDate(day.getUTCDate() + 1);
  }
  return dates;
}
