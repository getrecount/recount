import type { DailyTraceStat, TraceGroup } from '@/types/traceGroup';
import {
  datesBetween,
  describePeriod,
  formatDay,
  type TracePeriod
} from './traceRange';

// Plain-English status lines a portal leads each page with.

export type StatusTone = 'ok' | 'warn' | 'error' | 'idle';

export type StatusLine = {
  lead: string;
  follow: string | null;
  detail: string | null;
  tone: StatusTone;
};

export type DayCount = {
  date: string;
  total: number;
  ok: number;
  warnCount: number;
  errorCount: number;
};

export function plural(n: number, one: string, many = `${one}s`): string {
  return `${n.toLocaleString()} ${n === 1 ? one : many}`;
}

// Rounded down, so any failure keeps it below 100%.
export function percentThrough(total: number, failed: number): string {
  return total ? `${Math.floor(((total - failed) / total) * 1000) / 10}%` : '–';
}

// A bar's tooltip and screen-reader label.
export function describeDay(day: DayCount, today: string): string {
  const parts = [plural(day.total, 'run')];
  if (day.errorCount) {
    parts.push(`${day.errorCount.toLocaleString()} failed`);
  }
  if (day.warnCount) {
    parts.push(plural(day.warnCount, 'warning'));
  }
  return `${formatDay(day.date, today)}: ${parts.join(', ')}`;
}

// Label spacing for `count` day bars, counted back from the last, so dates
// don't crowd.
export function dayLabelEvery(count: number): number {
  if (count <= 7) {
    return 1;
  }
  if (count <= 14) {
    return 2;
  }
  if (count <= 31) {
    return 5;
  }
  return 7 * Math.ceil(count / 7 / 8);
}

// Quiet days still get a zero bar.
export function fillDays<
  T extends Pick<DailyTraceStat, 'date' | 'total' | 'errorCount' | 'warnCount'>
>(rows: T[], from: string, to: string): DayCount[] {
  const byDate = new Map(rows.map((r) => [r.date, r]));
  return datesBetween(from, to).map((date) => {
    const row = byDate.get(date);
    const total = row?.total ?? 0;
    const errorCount = row?.errorCount ?? 0;
    const warnCount = row?.warnCount ?? 0;
    return {
      date,
      total,
      errorCount,
      warnCount,
      ok: Math.max(0, total - errorCount - warnCount)
    };
  });
}

// `today` is in the project's timezone.
export function describeTraces(
  groups: TraceGroup[],
  period: TracePeriod,
  today: string
): StatusLine {
  const when = describePeriod(period, today);
  let total = 0,
    issues = 0;
  for (const g of groups) {
    total += g.total;
    issues += g.errorCount + g.warnCount;
  }

  if (total === 0) {
    return {
      lead: `No runs ${when}.`,
      follow: null,
      detail: 'Runs show up here as soon as they happen.',
      tone: 'idle'
    };
  }

  const lead = `${plural(total, 'run')} ${when}.`;
  // Tone reflects each trace's latest run; cleared issues get only a quiet
  // mention.
  const failing = groups.filter((g) => g.lastStatus === 'error');
  if (failing.length > 0) {
    return {
      lead,
      follow:
        failing.length === 1
          ? `${failing[0].name} is failing.`
          : `${failing.length} traces are failing.`,
      detail: null,
      tone: 'error'
    };
  }
  const warning = groups.filter((g) => g.lastStatus === 'warn');
  if (warning.length > 0) {
    return {
      lead,
      follow:
        warning.length === 1
          ? `${warning[0].name}'s latest run had warnings.`
          : `${warning.length} traces' latest runs had warnings.`,
      detail: null,
      tone: 'warn'
    };
  }

  if (issues > 0) {
    return {
      lead,
      follow: 'None failing now.',
      detail: `${plural(issues, 'earlier run')} had issues.`,
      tone: 'ok'
    };
  }
  const busiest = [...groups].sort((a, b) => b.total - a.total)[0];
  return {
    lead,
    follow: 'None failed.',
    detail:
      groups.length > 1
        ? `${busiest.name} ran most often, with ${plural(busiest.total, 'run')}.`
        : null,
    tone: 'ok'
  };
}

export function describeDays(
  days: DayCount[],
  period: TracePeriod,
  today: string
): StatusLine {
  const total = days.reduce((n, d) => n + d.total, 0);
  if (total === 0) {
    return {
      lead: `No runs ${describePeriod(period, today)}.`,
      follow: null,
      detail: 'Activity shows up here as soon as anything runs.',
      tone: 'idle'
    };
  }
  const errors = days.reduce((n, d) => n + d.errorCount, 0);
  const warns = days.reduce((n, d) => n + d.warnCount, 0);
  const busiest = days.reduce((a, b) => (b.total > a.total ? b : a));
  const active = days.filter((d) => d.total > 0).length;

  const outcome =
    errors && warns
      ? `${plural(errors, 'run')} failed and ${warns.toLocaleString()} had warnings.`
      : errors
        ? `${plural(errors, 'run')} failed.`
        : warns
          ? `${plural(warns, 'run')} had warnings.`
          : 'No failures or warnings.';

  const spread =
    days.length === 1
      ? ''
      : 'days' in period
        ? `Runs on ${active} of the last ${days.length} days. `
        : `Runs on ${active} of ${days.length} days. `;

  return {
    lead: `Busiest on ${formatDay(busiest.date, today)}, with ${plural(busiest.total, 'run')}.`,
    follow: null,
    detail: `${spread}${outcome}`,
    tone: errors ? 'error' : warns ? 'warn' : 'ok'
  };
}

// Compared with the preceding `dayCount` days.
export function trendLabel(
  current: number,
  previous: number,
  dayCount: number
): string {
  if (previous === 0) {
    return current > 0 ? 'New this period' : '';
  }
  const change = current - previous;
  if (change === 0) {
    return `Same as previous ${dayCount}d`;
  }
  return `${change > 0 ? '+' : '−'}${Math.abs(change).toLocaleString()} on previous ${dayCount}d`;
}
