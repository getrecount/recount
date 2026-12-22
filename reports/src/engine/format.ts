import type { Aggregate } from './definition';
import { formatRange } from './periods';

const RATE_AGGREGATES = new Set<Aggregate>([
  'error_rate',
  'warn_rate',
  'success_rate'
]);

const DURATION_AGGREGATES = new Set<Aggregate>([
  'p50_duration',
  'p95_duration',
  'avg_duration'
]);

export function isRate(aggregate: Aggregate): boolean {
  return RATE_AGGREGATES.has(aggregate);
}

export function isDuration(aggregate: Aggregate): boolean {
  return DURATION_AGGREGATES.has(aggregate);
}

// 18420 -> "18,420"
export function formatCount(n: number): string {
  return Math.round(n).toLocaleString('en-US');
}

// 0.0213 -> "2.1%". Tiny non-zero rates keep a second decimal so they don't
// read as "0.0%".
export function formatRate(rate: number): string {
  const pct = rate * 100;
  if (pct > 0 && pct < 0.1) {
    return `${pct.toFixed(2)}%`;
  }
  return `${pct.toFixed(1)}%`;
}

// 42600 -> "42.6s", 850 -> "850ms", 125000 -> "2m 5s"
export function formatDuration(ms: number): string {
  if (ms < 999.5) {
    return `${Math.round(ms)}ms`;
  }
  // Below 59.95s, so it never rounds up to "60.0s".
  if (ms < 59_950) {
    return `${(ms / 1000).toFixed(1)}s`;
  }
  // Round to whole seconds first, so 119.6s is "2m", not "1m 60s".
  const total = Math.round(ms / 1000);
  const minutes = Math.floor(total / 60);
  const seconds = total % 60;
  return seconds ? `${minutes}m ${seconds}s` : `${minutes}m`;
}

export function formatValue(
  aggregate: Aggregate,
  value: number | string | null
): string {
  if (value === null) {
    return '–';
  }
  // last_seen, a local YYYY-MM-DD date.
  if (typeof value === 'string') {
    return formatRange({ start: value, end: value });
  }
  if (isRate(aggregate)) {
    return formatRate(value);
  }
  if (isDuration(aggregate)) {
    return formatDuration(value);
  }
  return formatCount(value);
}

// null when there's nothing to compare against. 16446 -> 18420 = 0.12.
export function relativeChange(
  current: number | null,
  previous: number | null
): number | null {
  if (current === null || previous === null || previous === 0) {
    return null;
  }
  return (current - previous) / previous;
}

// "up 12.0%", "down 3.4%", "unchanged".
export function describeChange(change: number): string {
  if (Math.abs(change) < 0.0005) {
    return 'unchanged';
  }
  return `${change > 0 ? 'up' : 'down'} ${formatRate(Math.abs(change))}`;
}

export function plural(n: number, one: string, many = `${one}s`): string {
  return `${formatCount(n)} ${n === 1 ? one : many}`;
}

// "a, b, c and 4 more". Never "and 1 more": the name takes no more room.
export function listNames(names: string[], shown = 3): string {
  const visible = names.length <= shown + 1 ? names : names.slice(0, shown);
  const rest = names.length - visible.length;
  if (rest > 0) {
    return `${visible.join(', ')} and ${rest} more`;
  }
  if (visible.length <= 1) {
    return visible.join('');
  }
  return `${visible.slice(0, -1).join(', ')} and ${visible.at(-1)}`;
}
