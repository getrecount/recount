import { and, desc, eq, gt, inArray, isNull, sql, type SQL } from 'drizzle-orm';
import {
  hasMetadataFilters,
  metadataFilterCondition,
  pinnedFilterKeys,
  type MetadataFilters
} from './metadataFilters';
import {
  traces,
  spans,
  visibleSpanCondition,
  portalTraceCondition,
  readSummaryDays,
  readSummaryGroupCounts,
  readSummaryGroups,
  type SummaryScope
} from 'db';

import db from './database';
import type { PortalUserRestrictions } from './traces';

export type TraceGroupWindowCounts = {
  total: number;
  errorCount: number;
  warnCount: number;
};

export type TraceGroup = TraceGroupWindowCounts & {
  name: string;
  environment: string | null;
  topReason: string | null;
  p50DurationMs: number | null;
  p95DurationMs: number | null;
  lastSeen: Date;
  // Latest run's status, so an ongoing issue can be told from a past one.
  // Null when that day was rolled up before statuses were kept.
  lastStatus: 'ok' | 'warn' | 'error' | null;
  trend: TraceGroupWindowCounts;
};

export type DailyTraceStat = TraceGroupWindowCounts & {
  date: string;
  totalSpans: number;
  p50DurationMs: number | null;
  p95DurationMs: number | null;
};

// Shared by the group and daily-stats CTEs so "what counts as warn/error"
// can't drift between them.
const statusExpr = sql<'ok' | 'warn' | 'error'>`
  CASE
    WHEN bool_or(${spans.alerts} @> '[{"status":"error"}]'::jsonb) THEN 'error'
    WHEN bool_or(${spans.alerts} @> '[{"status":"warn"}]'::jsonb) THEN 'warn'
    ELSE 'ok'
  END
`;

// A span can carry several alerts (a warning beside an error, or passed
// checks), so its first alert isn't necessarily the one that tripped.
function alertLabelExpr(level: 'error' | 'warn'): SQL {
  const path = `$[*] ? (@.status == "${level}").label`;
  return sql`(jsonb_path_query_first(${spans.alerts}, ${path}::jsonpath) #>> '{}')`;
}

// Most recent alert label among a trace's spans, an error's over a warning's,
// so it matches statusExpr. The ORDER BY inside array_agg is load-bearing:
// without it "most recent" depends on scan order.
const reasonExpr = sql<string | null>`
  coalesce(${sql.join(
    (['error', 'warn'] as const).map(
      (level) => sql`
        (array_agg(${alertLabelExpr(level)} ORDER BY ${spans.dateCreated} DESC)
          FILTER (WHERE ${alertLabelExpr(level)} IS NOT NULL))[1]`
    ),
    sql`, `
  )})
`;

// `environment: null` is its own group (traces sent without one), so it
// becomes IS NULL rather than dropping the condition.
export type TraceGroupKey = {
  name: string;
  environment: string | null;
};

type TraceScope = {
  environment?: string;
  filters?: MetadataFilters;
  portalUser?: PortalUserRestrictions;
  group?: TraceGroupKey;
};

// Whole calendar days, `from` to `to` inclusive (yyyy-mm-dd), in `timezone`.
// Boundaries are computed by Postgres (`AT TIME ZONE`), the same way runs are
// bucketed into days, so windows and per-day breakdowns agree across DST.
export type DayWindow = {
  from: string;
  to: string;
  timezone: string;
};

function windowCondition({ from, to, timezone }: DayWindow): SQL {
  return and(
    sql`${traces.dateCreated} >= (${from}::date)::timestamp AT TIME ZONE ${timezone}`,
    sql`${traces.dateCreated} < ((${to}::date + 1))::timestamp AT TIME ZONE ${timezone}`
  )!;
}

