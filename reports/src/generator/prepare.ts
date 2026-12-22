// The pure steps of generating a report.

import type { ReportRetention } from 'db';
import { format } from 'date-fns';
import { TZDate } from '@date-fns/tz';

import { labelFor, type ReportLabels } from '../engine/compute';
import type { Filter, TemplateDefinition } from '../engine/definition';
import {
  addDays,
  resolvePeriod,
  todayFor,
  type DateRange,
  type ResolvedPeriod
} from '../engine/periods';

export type Retention = ReportRetention;

export function localDate(instant: Date, timezone: string): string {
  return format(new TZDate(instant, timezone), 'yyyy-MM-dd');
}

export function dayStart(date: string, timezone: string): Date {
  const [y, m, d] = date.split('-').map(Number);
  return new Date(new TZDate(y, m - 1, d, timezone).getTime());
}

// As local dates, and as stored instants (start of the first day, start of
// the day after the last).
export function periodFor(
  definition: TemplateDefinition,
  now: Date,
  timezone: string
): ResolvedPeriod & { start: Date; end: Date } {
  const periods = resolvePeriod(definition.period, localDate(now, timezone));
  return {
    ...periods,
    start: dayStart(periods.current.start, timezone),
    end: dayStart(addDays(periods.current.end, 1), timezone)
  };
}

export function periodsFromRow(
  definition: TemplateDefinition,
  row: { periodStart: Date; periodEnd: Date; timezone: string }
): ResolvedPeriod {
  const current: DateRange = {
    start: localDate(row.periodStart, row.timezone),
    end: localDate(new Date(row.periodEnd.getTime() - 1), row.timezone)
  };
  const periods = resolvePeriod(
    definition.period,
    todayFor(definition.period, current.end)
  );
  if (
    periods.current.start !== current.start ||
    periods.current.end !== current.end
  ) {
    throw new Error(
      `Report period ${current.start}–${current.end} doesn't match its template's period`
    );
  }
  return periods;
}

// Months kept per retention past 90 days.
const RETENTION_MONTHS: Record<
  Exclude<Retention, '90d' | 'forever'>,
  number
> = { '6m': 6, '1y': 12, '2y': 24, '3y': 36, '7y': 84 };

// null = kept forever. Months clamp to the shorter month's last day
// (Aug 31 + 6 months is Feb 28), as record sets' do.
export function expiryFor(
  retention: Retention,
  generatedAt: Date
): Date | null {
  if (retention === 'forever') {
    return null;
  }
  const expires = new Date(generatedAt);
  if (retention === '90d') {
    expires.setUTCDate(expires.getUTCDate() + 90);
    return expires;
  }
  const day = expires.getUTCDate();
  expires.setUTCDate(1);
  expires.setUTCMonth(expires.getUTCMonth() + RETENTION_MONTHS[retention]);
  const lastDay = new Date(
    Date.UTC(expires.getUTCFullYear(), expires.getUTCMonth() + 1, 0)
  ).getUTCDate();
  expires.setUTCDate(Math.min(day, lastDay));
  return expires;
}

// "About this report"'s Scope line as one phrase. Mentions who set any labels
// used, since they aren't the names the data was recorded under.
export function describeScope(
  scope: Filter[],
  portal: { name: string } | null,
  labels: ReportLabels,
  labelledBy: string
): string {
  const workflows = scope.flatMap((f) =>
    f.field !== 'name'
      ? []
      : f.op === 'is'
        ? [`The ${labelFor(labels, 'workflow', f.value)} workflow`]
        : [`Workflows with "${f.value}" in their name`]
  );
  const environments = scope.flatMap((f) =>
    f.field === 'environment' ? [`the ${f.value} environment`] : []
  );
  const what =
    workflows.length > 0
      ? workflows
          .map((w, i) => (i === 0 ? w : w[0].toLowerCase() + w.slice(1)))
          .join(' and ')
      : 'All workflows';
  const where =
    environments.length > 0
      ? ` in ${environments.join(' and ')}`
      : portal
        ? ''
        : ' in all environments';
  const text = `${what}${where}${portal ? `, as shown in the ${portal.name} portal` : ''}`;
  const labelled =
    Object.keys(labels.workflow).length + Object.keys(labels.reason).length;
  return labelled > 0
    ? `${text}. Names shown are labels set by ${labelledBy}.`
    : text;
}

// Shared with the archive, so traces and snapshots hash alike.
export { canonicalJson, sha256 } from 'db';

// Printed without a scheme.
export function verifyAddress(appUrl: string): string {
  return `${appUrl.replace(/^https?:\/\//, '').replace(/\/+$/, '')}/-/verify`;
}

export type DayState = { date: string; rolled: boolean; final: boolean };

// Days not rolled up yet (read live), and whether every rolled-up one is final.
export function checkDays(
  range: DateRange,
  days: DayState[],
  from: string
): { missing: string[]; final: boolean } {
  const byDate = new Map(days.map((d) => [d.date, d]));
  const missing: string[] = [];
  let final = true;
  for (let date = range.start; date <= range.end; date = addDays(date, 1)) {
    if (date < from) {
      continue;
    }
    const day = byDate.get(date);
    if (!day?.rolled) {
      missing.push(date);
    } else if (!day.final) {
      final = false;
    }
  }
  return { missing, final };
}

// Days before the project's first local day count as ready. The previous
// period is compared only if fully rolled up and the project existed for all
// of it; otherwise comparisons would mislead.
export function readiness(
  periods: ResolvedPeriod,
  days: DayState[],
  firstDay: string
): { missing: string[]; hasPrevious: boolean; final: boolean } {
  const current = checkDays(periods.current, days, firstDay);
  const previous = checkDays(periods.previous, days, periods.previous.start);
  const hasPrevious =
    periods.previous.start >= firstDay && previous.missing.length === 0;
  return {
    missing: current.missing,
    hasPrevious,
    final: current.final && (!hasPrevious || previous.final)
  };
}
