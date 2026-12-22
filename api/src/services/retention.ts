export type RetentionPeriod = '1d' | '7d' | '30d' | '90d' | '1y';

export const RETENTION_DAYS: Record<RetentionPeriod, number> = {
  '1d': 1,
  '7d': 7,
  '30d': 30,
  '90d': 90,
  '1y': 365
};

const RETENTION_PERIODS: [RetentionPeriod, number][] = (
  Object.entries(RETENTION_DAYS) as [RetentionPeriod, number][]
).sort(([, a], [, b]) => a - b);

// The longest period up to `requested` within `maxDays`; null keeps what's asked.
export function capRetentionPeriod(
  requested: RetentionPeriod,
  maxDays: number | null
): RetentionPeriod {
  if (maxDays === null) {
    return requested;
  }
  const requestedDays = RETENTION_DAYS[requested] ?? 1;
  if (requestedDays <= maxDays) {
    return requested;
  }
  const capped = [...RETENTION_PERIODS]
    .reverse()
    .find(([, days]) => days <= maxDays);
  return capped?.[0] ?? '1d';
}

export function computeExpiry(
  period: RetentionPeriod,
  from: Date = new Date()
): Date {
  const expires = new Date(from);
  expires.setDate(expires.getDate() + RETENTION_DAYS[period]);
  return expires;
}