export function shiftDate(date: string, days: number): string {
  const d = new Date(`${date}T00:00:00.000Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

// The same number of days immediately before `window`, for trends.
export function previousWindow(window: DayWindow): DayWindow {
  const days =
    Math.round((Date.parse(window.to) - Date.parse(window.from)) / 86_400_000) +
    1;
  return {
    from: shiftDate(window.from, -days),
    to: shiftDate(window.from, -1),
    timezone: window.timezone
  };
}

function tracesWhereCondition(
  projectId: string,
  window: DayWindow,
  { environment, filters, portalUser, group }: TraceScope
): SQL {
  return and(
    eq(traces.project, projectId),
    gt(traces.dateExpires, sql`now()`),
    windowCondition(window),
    environment ? eq(traces.environment, environment) : undefined,
    group ? eq(traces.name, group.name) : undefined,
    group
      ? group.environment === null
        ? isNull(traces.environment)
        : eq(traces.environment, group.environment)
      : undefined,
    portalTraceCondition(portalUser),
    metadataFilterCondition(traces.metadata, filters)
  )!;
}

// Uses visibleSpanCondition rather than `public = true`, so a span with only
// a public child still counts, and a span hidden from a portal member never
// contributes its alert status or label.
//
// `alertsOnly` joins only alerting spans (matches spans_trace_alerts_idx);
// the aggregates ignore the rest anyway. getTraceDailyStats can't use it, as
// it counts every span.
function spanJoinCondition(
  portalUser: PortalUserRestrictions | undefined,
  alertsOnly = false
) {
  const visibility = portalUser
    ? and(eq(spans.trace, traces.id), visibleSpanCondition())
    : eq(spans.trace, traces.id);

  return alertsOnly
    ? and(visibility, sql`${spans.alerts} is not null`)
    : visibility;
}

// Whether rollups can answer: no metadata filters, and a portal member's view
// is their portal's own rows. Filtered views fall back to reading traces.
// Rollups outlive trace retention, so this also counts runs whose traces have
// expired.
function summaryScope(
  projectId: string,
  { environment, filters, portalUser, group }: TraceScope
): SummaryScope | null {
  if (hasMetadataFilters(filters)) {
    return null;
  }
  if (portalUser && !portalUser.portal) {
    return null;
  }
  return {
    project: projectId,
    portal: portalUser?.portal ?? null,
    environment: environment || undefined,
    group
  };
}

// Caps groups per request, since projects with high-cardinality trace names
// would otherwise return an unbounded, unpaginated payload.
const MAX_GROUPS = 200;

// Both window aggregations must key groups identically, or trend lookups
// silently miss.
function groupKey(name: string, environment: string | null): string {
  return `${name} ${environment ?? ''}`;
}

async function aggregateTraceGroups(
  projectId: string,
  window: DayWindow,
  scope: TraceScope
): Promise<Map<string, Omit<TraceGroup, 'trend'>>> {
  const where = tracesWhereCondition(projectId, window, scope);

  const traceStatus = db.$with('trace_status').as(
    db
      .select({
        id: traces.id,
        name: traces.name,
        environment: traces.environment,
        durationMs: traces.durationMs,
        dateCreated: traces.dateCreated,
        status: statusExpr.as('status'),
        reason: reasonExpr.as('reason')
      })
      .from(traces)
      .leftJoin(spans, spanJoinCondition(scope.portalUser, true))
      .where(where)
      .groupBy(
        traces.id,
        traces.name,
        traces.environment,
        traces.durationMs,
        traces.dateCreated
      )
  );

  const rows = await db
    .with(traceStatus)
    .select({
      name: traceStatus.name,
      environment: traceStatus.environment,
      total: sql<number>`count(*)::int`,
      errorCount: sql<number>`count(*) filter (where ${traceStatus.status} = 'error')::int`,
      warnCount: sql<number>`count(*) filter (where ${traceStatus.status} = 'warn')::int`,
      topReason: sql<
        string | null
      >`mode() within group (order by ${traceStatus.reason}) filter (where ${traceStatus.reason} is not null)`,
      p50DurationMs: sql<
        number | null
      >`percentile_cont(0.5) within group (order by ${traceStatus.durationMs})::int`,
      p95DurationMs: sql<
        number | null
      >`percentile_cont(0.95) within group (order by ${traceStatus.durationMs})::int`,
      // A bare sql<Date> is really Postgres text, unlike the rollups' Date.
      lastSeen: sql<Date>`max(${traceStatus.dateCreated})`.mapWith(
        traces.dateCreated
      ),
      lastStatus: sql<
        'ok' | 'warn' | 'error'
      >`(array_agg(${traceStatus.status} ORDER BY ${traceStatus.dateCreated} DESC, ${traceStatus.id} DESC))[1]`
    })
    .from(traceStatus)
    .groupBy(traceStatus.name, traceStatus.environment)
    .orderBy(desc(sql`max(${traceStatus.dateCreated})`))
    .limit(MAX_GROUPS);

  return byGroupKey(rows);
}

// Counts only: the previous window feeds trends, and the ordered-set
// aggregates are the expensive part of the query.
async function aggregateWindowCounts(
  projectId: string,
  window: DayWindow,
  scope: TraceScope
): Promise<Map<string, TraceGroupWindowCounts>> {
  const where = tracesWhereCondition(projectId, window, scope);

  const traceStatus = db.$with('trace_status_counts').as(
    db
      .select({
        id: traces.id,
        name: traces.name,
        environment: traces.environment,
        dateCreated: traces.dateCreated,
        status: statusExpr.as('status')
      })
      .from(traces)
      .leftJoin(spans, spanJoinCondition(scope.portalUser, true))
      .where(where)
      .groupBy(traces.id, traces.name, traces.environment, traces.dateCreated)
  );

  // Same cap and recency ordering as aggregateTraceGroups, which also makes
  // the two capped sets more likely to overlap so trends don't go missing.
  const rows = await db
    .with(traceStatus)
    .select({
      name: traceStatus.name,
      environment: traceStatus.environment,
      total: sql<number>`count(*)::int`,
      errorCount: sql<number>`count(*) filter (where ${traceStatus.status} = 'error')::int`,
      warnCount: sql<number>`count(*) filter (where ${traceStatus.status} = 'warn')::int`
    })
    .from(traceStatus)
    .groupBy(traceStatus.name, traceStatus.environment)
    .orderBy(desc(sql`max(${traceStatus.dateCreated})`))
    .limit(MAX_GROUPS);

  return byGroupKey(rows);
}

export type TraceGroupsParams = DayWindow & {
  environment?: string;
  filters?: MetadataFilters;
  portalUser?: PortalUserRestrictions;
};

// Groups traces by (name, environment) over the window, plus counts for the
// previous window for trends. From the rollups where they can answer.
export async function getTraceGroups(
  projectId: string,
  {
    from,
    to,
    timezone,
    ...scope
  }: TraceGroupsParams & { group?: TraceGroupKey }
): Promise<TraceGroup[]> {
  const window = { from, to, timezone };
  const previous = previousWindow(window);
  const summary = summaryScope(projectId, scope);
  const [currentRows, previousRows] = summary
    ? await Promise.all([
        readSummaryGroups(db, summary, window, MAX_GROUPS),
        readSummaryGroupCounts(db, summary, previous, MAX_GROUPS)
      ])
    : [null, null];

  // Each window falls back to traces on its own (see planDays).
  const [currentGroups, previousCounts] = await Promise.all([
    currentRows
      ? byGroupKey(currentRows)
      : aggregateTraceGroups(projectId, window, scope),
    previousRows
      ? byGroupKey(previousRows)
      : aggregateWindowCounts(projectId, previous, scope)
  ]);
  return withTrends(currentGroups, previousCounts);
}

function byGroupKey<T extends { name: string; environment: string | null }>(
  rows: T[]
): Map<string, T> {
  return new Map(rows.map((r) => [groupKey(r.name, r.environment), r]));
}

function withTrends(
  current: Map<string, Omit<TraceGroup, 'trend'>>,
  previous: Map<string, TraceGroupWindowCounts>
): TraceGroup[] {
  return Array.from(current.entries()).map(([key, row]) => {
    const prev = previous.get(key);
    return {
      ...row,
      trend: prev
        ? {
            total: prev.total,
            errorCount: prev.errorCount,
            warnCount: prev.warnCount
          }
        : { total: 0, errorCount: 0, warnCount: 0 }
    };
  });
}

export type TraceDailyStatsParams = {
  from: string;
  to: string;
  environment?: string;
  timezone: string;
  portalUser?: PortalUserRestrictions;
};

// Day-bucketed status counts and durations in the project's timezone. From
// the rollups where they can answer; the live query joins every span for the
// span count, which is slow over a month.
export async function getTraceDailyStats(
  projectId: string,
  { from, to, environment, timezone, portalUser }: TraceDailyStatsParams
): Promise<DailyTraceStat[]> {
  const summary = summaryScope(projectId, { environment, portalUser });
  const fromRollups =
    summary && (await readSummaryDays(db, summary, { from, to, timezone }));
  if (fromRollups) {
    return fromRollups;
  }

  const where = tracesWhereCondition(
    projectId,
    { from, to, timezone },
    { environment, portalUser }
  );

  const dayExpr = sql<string>`to_char(${traces.dateCreated} AT TIME ZONE ${timezone}, 'YYYY-MM-DD')`;

  const dailyStatus = db.$with('daily_trace_status').as(
    db
      .select({
        id: traces.id,
        day: dayExpr.as('day'),
        durationMs: traces.durationMs,
        status: statusExpr.as('status'),
        spanCount: sql<number>`count(${spans.id})::int`.as('span_count')
      })
      .from(traces)
      .leftJoin(spans, spanJoinCondition(portalUser))
      .where(where)
      .groupBy(traces.id, dayExpr, traces.durationMs)
  );

  return db
    .with(dailyStatus)
    .select({
      date: dailyStatus.day,
      total: sql<number>`count(*)::int`,
      errorCount: sql<number>`count(*) filter (where ${dailyStatus.status} = 'error')::int`,
      warnCount: sql<number>`count(*) filter (where ${dailyStatus.status} = 'warn')::int`,
      totalSpans: sql<number>`sum(${dailyStatus.spanCount})::int`,
      p50DurationMs: sql<
        number | null
      >`percentile_cont(0.5) within group (order by ${dailyStatus.durationMs})::int`,
      p95DurationMs: sql<
        number | null
      >`percentile_cont(0.95) within group (order by ${dailyStatus.durationMs})::int`
    })
    .from(dailyStatus)
    .groupBy(dailyStatus.day)
    .orderBy(dailyStatus.day);
}

export type TraceGroupDay = TraceGroupWindowCounts & {
  date: string;
  p50DurationMs: number | null;
  p95DurationMs: number | null;
};

// The most common values of one metadata key across a group's runs: is this
// happening for everyone, or one customer?
export type TraceGroupTag = {
  key: string;
  total: number;
  distinct: number;
  values: { value: string; count: number }[];
};

export type TraceGroupSummary = {
  group: TraceGroup | null;
  daily: TraceGroupDay[];
  tags: TraceGroupTag[];
};

export type TraceGroupSummaryParams = DayWindow & {
  group: TraceGroupKey;
  filters?: MetadataFilters;
  portalUser?: PortalUserRestrictions;
};

const TAG_KEYS = 6;
const TAG_VALUES = 3;

// Values hardly repeat: all unique, or many values with even the most common
// on under a tenth of runs.
function isScattered(top: {
  n: number;
  keyTotal: number;
  distinctValues: number;
}): boolean {
  if (top.keyTotal > 1 && top.distinctValues === top.keyTotal) {
    return true;
  }
  return top.distinctValues > 10 && top.n / top.keyTotal < 0.1;
}

// Ranked in SQL so per-run-unique keys return a handful of rows. Drops keys
// pinned by a filter or portal restriction (always one value) and scattered
// keys (IDs, amounts), so they don't use up TAG_KEYS slots.
async function getTraceGroupTags(
  projectId: string,
  window: DayWindow,
  scope: TraceScope
): Promise<TraceGroupTag[]> {
  const where = tracesWhereCondition(projectId, window, scope);
  // Guarded rather than filtered in WHERE: the planner may expand the lateral
  // call first, and jsonb_each_text raises on non-objects.
  const metadata = sql`case when jsonb_typeof(${traces.metadata}) = 'object' then ${traces.metadata} else '{}'::jsonb end`;

  const { rows } = await db.execute<{
    key: string;
    value: string;
    n: number;
    keyTotal: number;
    distinctValues: number;
  }>(sql`
    with counts as (
      select kv.key, kv.value, count(*)::int as n
      from ${traces}
      cross join lateral jsonb_each_text(${metadata}) as kv
      where ${where}
      group by kv.key, kv.value
    ), ranked as (
      select key, value, n,
        sum(n) over (partition by key)::int as key_total,
        count(*) over (partition by key)::int as distinct_values,
        row_number() over (partition by key order by n desc, value) as rn
      from counts
    )
    select key, value, n, key_total as "keyTotal", distinct_values as "distinctValues"
    from ranked
    where rn <= ${TAG_VALUES}
    order by key_total desc, key, rn
  `);

  const pinned = new Set([
    ...pinnedFilterKeys(scope.filters),
    ...Object.keys(scope.portalUser?.metadataFilter ?? {})
  ]);

  const tags = new Map<string, TraceGroupTag>();
  for (const r of rows) {
    if (pinned.has(r.key)) {
      continue;
    }
    let tag = tags.get(r.key);
    if (!tag) {
      // Rows are ranked within a key, so the first is the most common; the
      // rest of a scattered key is skipped by this same check.
      if (isScattered(r)) {
        continue;
      }
      if (tags.size === TAG_KEYS) {
        continue;
      }
      tag = {
        key: r.key,
        total: r.keyTotal,
        distinct: r.distinctValues,
        values: []
      };
      tags.set(r.key, tag);
    }
    tag.values.push({ value: r.value, count: r.n });
  }
  return [...tags.values()];
}

// Over the same window as the grouped list, so the chart adds up to the row
// that was clicked. Days with no runs are omitted.
export async function getTraceGroupSummary(
  projectId: string,
  { from, to, timezone, group, filters, portalUser }: TraceGroupSummaryParams
): Promise<TraceGroupSummary> {
  const window = { from, to, timezone };
  const scope: TraceScope = { group, filters, portalUser };
  const dayExpr = sql<string>`to_char(${traces.dateCreated} AT TIME ZONE ${timezone}, 'YYYY-MM-DD')`;

  const dailyStatus = db.$with('group_daily_status').as(
    db
      .select({
        id: traces.id,
        day: dayExpr.as('day'),
        durationMs: traces.durationMs,
        status: statusExpr.as('status')
      })
      .from(traces)
      .leftJoin(spans, spanJoinCondition(portalUser, true))
      .where(tracesWhereCondition(projectId, window, scope))
      .groupBy(traces.id, dayExpr)
  );

  const summary = summaryScope(projectId, scope);
  const liveDaily = () =>
    db
      .with(dailyStatus)
      .select({
        date: dailyStatus.day,
        total: sql<number>`count(*)::int`,
        errorCount: sql<number>`count(*) filter (where ${dailyStatus.status} = 'error')::int`,
        warnCount: sql<number>`count(*) filter (where ${dailyStatus.status} = 'warn')::int`,
        p50DurationMs: sql<
          number | null
        >`percentile_cont(0.5) within group (order by ${dailyStatus.durationMs})::int`,
        p95DurationMs: sql<
          number | null
        >`percentile_cont(0.95) within group (order by ${dailyStatus.durationMs})::int`
      })
      .from(dailyStatus)
      .groupBy(dailyStatus.day)
      .orderBy(dailyStatus.day);
  const daily = async (): Promise<TraceGroupDay[]> => {
    const days = summary && (await readSummaryDays(db, summary, window));
    return days ? days.map(({ totalSpans: _, ...day }) => day) : liveDaily();
  };

  const [groups, dailyRows, tags] = await Promise.all([
    getTraceGroups(projectId, { ...window, filters, portalUser, group }),
    daily(),
    getTraceGroupTags(projectId, window, scope)
  ]);

  return { group: groups[0] ?? null, daily: dailyRows, tags };
}

export type TraceGroupRunStatus = 'error' | 'warn';

export type TraceGroupRunsParams = TraceGroupSummaryParams & {
  status?: TraceGroupRunStatus;
  page: number;
  pageSize: number;
};

export type TraceGroupRun = {
  id: string;
  durationMs: number | null;
  metadata: unknown;
  dateCreated: Date;
  dateExpires: Date;
  alertStatus: TraceGroupRunStatus | null;
  reason: string | null;
};

// Only alerts on spans this viewer can see count. Mirrors statusExpr's
// precedence: a trace with an error and a warning is an error run only.
function runStatusCondition(
  status: TraceGroupRunStatus,
  portalUser: PortalUserRestrictions | undefined
): SQL {
  const hasAlert = (level: TraceGroupRunStatus) => sql`exists (
    select 1 from ${spans}
    where ${spans.trace} = ${traces.id}
      and ${spans.alerts} @> ${JSON.stringify([{ status: level }])}::jsonb
      ${portalUser ? sql`and ${visibleSpanCondition()}` : sql``}
  )`;
  return status === 'error'
    ? hasAlert('error')
    : sql`${hasAlert('warn')} and not ${hasAlert('error')}`;
}

// The page is fetched first and alert status worked out for just those ids,
// so span lookups are bounded by page size.
export async function getTraceGroupRuns(
  projectId: string,
  {
    from,
    to,
    timezone,
    group,
    filters,
    portalUser,
    status,
    page,
    pageSize
  }: TraceGroupRunsParams
): Promise<{ data: TraceGroupRun[]; total: number }> {
  const where = and(
    tracesWhereCondition(
      projectId,
      { from, to, timezone },
      { group, filters, portalUser }
    ),
    status ? runStatusCondition(status, portalUser) : undefined
  )!;

  const [[{ total }], rows] = await Promise.all([
    db
      .select({ total: sql<number>`count(*)::int` })
      .from(traces)
      .where(where),
    db
      .select({
        id: traces.id,
        durationMs: traces.durationMs,
        metadata: traces.metadata,
        dateCreated: traces.dateCreated,
        dateExpires: traces.dateExpires
      })
      .from(traces)
      .where(where)
      .orderBy(desc(traces.dateCreated), desc(traces.id))
      .limit(pageSize)
      .offset((page - 1) * pageSize)
  ]);

  if (rows.length === 0) {
    return { data: [], total };
  }

  const alerts = await db
    .select({
      trace: spans.trace,
      status: statusExpr,
      reason: reasonExpr
    })
    .from(spans)
    .where(
      and(
        inArray(
          spans.trace,
          rows.map((r) => r.id)
        ),
        sql`${spans.alerts} is not null`,
        portalUser ? visibleSpanCondition() : undefined
      )
    )
    .groupBy(spans.trace);

  const byTrace = new Map(alerts.map((a) => [a.trace, a]));
  return {
    data: rows.map((r) => {
      const a = byTrace.get(r.id);
      return {
        ...r,
        alertStatus: a && a.status !== 'ok' ? a.status : null,
        reason: a?.reason ?? null
      };
    }),
    total
  };
}
