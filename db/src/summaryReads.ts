// Dashboard summaries read from rollups. Final days come from
// project_trace_summaries; others (normally just today) are read live with the
// roll-up's own query, so both count a run the same way.

import { and, eq, isNull, sql, type SQL } from 'drizzle-orm';

import { isFinal, liveDayQueries, portalRebuildPending } from './rollups';
import { projectSummaryDays, projectTraceSummaries, projects } from './schema';
import type { Db } from './index';

export type SummaryScope = {
  project: string;
  portal: string | null;
  environment?: string;
  // `environment: null` groups runs sent without one.
  group?: { name: string; environment: string | null };
};

// Local days, inclusive (yyyy-mm-dd).
export type SummaryWindow = { from: string; to: string; timezone: string };

type LiveDay = { date: string; dayStart: Date; dayEnd: Date };
type DayPlan = { rolled: string[]; live: LiveDay[] };

// Normally today, plus yesterday in its first hour. More means summarise is
// behind, and one query over the raw traces does better.
const MAX_LIVE_DAYS = 7;

// Null when rollups can't answer: a day was rolled up under another timezone,
// or more than MAX_LIVE_DAYS would be read live. Days before the project
// existed or still to come are skipped.
async function planDays(
  db: Db,
  scope: SummaryScope,
  { from, to, timezone }: SummaryWindow
): Promise<DayPlan | null> {
  const d = projectSummaryDays;
  const final = scope.portal
    ? sql`${isFinal} AND NOT ${portalRebuildPending(scope.portal)}`
    : isFinal;
  const { rows } = await db.execute<{
    date: string;
    dayStart: string | Date;
    dayEnd: string | Date;
    rolledTimezone: string | null;
    final: boolean | null;
  }>(sql`
    SELECT
      to_char(days.day, 'YYYY-MM-DD') AS "date",
      days.day::timestamp AT TIME ZONE ${timezone} AS "dayStart",
      (days.day + 1)::timestamp AT TIME ZONE ${timezone} AS "dayEnd",
      ${d.timezone} AS "rolledTimezone",
      ${final} AS "final"
    FROM (
      SELECT g::date AS day
      FROM generate_series(${from}::date, ${to}::date, interval '1 day') g
    ) days
    LEFT JOIN ${d} ON ${d.project} = ${scope.project} AND ${d.date} = days.day
    WHERE (days.day + 1)::timestamp AT TIME ZONE ${timezone} > (
      SELECT ${projects.dateCreated} AT TIME ZONE 'UTC'
      FROM ${projects}
      WHERE ${projects.id} = ${scope.project}
    )
      AND days.day::timestamp AT TIME ZONE ${timezone} <= now()
    ORDER BY days.day
  `);

  const plan: DayPlan = { rolled: [], live: [] };
  for (const row of rows) {
    if (row.rolledTimezone !== null && row.rolledTimezone !== timezone) {
      return null;
    }
    if (row.final) {
      plan.rolled.push(row.date);
    } else {
      plan.live.push({
        date: row.date,
        dayStart: new Date(row.dayStart),
        dayEnd: new Date(row.dayEnd)
      });
    }
  }
  return plan.live.length > MAX_LIVE_DAYS ? null : plan;
}

