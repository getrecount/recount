// The usage month a moment falls in, which quota and usage counters key on:
// the period the team's entitlements give, or past its end, months carried on
// from its start.

export type UsagePeriod = { start: Date; end: Date };

// Clamped to shorter months: Jan 31 + 1 month is Feb 28 (or 29), and
// + 2 months is Mar 31 again.
export function addMonths(anchor: Date, months: number): Date {
  const year = anchor.getUTCFullYear();
  const month = anchor.getUTCMonth() + months;
  const lastDay = new Date(Date.UTC(year, month + 1, 0)).getUTCDate();
  return new Date(
    Date.UTC(
      year,
      month,
      Math.min(anchor.getUTCDate(), lastDay),
      anchor.getUTCHours(),
      anchor.getUTCMinutes(),
      anchor.getUTCSeconds(),
      anchor.getUTCMilliseconds()
    )
  );
}

function monthFrom(anchor: Date, now: Date): UsagePeriod {
  let k =
    (now.getUTCFullYear() - anchor.getUTCFullYear()) * 12 +
    (now.getUTCMonth() - anchor.getUTCMonth());
  if (addMonths(anchor, k) > now) {
    k -= 1;
  }
  k = Math.max(0, k);
  return { start: addMonths(anchor, k), end: addMonths(anchor, k + 1) };
}

export function usagePeriod(
  period: { currentPeriodStart: Date; currentPeriodEnd: Date },
  now: Date = new Date()
): UsagePeriod {
  const { currentPeriodStart: start, currentPeriodEnd: end } = period;
  if (now >= start && now < end) {
    return { start, end };
  }
  return monthFrom(start, now);
}

// Calendar month when the team has no usage period.
export function teamUsagePeriod(
  entitlements: { usagePeriod: { start: Date; end: Date } | null },
  now: Date = new Date()
): UsagePeriod {
  if (entitlements.usagePeriod) {
    const { start, end } = entitlements.usagePeriod;
    return usagePeriod(
      { currentPeriodStart: start, currentPeriodEnd: end },
      now
    );
  }
  const start = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1));
  return { start, end: addMonths(start, 1) };
}
