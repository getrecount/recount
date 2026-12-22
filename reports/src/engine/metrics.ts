// Pure aggregates over a period's already-loaded rollup rows.

import type { Aggregate, Filter, GroupBy } from './definition';
import { monthStart, weekStart } from './periods';

// One workflow in one environment on one day.
export type RollupRow = {
  date: string;
  environment: string | null;
  name: string;
  totalTraces: number;
  errorTraces: number;
  warnTraces: number;
  durationSumMs: number;
  durations: number[];
  errorReasons: Record<string, number>;
};

// One trace that raised an error or warn alert.
export type ExceptionRow = {
  trace: string;
  date: string;
  // ISO timestamp.
  dateCreated: string;
  name: string;
  environment: string | null;
  status: 'error' | 'warn';
  reasons: { status: 'error' | 'warn'; reason: string }[];
};

export type PeriodData = {
  rollups: RollupRow[];
  exceptions: ExceptionRow[];
};

export const EMPTY_PERIOD: PeriodData = { rollups: [], exceptions: [] };

type Filterable = { name: string; environment: string | null };

function matches(row: Filterable, filter: Filter): boolean {
  switch (filter.field) {
    case 'name':
      return filter.op === 'is'
        ? row.name === filter.value
        : row.name.toLowerCase().includes(filter.value.toLowerCase());
    case 'environment':
      return row.environment === filter.value;
  }
}

export function filterPeriod(data: PeriodData, filters: Filter[]): PeriodData {
  if (filters.length === 0) {
    return data;
  }
  const keep = (row: Filterable) => filters.every((f) => matches(row, f));
  return {
    rollups: data.rollups.filter(keep),
    exceptions: data.exceptions.filter(keep)
  };
}

// Postgres rounds float -> int half to even; match it so durations agree with
// the dashboard's percentile_cont(...)::int.
function roundHalfEven(n: number): number {
  const floor = Math.floor(n);
  const diff = n - floor;
  if (diff > 0.5) {
    return floor + 1;
  }
  if (diff < 0.5) {
    return floor;
  }
  return floor % 2 === 0 ? floor : floor + 1;
}

// percentile_cont: linear interpolation between the two nearest values.
export function percentile(sorted: number[], p: number): number | null {
  if (sorted.length === 0) {
    return null;
  }
  const position = p * (sorted.length - 1);
  const lower = Math.floor(position);
  const upper = Math.ceil(position);
  const value =
    sorted[lower] + (sorted[upper] - sorted[lower]) * (position - lower);
  return roundHalfEven(value);
}

function sum(
  rows: RollupRow[],
  field: 'totalTraces' | 'errorTraces' | 'warnTraces'
) {
  return rows.reduce((total, row) => total + row[field], 0);
}

function sortedDurations(rows: RollupRow[]): number[] {
  return rows.flatMap((row) => row.durations).sort((a, b) => a - b);
}

export function errorReasons(exceptions: ExceptionRow[]): Set<string> {
  const reasons = new Set<string>();
  for (const row of exceptions) {
    for (const r of row.reasons) {
      if (r.status === 'error') {
        reasons.add(r.reason);
      }
    }
  }
  return reasons;
}

function rate(numerator: number, denominator: number): number | null {
  return denominator === 0 ? null : numerator / denominator;
}

// Rows are already filtered. Only new_error_reasons reads `previous`.
export function aggregate(
  agg: Aggregate,
  data: PeriodData,
  previous: PeriodData = EMPTY_PERIOD
): number | string | null {
  const rows = data.rollups;
  const count = sum(rows, 'totalTraces');
  const errors = sum(rows, 'errorTraces');
  const warns = sum(rows, 'warnTraces');

  switch (agg) {
    case 'count':
      return count;
    case 'error_count':
      return errors;
    case 'warn_count':
      return warns;
    case 'successful_count':
      return count - errors;
    case 'error_rate':
      return rate(errors, count);
    case 'warn_rate':
      return rate(warns, count);
    case 'success_rate':
      return rate(count - errors, count);
    case 'p50_duration':
      return percentile(sortedDurations(rows), 0.5);
    case 'p95_duration':
      return percentile(sortedDurations(rows), 0.95);
    case 'avg_duration': {
      const n = rows.reduce((total, row) => total + row.durations.length, 0);
      const total = rows.reduce((t, row) => t + row.durationSumMs, 0);
      return n === 0 ? null : Math.round(total / n);
    }
    case 'active_days':
      return new Set(rows.filter((r) => r.totalTraces > 0).map((r) => r.date))
        .size;
    case 'last_seen': {
      const days = rows.filter((r) => r.totalTraces > 0).map((r) => r.date);
      return days.length === 0 ? null : days.sort().at(-1)!;
    }
    case 'active_workflows':
      return new Set(rows.filter((r) => r.totalTraces > 0).map((r) => r.name))
        .size;
    case 'distinct_error_reasons':
      return errorReasons(data.exceptions).size;
    case 'new_error_reasons': {
      const before = errorReasons(previous.exceptions);
      return [...errorReasons(data.exceptions)].filter((r) => !before.has(r))
        .length;
    }
  }
}

// No environment groups under "", shown as "(no environment)".
export function groupKey(
  row: { date: string; name: string; environment: string | null },
  groupBy: GroupBy
): string {
  if (groupBy === 'name') {
    return row.name;
  }
  if (groupBy === 'environment') {
    return row.environment ?? '';
  }
  switch (groupBy.time) {
    case 'day':
      return row.date;
    case 'week':
      return weekStart(row.date);
    case 'month':
      return monthStart(row.date);
  }
}

export function groupPeriod(
  data: PeriodData,
  groupBy: GroupBy
): Map<string, PeriodData> {
  const groups = new Map<string, PeriodData>();
  const bucket = (key: string) => {
    let group = groups.get(key);
    if (!group) {
      group = { rollups: [], exceptions: [] };
      groups.set(key, group);
    }
    return group;
  };
  for (const row of data.rollups) {
    bucket(groupKey(row, groupBy)).rollups.push(row);
  }
  for (const row of data.exceptions) {
    bucket(groupKey(row, groupBy)).exceptions.push(row);
  }
  return groups;
}