// Null when there are no days to read.
function summaryRows(
  scope: SummaryScope,
  timezone: string,
  plan: DayPlan
): SQL | null {
  const t = projectTraceSummaries;
  const parts: SQL[] = [];
  if (plan.rolled.length > 0) {
    // Rows rolled up before lastSeen existed count as seen at day end.
    parts.push(sql`
      SELECT
        to_char(${t.date}, 'YYYY-MM-DD') AS date,
        ${t.environment} AS environment,
        ${t.name} AS name,
        ${t.totalTraces} AS total,
        ${t.errorTraces} AS errors,
        ${t.warnTraces} AS warns,
        ${t.durations} AS durations,
        ${t.errorReasons} AS error_reasons,
        ${t.warnReasons} AS warn_reasons,
        ${t.spanCount} AS span_count,
        coalesce(
          ${t.lastSeen},
          (${t.date} + 1)::timestamp AT TIME ZONE ${timezone} - interval '1 millisecond'
        ) AS last_seen,
        ${t.lastStatus} AS last_status
      FROM ${t}
      WHERE ${and(
        eq(t.project, scope.project),
        scope.portal ? eq(t.portal, scope.portal) : isNull(t.portal)
      )}
        AND ${t.date} = ANY(${sql.param(plan.rolled)}::date[])
    `);
  }
  for (const day of plan.live) {
    const { summaries } = liveDayQueries(
      { project: scope.project, ...day },
      scope.portal
    );
    parts.push(sql`
      SELECT
        ${day.date}::text AS date,
        live.environment AS environment,
        live.name AS name,
        live."totalTraces" AS total,
        live."errorTraces" AS errors,
        live."warnTraces" AS warns,
        live.durations AS durations,
        live."errorReasons" AS error_reasons,
        live."warnReasons" AS warn_reasons,
        live."spanCount" AS span_count,
        live."lastSeen" AS last_seen,
        live."lastStatus" AS last_status
      FROM (${summaries}) live
    `);
  }
  if (parts.length === 0) {
    return null;
  }

  const conditions: SQL[] = [];
  if (scope.environment !== undefined) {
    conditions.push(sql`environment = ${scope.environment}`);
  }
  if (scope.group) {
    conditions.push(
      sql`name = ${scope.group.name}`,
      scope.group.environment === null
        ? sql`environment IS NULL`
        : sql`environment = ${scope.group.environment}`
    );
  }
  return sql`
    SELECT * FROM (${sql.join(parts, sql` UNION ALL `)}) all_rows
    ${conditions.length > 0 ? sql`WHERE ${sql.join(conditions, sql` AND `)}` : sql``}
  `;
}

export type SummaryDay = {
  date: string;
  total: number;
  errorCount: number;
  warnCount: number;
  // Rows rolled up before span counts existed add nothing.
  totalSpans: number;
  p50DurationMs: number | null;
  p95DurationMs: number | null;
};

// Oldest first, days without runs left out. Null when the rollups can't answer
// (see planDays).
export async function readSummaryDays(
  db: Db,
  scope: SummaryScope,
  window: SummaryWindow
): Promise<SummaryDay[] | null> {
  const plan = await planDays(db, scope, window);
  if (!plan) {
    return null;
  }
  const summary = summaryRows(scope, window.timezone, plan);
  if (!summary) {
    return [];
  }
  const { rows }: { rows: SummaryDay[] } = await db.execute<SummaryDay>(sql`
    WITH summary_rows AS (${summary}),
    percentiles AS (
      SELECT
        date,
        percentile_cont(0.5) WITHIN GROUP (ORDER BY d)::int AS p50,
        percentile_cont(0.95) WITHIN GROUP (ORDER BY d)::int AS p95
      FROM summary_rows, unnest(durations) d
      GROUP BY date
    )
    SELECT
      r.date,
      sum(r.total)::int AS total,
      sum(r.errors)::int AS "errorCount",
      sum(r.warns)::int AS "warnCount",
      coalesce(sum(r.span_count), 0)::int AS "totalSpans",
      p.p50 AS "p50DurationMs",
      p.p95 AS "p95DurationMs"
    FROM summary_rows r
    LEFT JOIN percentiles p ON p.date = r.date
    GROUP BY r.date, p.p50, p.p95
    ORDER BY r.date
  `);
  return rows;
}

export type SummaryGroupCounts = {
  name: string;
  environment: string | null;
  total: number;
  errorCount: number;
  warnCount: number;
};

export type SummaryGroup = SummaryGroupCounts & {
  // The most common error reason, or warn reason if it never errored.
  topReason: string | null;
  p50DurationMs: number | null;
  p95DurationMs: number | null;
  lastSeen: Date;
  // Null when that run's day predates stored statuses.
  lastStatus: 'ok' | 'warn' | 'error' | null;
};

const groupOrder = sql`ORDER BY max(r.last_seen) DESC, r.name, r.environment NULLS FIRST`;

// Null when the rollups can't answer (see planDays).
export async function readSummaryGroups(
  db: Db,
  scope: SummaryScope,
  window: SummaryWindow,
  limit: number
): Promise<SummaryGroup[] | null> {
  const plan = await planDays(db, scope, window);
  if (!plan) {
    return null;
  }
  const summary = summaryRows(scope, window.timezone, plan);
  if (!summary) {
    return [];
  }
  type Row = Omit<SummaryGroup, 'lastSeen'> & { lastSeen: string | Date };
  const { rows }: { rows: Row[] } = await db.execute<Row>(sql`
    WITH summary_rows AS (${summary}),
    percentiles AS (
      SELECT
        name,
        environment,
        percentile_cont(0.5) WITHIN GROUP (ORDER BY d)::int AS p50,
        percentile_cont(0.95) WITHIN GROUP (ORDER BY d)::int AS p95
      FROM summary_rows, unnest(durations) d
      GROUP BY name, environment
    ),
    reasons AS (
      SELECT r.name, r.environment, e.status, e.reason, sum(e.n) AS n
      FROM summary_rows r
      CROSS JOIN LATERAL (
        SELECT 'error' AS status, key AS reason, value::int AS n
        FROM jsonb_each_text(r.error_reasons)
        UNION ALL
        SELECT 'warn', key, value::int
        FROM jsonb_each_text(coalesce(r.warn_reasons, '{}'::jsonb))
      ) e
      WHERE e.reason <> '_other'
      GROUP BY r.name, r.environment, e.status, e.reason
    ),
    top_reasons AS (
      SELECT DISTINCT ON (name, environment) name, environment, reason
      FROM reasons
      ORDER BY name, environment, status = 'error' DESC, n DESC, reason
    )
    SELECT
      r.name,
      r.environment,
      sum(r.total)::int AS total,
      sum(r.errors)::int AS "errorCount",
      sum(r.warns)::int AS "warnCount",
      tr.reason AS "topReason",
      p.p50 AS "p50DurationMs",
      p.p95 AS "p95DurationMs",
      max(r.last_seen) AS "lastSeen",
      (array_agg(r.last_status ORDER BY r.last_seen DESC))[1] AS "lastStatus"
    FROM summary_rows r
    LEFT JOIN percentiles p
      ON p.name = r.name AND p.environment IS NOT DISTINCT FROM r.environment
    LEFT JOIN top_reasons tr
      ON tr.name = r.name AND tr.environment IS NOT DISTINCT FROM r.environment
    GROUP BY r.name, r.environment, p.p50, p.p95, tr.reason
    ${groupOrder}
    LIMIT ${limit}
  `);
  return rows.map((row) => ({ ...row, lastSeen: new Date(row.lastSeen) }));
}

// Counts only, for a trend's previous window.
export async function readSummaryGroupCounts(
  db: Db,
  scope: SummaryScope,
  window: SummaryWindow,
  limit: number
): Promise<SummaryGroupCounts[] | null> {
  const plan = await planDays(db, scope, window);
  if (!plan) {
    return null;
  }
  const summary = summaryRows(scope, window.timezone, plan);
  if (!summary) {
    return [];
  }
  const { rows }: { rows: SummaryGroupCounts[] } =
    await db.execute<SummaryGroupCounts>(sql`
    WITH summary_rows AS (${summary})
    SELECT
      r.name,
      r.environment,
      sum(r.total)::int AS total,
      sum(r.errors)::int AS "errorCount",
      sum(r.warns)::int AS "warnCount"
    FROM summary_rows r
    GROUP BY r.name, r.environment
    ${groupOrder}
    LIMIT ${limit}
  `);
  return rows;
}
