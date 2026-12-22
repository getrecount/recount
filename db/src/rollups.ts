import {
  and,
  eq,
  gt,
  gte,
  inArray,
  isNotNull,
  isNull,
  lt,
  lte,
  or,
  sql,
  type SQL
} from 'drizzle-orm';
import type { NodePgQueryResultHKT } from 'drizzle-orm/node-postgres';
import type { AnyPgColumn, PgDatabase } from 'drizzle-orm/pg-core';

import {
  portalProjects,
  projectExceptionLog,
  projectSummaryDays,
  projectTraceSummaries,
  projects,
  recordSets,
  reports,
  spans,
  traceArchive,
  traceRecords,
  traces
} from './schema';
import { portalSeesTrace, visibleSpanCondition } from './spanVisibility';
import {
  activeRecordSets,
  ensureRecordPartitions,
  extractDay,
  extractionDay,
  projectKeepsRecords
} from './records';

// Accepts both a plain connection and a transaction.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Db = PgDatabase<NodePgQueryResultHKT, any>;

// Ingest normally persists a trace within seconds, so by then the day's traces
// are all in.
const ROLLUP_DELAY = '1 hour';

// A trace persisted this long after the API received it flags its day for a
// re-roll. Kept well under ROLLUP_DELAY, so a smaller lag can't land in an
// already-rolled day.
export const LATE_WRITE_THRESHOLD_MS = 30 * 60 * 1000;

// Lookback for never-rolled days (e.g. after an outage). Late writes are picked
// up at any age via lateWriteAt.
export const LOOKBACK_DAYS = 7;

export type DueDay = {
  project: string;
  timezone: string;
  date: string;
  dayStart: Date;
  dayEnd: Date;
};

// For raw SQL that can't take a qualified column: INSERT lists, ON CONFLICT
// targets, SET clauses.
export function col(column: AnyPgColumn) {
  return sql.identifier(column.name);
}

export function columnList(...columns: AnyPgColumn[]) {
  return sql.join(columns.map(col), sql`, `);
}

export const isFinal = sql`(
  ${projectSummaryDays.dateRolled} IS NOT NULL
  AND (
    ${projectSummaryDays.lateWriteAt} IS NULL
    OR ${projectSummaryDays.lateWriteAt} < ${projectSummaryDays.dateRolled}
  )
)`;

// A rolled-up day whose portal rows (any, or just `portal`) are stale after a
// portal change. Still final for the project; reports for the portal treat it
// as not final until re-rolled.
export function portalRebuildPending(portal?: string): SQL {
  const d = projectSummaryDays;
  return sql`EXISTS (
    SELECT 1 FROM ${portalProjects}
    WHERE ${portalProjects.project} = ${d.project}
      ${portal ? sql`AND ${eq(portalProjects.id, portal)}` : sql``}
      AND ${d.date} >= ${portalProjects.rollupsRebuildFrom}
      AND ${d.dateRolled} < ${portalProjects.rollupsRebuildAt}
  )`;
}

// Usually one row; two where a timezone change made adjacent days overlap.
// `localDate` only narrows the search: zones are at most 26 hours apart.
function rolledDaysContaining(project: SQL, createdAt: SQL, localDate: SQL) {
  const d = projectSummaryDays;
  return sql`
    ${d.project} = ${project}
    AND ${d.timezone} IS NOT NULL
    AND ${d.date} BETWEEN ${localDate} - 2 AND ${localDate} + 2
    AND ${createdAt} >= ${d.date}::timestamp AT TIME ZONE ${d.timezone}
    AND ${createdAt} < (${d.date} + 1)::timestamp AT TIME ZONE ${d.timezone}
  `;
}

// The local days a trace belongs to. Everything that maps a trace to its day
// goes through this, so they agree across timezone changes: the rolled-up days
// whose window contains it, else its date in the current timezone unless that
// date was already rolled up under an earlier timezone. Then it fell in the gap
// a westward change leaves, and belongs to no day.
export function traceDays(project: SQL, createdAt: SQL, currentTimezone: SQL) {
  const d = projectSummaryDays;
  const localDate = sql`(${createdAt} AT TIME ZONE ${currentTimezone})::date`;
  return sql`
    SELECT ${d.date} AS date
    FROM ${d}
    WHERE ${rolledDaysContaining(project, createdAt, localDate)}
    UNION ALL
    SELECT ${localDate}
    WHERE NOT EXISTS (
      SELECT 1 FROM ${d}
      WHERE ${rolledDaysContaining(project, createdAt, localDate)}
    )
    AND NOT EXISTS (
      SELECT 1 FROM ${d}
      WHERE ${d.project} = ${project}
        AND ${d.date} = ${localDate}
        AND ${d.timezone} IS NOT NULL
    )
  `;
}

// For purge: no roll-up will need the trace again. True for a trace in a
// timezone-change gap.
export function traceDaysFinal(
  project: SQL,
  createdAt: SQL,
  currentTimezone: SQL
) {
  return sql`NOT EXISTS (
    SELECT 1
    FROM (${traceDays(project, createdAt, currentTimezone)}) trace_days
    LEFT JOIN ${projectSummaryDays}
      ON ${projectSummaryDays.project} = ${project}
      AND ${projectSummaryDays.date} = trace_days.date
    WHERE NOT ${isFinal} OR ${portalRebuildPending()}
  )`;
}

// For purge: the project keeps no records, or every one of the trace's days was
// archived since it was last rolled, so the trace isn't deleted before its
// archived copy exists.
export function traceDaysArchived(
  project: SQL,
  createdAt: SQL,
  currentTimezone: SQL
) {
  return sql`(
    NOT ${projectKeepsRecords(project)}
    OR NOT EXISTS (
      SELECT 1
      FROM (${traceDays(project, createdAt, currentTimezone)}) trace_days
      LEFT JOIN ${projectSummaryDays}
        ON ${projectSummaryDays.project} = ${project}
        AND ${projectSummaryDays.date} = trace_days.date
      WHERE ${projectSummaryDays.archivedAt} IS NULL
        OR ${projectSummaryDays.archivedAt} < ${projectSummaryDays.dateRolled}
    )
  )`;
}

const dayWhere = (day: Pick<DueDay, 'project' | 'date'>) =>
  and(
    eq(projectSummaryDays.project, day.project),
    eq(projectSummaryDays.date, day.date)
  );

// `portalsOnly`: due only to rebuild stale portal rows, so less urgent.
export type DueDayToRoll = DueDay & { portalsOnly: boolean };

// Oldest first so a backlog drains in order, but portal-only days last: a
// portal change can flag months of them. `since` (local YYYY-MM-DD) widens the
// LOOKBACK_DAYS window for a backfill.
export async function findDueDays(
  db: Db,
  opts: { since?: string; project?: string } = {}
): Promise<DueDayToRoll[]> {
  const from = opts.since
    ? sql`${opts.since}::date`
    : sql`lp.today_local - ${LOOKBACK_DAYS}::int`;
  const projectFilter = opts.project
    ? sql`WHERE ${eq(projects.id, opts.project)}`
    : sql``;

  // Postgres's tz database handles DST and offsets like +5:45.
  const result = await db.execute<{
    project: string;
    timezone: string;
    date: string;
    // Raw execute() returns timestamps as strings.
    dayStart: string;
    dayEnd: string;
    portalsOnly: boolean;
  }>(sql`
    WITH local_projects AS (
      SELECT
        ${projects.id} AS id,
        ${projects.timezone} AS timezone,
        (${projects.dateCreated} AT TIME ZONE 'UTC' AT TIME ZONE ${projects.timezone})::date
          AS created_local,
        (now() AT TIME ZONE ${projects.timezone})::date AS today_local
      FROM ${projects}
      ${projectFilter}
    ),
    candidates AS (
      SELECT lp.id AS project, lp.timezone, d::date AS date
      FROM local_projects lp,
        generate_series(
          greatest(${from}, lp.created_local),
          lp.today_local - 1,
          interval '1 day'
        ) d
      UNION
      SELECT ${projectSummaryDays.project}, lp.timezone, ${projectSummaryDays.date}
      FROM ${projectSummaryDays}
      JOIN local_projects lp ON lp.id = ${projectSummaryDays.project}
      WHERE ${projectSummaryDays.lateWriteAt} IS NOT NULL AND NOT ${isFinal}
      UNION
      -- Days whose rows for a portal are out of date (portalRebuildPending),
      -- found from the portals that changed.
      SELECT ${projectSummaryDays.project}, lp.timezone, ${projectSummaryDays.date}
      FROM ${portalProjects}
      JOIN local_projects lp ON lp.id = ${portalProjects.project}
      JOIN ${projectSummaryDays}
        ON ${projectSummaryDays.project} = ${portalProjects.project}
        AND ${projectSummaryDays.date} >= ${portalProjects.rollupsRebuildFrom}
        AND ${projectSummaryDays.dateRolled} < ${portalProjects.rollupsRebuildAt}
    )
    SELECT
      project,
      timezone,
      to_char(date, 'YYYY-MM-DD') AS "date",
      date::timestamp AT TIME ZONE timezone AS "dayStart",
      (date + 1)::timestamp AT TIME ZONE timezone AS "dayEnd",
      portals_only AS "portalsOnly"
    FROM (
      -- A day already rolled up keeps the timezone it was rolled under.
      SELECT
        c.project,
        coalesce(${projectSummaryDays.timezone}, c.timezone) AS timezone,
        c.date,
        ${isFinal} AS portals_only
      FROM candidates c
      LEFT JOIN ${projectSummaryDays}
        ON ${projectSummaryDays.project} = c.project
        AND ${projectSummaryDays.date} = c.date
      WHERE NOT ${isFinal} OR ${portalRebuildPending()}
    ) due
    WHERE (date + 1)::timestamp AT TIME ZONE timezone
      <= now() - ${ROLLUP_DELAY}::interval
    ORDER BY portals_only, "dayEnd", project
  `);

  return result.rows.map((r) => ({
    ...r,
    dayStart: new Date(r.dayStart),
    dayEnd: new Date(r.dayEnd)
  }));
}

export type RollupResult = { mode: 'full' | 'additive' };

// Runs in one transaction whose start time is dateRolled, so any later commit
// for this day is a late write that sets lateWriteAt past it (see
// markLateWrite). Once purge has deleted some of the day's traces, a re-roll
// would undercount, so it's 'additive': only adds exception-log rows for
// surviving traces and leaves the summaries.
export async function rollupProjectDay(
  db: Db,
  day: DueDay
): Promise<RollupResult> {
  // Creating a partition locks trace_records, so it's done before the
  // transaction.
  const sets = await activeRecordSets(db, day.project);
  if (sets.length > 0) {
    await ensureRecordPartitions(db, day.date, day.date);
  }
  return db.transaction(async (tx) => {
    // Lock the day before reading traces. A concurrent late write either
    // commits first (and is seen) or blocks in markLateWrite until this
    // commits, then stamps lateWriteAt after dateRolled.
    await tx
      .insert(projectSummaryDays)
      .values({ project: day.project, date: day.date })
      .onConflictDoNothing();
    const [existing] = await tx
      .select({
        rolled: sql<boolean>`${projectSummaryDays.dateRolled} IS NOT NULL`,
        // A never-rolled day still gets a full roll-up from what remains:
        // partial totals beat none.
        additive: sql<boolean>`${projectSummaryDays.purgedAt} IS NOT NULL AND ${projectSummaryDays.dateRolled} IS NOT NULL`
      })
      .from(projectSummaryDays)
      .where(dayWhere(day))
      .for('update');
    const additive = existing?.additive === true;
    // Only a re-roll can change figures reports were generated from: reports
    // over an unrolled day read it live and say it may change.
    const flaggable =
      existing?.rolled === true && (await hasReportsToFlag(tx, day));
    const before = flaggable ? await dayFingerprints(tx, day) : null;
    const recordsBefore = flaggable ? await recordFingerprints(tx, day) : null;
    // A record set created since had no records over the day, so its first
    // extraction can't change a report.
    const [lastRolled] = flaggable
      ? await tx
          .select({ at: projectSummaryDays.dateRolled })
          .from(projectSummaryDays)
          .where(dayWhere(day))
      : [];

    if (!additive) {
      await tx
        .delete(projectTraceSummaries)
        .where(
          and(
            eq(projectTraceSummaries.project, day.project),
            eq(projectTraceSummaries.date, day.date)
          )
        );
      await tx.execute(insertTraceSummaries(day));
      await tx
        .delete(projectExceptionLog)
        .where(
          and(
            eq(projectExceptionLog.project, day.project),
            eq(projectExceptionLog.date, day.date)
          )
        );
    }

    const exceptions = await tx.execute(upsertExceptionLog(day));

    if (sets.length > 0) {
      const extraction = await extractionDay(tx, day);
      for (const set of sets) {
        await extractDay(tx, set, extraction, additive ? 'additive' : 'full');
      }
    }

    await tx
      .update(projectSummaryDays)
      .set({
        rollCount: sql`${projectSummaryDays.rollCount} + 1`,
        dateRolled: sql`now()`,
        timezone: day.timezone
      })
      .where(dayWhere(day));

    if (before) {
      const after = await dayFingerprints(tx, day);
      const changed = [...new Set([...before.keys(), ...after.keys()])].filter(
        (scope) => before.get(scope) !== after.get(scope)
      );
      await flagReportsOverDay(tx, day, changed);
    }
    if (recordsBefore) {
      const after = await recordFingerprints(tx, day);
      const createdBefore = new Set(
        sets
          .filter((s) => lastRolled?.at && s.dateCreated < lastRolled.at)
          .map((s) => s.id)
      );
      // A definition change still being rebuilt never flags a report
      // (markRecordSetChange); the late write's own change is caught by the
      // day's figures above.
      const rebuilding = new Set(
        (
          await tx
            .select({ id: recordSets.id })
            .from(recordSets)
            .where(
              and(
                eq(recordSets.project, day.project),
                isNotNull(recordSets.rebuildAt),
                or(
                  isNull(recordSets.rebuildFrom),
                  lte(recordSets.rebuildFrom, day.date)
                )
              )
            )
        ).map((r) => r.id)
      );
      const changed = [
        ...new Set([...recordsBefore.keys(), ...after.keys()])
      ].filter(
        (key) =>
          recordsBefore.get(key) !== after.get(key) &&
          !rebuilding.has(key.split('|')[0]) &&
          (recordsBefore.has(key) || createdBefore.has(key.split('|')[0]))
      );
      await flagRecordReportsOverDay(tx, day, changed);
    }

    if (additive) {
      console.warn(
        `Re-rolled ${day.project} ${day.date} additively: traces already purged, ` +
          `summaries kept, ${exceptions.rowCount ?? 0} exception-log rows upserted`
      );
    }

    return { mode: additive ? 'additive' : 'full' };
  });
}

const PROJECT_SCOPE = 'project';

// Compared before and after a re-roll to tell whose figures changed: a portal
// rebuild leaves the project's alone, and a re-roll that finds nothing new
// changes nobody's.
async function dayFingerprints(
  tx: Db,
  day: Pick<DueDay, 'project' | 'date'>
): Promise<Map<string, string>> {
  const t = projectTraceSummaries;
  const e = projectExceptionLog;
  const { rows } = await tx.execute<{ scope: string; fingerprint: string }>(sql`
    SELECT scope, md5(string_agg(entry, '|' ORDER BY entry)) AS fingerprint
    FROM (
      SELECT coalesce(${t.portal}::text, ${PROJECT_SCOPE}) AS scope,
        concat_ws(',', 's', ${t.environment}, ${t.name}, ${t.totalTraces},
          ${t.errorTraces}, ${t.warnTraces}, ${t.durationSumMs},
          ${t.durations}::text, ${t.errorReasons}::text) AS entry
      FROM ${t}
      WHERE ${t.project} = ${day.project} AND ${t.date} = ${day.date}
      UNION ALL
      SELECT ${PROJECT_SCOPE},
        concat_ws(',', 'e', ${e.trace}, ${e.status}, ${e.reasons}::text)
      FROM ${e}
      WHERE ${e.project} = ${day.project} AND ${e.date} = ${day.date}
      UNION ALL
      SELECT p.key, concat_ws(',', 'e', ${e.trace}, p.value::text)
      FROM ${e}, jsonb_each(${e.portalReasons}) p
      WHERE ${e.project} = ${day.project} AND ${e.date} = ${day.date}
    ) entries
    GROUP BY scope
  `);
  return new Map(rows.map((r) => [r.scope, r.fingerprint]));
}

const reportsToFlag = (day: Pick<DueDay, 'project' | 'dayStart' | 'dayEnd'>) =>
  and(
    eq(reports.project, day.project),
    eq(reports.status, 'complete'),
    isNull(reports.dateDeleted),
    isNull(reports.dateFiguresChanged),
    lt(reports.periodStart, day.dayEnd),
    gt(reports.periodEnd, day.dayStart)
  );

async function hasReportsToFlag(
  tx: Db,
  day: Pick<DueDay, 'project' | 'dayStart' | 'dayEnd'>
): Promise<boolean> {
  const [found] = await tx
    .select({ id: reports.id })
    .from(reports)
    .where(reportsToFlag(day))
    .limit(1);
  return !!found;
}

// Each report is flagged once, from the first change.
async function flagReportsOverDay(
  tx: Db,
  day: Pick<DueDay, 'project' | 'dayStart' | 'dayEnd'>,
  scopes: string[]
) {
  if (scopes.length === 0) {
    return;
  }
  const portalIds = scopes.filter((s) => s !== PROJECT_SCOPE);
  await tx
    .update(reports)
    .set({ dateFiguresChanged: sql`now()` })
    .where(
      and(
        reportsToFlag(day),
        or(
          scopes.includes(PROJECT_SCOPE) ? isNull(reports.portal) : undefined,
          portalIds.length > 0 ? inArray(reports.portal, portalIds) : undefined
        )
      )
    );
}

// Keyed "<set>|<scope>", per audience, so a late write for one client doesn't
// flag another's reports.
async function recordFingerprints(
  tx: Db,
  day: Pick<DueDay, 'project' | 'date'>
): Promise<Map<string, string>> {
  const r = traceRecords;
  const { rows } = await tx.execute<{ key: string; fingerprint: string }>(sql`
    WITH ${scopesCte(day.project, { project: true, portals: 'all' })}
    SELECT ${r.recordSet}::text || '|' || coalesce(s.portal::text, ${PROJECT_SCOPE}) AS key,
      encode(sha256(convert_to(string_agg(
        concat_ws(',', ${r.trace}, ${r.childOrder}, ${r.item}, ${r.status},
          CASE WHEN s.portal IS NULL THEN ${r.values}
            ELSE ${r.values} - ${r.privateFields} END::text,
          ${r.problems}::text, ${r.alerts}::text,
          ${r.privateFields}::text, ${r.childPublic}),
        '|' ORDER BY ${r.trace}, ${r.childOrder} NULLS FIRST
      ), 'UTF8')), 'hex') AS fingerprint
    FROM ${r}
    JOIN scopes s
      ON s.portal IS NULL
      OR (${portalSeesTrace(sql`s.filter`, sql`${r.metadata}`, sql`s.shared`, sql`${r.name}`)}
        AND (${r.childPublic} OR ${r.childOrder} IS NULL))
    WHERE ${r.project} = ${day.project} AND ${r.date} = ${day.date}
    GROUP BY 1
  `);
  return new Map(rows.map((row) => [row.key, row.fingerprint]));
}

// Reports that read only rollups are never flagged by a change to records.
async function flagRecordReportsOverDay(
  tx: Db,
  day: Pick<DueDay, 'project' | 'dayStart' | 'dayEnd'>,
  changed: string[]
) {
  if (changed.length === 0) {
    return;
  }
  await tx
    .update(reports)
    .set({ dateFiguresChanged: sql`now()` })
    .where(
      and(
        reportsToFlag(day),
        or(
          ...changed.map((key) => {
            const [set, scope] = key.split('|');
            return and(
              sql`${reports.recordSets} @> ARRAY[${set}]::uuid[]`,
              scope === PROJECT_SCOPE
                ? isNull(reports.portal)
                : eq(reports.portal, scope)
            );
          })
        )
      )
    );
}

const dayTracesWhere = (day: Pick<DueDay, 'project' | 'dayStart' | 'dayEnd'>) =>
  and(
    eq(traces.project, day.project),
    gte(traces.dateCreated, day.dayStart),
    lt(traces.dateCreated, day.dayEnd)
  );

// The project's rows cover every trace and span; each portal's only traces
// matching its metadataFilter and alerts from spans it can see.
type Scopes = { project: boolean; portals: 'all' | string[] };

function scopesCte(project: string, scopes: Scopes): SQL {
  const parts: SQL[] = [];
  if (scopes.project) {
    parts.push(
      sql`SELECT NULL::uuid AS portal, NULL::jsonb AS filter, NULL::text[] AS shared`
    );
  }
  if (scopes.portals === 'all' || scopes.portals.length > 0) {
    parts.push(sql`
      SELECT ${portalProjects.id} AS portal, ${portalProjects.metadataFilter} AS filter,
        ${portalProjects.sharedWorkflows} AS shared
      FROM ${portalProjects}
      WHERE ${portalProjects.project} = ${project}
      ${scopes.portals === 'all' ? sql`` : sql`AND ${inArray(portalProjects.id, scopes.portals)}`}
    `);
  }
  return sql`scopes AS (${sql.join(parts, sql` UNION ALL `)})`;
}

// A reason is the alert's label, or the span's name when it has none. Error
// beats warn, matching the dashboard's statusExpr.
function dayAlertsCtes(
  day: Pick<DueDay, 'project' | 'dayStart' | 'dayEnd'>,
  scopes: Scopes
) {
  return sql`
    ${scopesCte(day.project, scopes)},
    day_traces AS (
      SELECT
        ${traces.id} AS id,
        ${traces.name} AS name,
        ${traces.environment} AS environment,
        ${traces.durationMs} AS duration_ms,
        ${traces.dateCreated} AS date_created,
        ${traces.metadata} AS metadata
      FROM ${traces}
      WHERE ${dayTracesWhere(day)}
    ),
    span_alerts AS (
      SELECT DISTINCT
        ${spans.trace} AS trace,
        a->>'status' AS status,
        coalesce(nullif(a->>'label', ''), ${spans.name}) AS reason,
        ${visibleSpanCondition()} AS visible
      FROM ${spans}
      JOIN day_traces dt ON dt.id = ${spans.trace}
      CROSS JOIN LATERAL jsonb_array_elements(${spans.alerts}) a
      WHERE ${spans.alerts} IS NOT NULL
        AND jsonb_typeof(${spans.alerts}) = 'array'
        AND a->>'status' IN ('error', 'warn')
    ),
    scoped_traces AS (
      SELECT s.portal, dt.id, dt.name, dt.environment, dt.duration_ms, dt.date_created
      FROM day_traces dt
      JOIN scopes s
        ON s.portal IS NULL
        OR ${portalSeesTrace(sql`s.filter`, sql`dt.metadata`, sql`s.shared`, sql`dt.name`)}
    ),
    scoped_alerts AS (
      SELECT DISTINCT st.portal, st.environment, st.name, sa.trace, sa.status, sa.reason
      FROM scoped_traces st
      JOIN span_alerts sa
        ON sa.trace = st.id
        AND (st.portal IS NULL OR sa.visible)
    ),
    trace_status AS (
      SELECT
        portal,
        trace,
        CASE WHEN bool_or(status = 'error') THEN 'error' ELSE 'warn' END AS status
      FROM scoped_alerts
      GROUP BY portal, trace
    )
  `;
}

// One row per scope, workflow and environment. Also read directly for unrolled
// days (liveDayQueries).
function traceSummariesQuery(
  day: Pick<DueDay, 'project' | 'date' | 'dayStart' | 'dayEnd'>,
  scopes: Scopes
): SQL {
  const portalScopes = scopes.portals === 'all' || scopes.portals.length > 0;
  return sql`
    WITH ${dayAlertsCtes(day, scopes)},
    -- Each trace's spans: all of them, and the ones a portal sees (only
    -- worked out when a portal is in scope).
    trace_spans AS (
      SELECT
        ${spans.trace} AS trace,
        count(*)::int AS total,
        ${portalScopes ? sql`count(*) FILTER (WHERE ${visibleSpanCondition()})::int` : sql`NULL::int`} AS visible
      FROM ${spans}
      JOIN day_traces dt ON dt.id = ${spans.trace}
      GROUP BY ${spans.trace}
    ),
    reason_counts AS (
      SELECT portal, environment, name, status, reason, count(DISTINCT trace)::int AS n
      FROM scoped_alerts
      GROUP BY portal, environment, name, status, reason
    ),
    ranked_reasons AS (
      SELECT
        portal,
        environment,
        name,
        status,
        CASE
          WHEN row_number() OVER (
            PARTITION BY portal, environment, name, status ORDER BY n DESC, reason
          ) <= 50 THEN reason
          ELSE '_other'
        END AS reason,
        n
      FROM reason_counts
    ),
    reasons_json AS (
      SELECT
        portal,
        environment,
        name,
        jsonb_object_agg(reason, n) FILTER (WHERE status = 'error') AS error_reasons,
        jsonb_object_agg(reason, n) FILTER (WHERE status = 'warn') AS warn_reasons
      FROM (
        SELECT portal, environment, name, status, reason, sum(n)::int AS n
        FROM ranked_reasons
        GROUP BY portal, environment, name, status, reason
      ) grouped
      GROUP BY portal, environment, name
    )
    SELECT
      ${day.project}::uuid AS project,
      st.portal AS portal,
      ${day.date}::date AS date,
      st.environment AS environment,
      st.name AS name,
      count(*)::int AS "totalTraces",
      count(*) FILTER (WHERE ts.status = 'error')::int AS "errorTraces",
      count(*) FILTER (WHERE ts.status = 'warn')::int AS "warnTraces",
      coalesce(sum(st.duration_ms), 0)::bigint AS "durationSumMs",
      coalesce(
        array_agg(st.duration_ms ORDER BY st.duration_ms)
          FILTER (WHERE st.duration_ms IS NOT NULL),
        '{}'
      )::int[] AS durations,
      coalesce(rj.error_reasons, '{}'::jsonb) AS "errorReasons",
      coalesce(sum(
        CASE WHEN st.portal IS NULL THEN tsp.total ELSE tsp.visible END
      ), 0)::int AS "spanCount",
      max(st.date_created) AS "lastSeen",
      coalesce(rj.warn_reasons, '{}'::jsonb) AS "warnReasons",
      (array_agg(coalesce(ts.status, 'ok') ORDER BY st.date_created DESC, st.id DESC))[1]
        AS "lastStatus"
    FROM scoped_traces st
    LEFT JOIN trace_status ts
      ON ts.trace = st.id AND ts.portal IS NOT DISTINCT FROM st.portal
    LEFT JOIN trace_spans tsp ON tsp.trace = st.id
    LEFT JOIN reasons_json rj
      ON rj.portal IS NOT DISTINCT FROM st.portal
      AND rj.environment IS NOT DISTINCT FROM st.environment
      AND rj.name = st.name
    GROUP BY st.portal, st.environment, st.name, rj.error_reasons, rj.warn_reasons
  `;
}

const ALL_SCOPES: Scopes = { project: true, portals: 'all' };

function insertTraceSummaries(
  day: Pick<DueDay, 'project' | 'date' | 'dayStart' | 'dayEnd'>
): SQL {
  const t = projectTraceSummaries;
  return sql`
    INSERT INTO ${t} (${columnList(
      t.project,
      t.portal,
      t.date,
      t.environment,
      t.name,
      t.totalTraces,
      t.errorTraces,
      t.warnTraces,
      t.durationSumMs,
      t.durations,
      t.errorReasons,
      t.spanCount,
      t.lastSeen,
      t.warnReasons,
      t.lastStatus
    )})
    ${traceSummariesQuery(day, ALL_SCOPES)}
  `;
}

// The dashboard's longest window plus the trend window before it (30 days
// each), plus slack for timezones.
const FILL_LOOKBACK_DAYS = 62;

// Days rolled up before these columns existed, newest first. Partly purged days
// can't be filled and keep nulls.
export async function findDaysToFill(db: Db): Promise<DueDay[]> {
  const d = projectSummaryDays;
  const t = projectTraceSummaries;
  const { rows } = await db.execute<{
    project: string;
    date: string;
    timezone: string;
    dayStart: string;
    dayEnd: string;
  }>(sql`
    SELECT
      ${d.project} AS project,
      to_char(${d.date}, 'YYYY-MM-DD') AS date,
      ${d.timezone} AS timezone,
      ${d.date}::timestamp AT TIME ZONE ${d.timezone} AS "dayStart",
      (${d.date} + 1)::timestamp AT TIME ZONE ${d.timezone} AS "dayEnd"
    FROM ${d}
    WHERE ${d.date} >= current_date - ${FILL_LOOKBACK_DAYS}::int
      AND ${d.timezone} IS NOT NULL
      AND ${d.purgedAt} IS NULL
      AND ${isFinal}
      AND EXISTS (
        SELECT 1 FROM ${t}
        WHERE ${t.project} = ${d.project}
          AND ${t.date} = ${d.date}
          AND (${t.spanCount} IS NULL OR ${t.lastStatus} IS NULL)
      )
    ORDER BY ${d.date} DESC, ${d.project}
  `);
  return rows.map((r) => ({
    ...r,
    dayStart: new Date(r.dayStart),
    dayEnd: new Date(r.dayEnd)
  }));
}

// Fills only the newer columns, leaving everything reports read as is: nothing
// is flagged, re-extracted or re-archived. Returns false unless the day is
// final with none of its traces purged, where a fill would undercount.
export async function fillSummaryColumns(
  db: Db,
  day: DueDay
): Promise<boolean> {
  return db.transaction(async (tx) => {
    const [state] = await tx
      .select({
        fillable: sql<boolean>`${isFinal} AND ${projectSummaryDays.purgedAt} IS NULL`
      })
      .from(projectSummaryDays)
      .where(dayWhere(day))
      .for('update');
    if (!state?.fillable) {
      return false;
    }
    const t = projectTraceSummaries;
    await tx.execute(sql`
      UPDATE ${t} SET
        ${col(t.spanCount)} = filled."spanCount",
        ${col(t.lastSeen)} = filled."lastSeen",
        ${col(t.warnReasons)} = filled."warnReasons",
        ${col(t.lastStatus)} = filled."lastStatus"
      FROM (${traceSummariesQuery(day, ALL_SCOPES)}) filled
      WHERE ${t.project} = ${day.project}
        AND ${t.date} = ${day.date}
        AND ${t.portal} IS NOT DISTINCT FROM filled.portal
        AND ${t.environment} IS NOT DISTINCT FROM filled.environment
        AND ${t.name} = filled.name
    `);
    // Rows the day's traces no longer produce (a portal whose filter changed)
    // are rewritten by their pending re-roll. Marked anyway, or findDaysToFill
    // would keep finding the day.
    await tx
      .update(t)
      .set({
        spanCount: sql`coalesce(${t.spanCount}, 0)`,
        warnReasons: sql`coalesce(${t.warnReasons}, '{}')`,
        lastStatus: sql`coalesce(${t.lastStatus}, 'ok')`
      })
      .where(
        and(
          eq(t.project, day.project),
          eq(t.date, day.date),
          or(isNull(t.spanCount), isNull(t.lastStatus))
        )
      );
    return true;
  });
}

// `portalReasons` holds each portal's view: those that see the trace and at
// least one of its alerts.
function exceptionLogQuery(
  day: Pick<DueDay, 'project' | 'date' | 'dayStart' | 'dayEnd'>,
  portals: Scopes['portals']
): SQL {
  const alerts = sql`jsonb_agg(
    jsonb_build_object('status', sa.status, 'reason', sa.reason)
    ORDER BY sa.status, sa.reason
  )`;
  return sql`
    WITH ${dayAlertsCtes(day, { project: true, portals })}
    SELECT
      dt.id AS trace,
      ${day.project}::uuid AS project,
      ${day.date}::date AS date,
      dt.date_created AS "dateCreated",
      dt.name AS name,
      dt.environment AS environment,
      ts.status AS status,
      (
        SELECT ${alerts} FROM scoped_alerts sa
        WHERE sa.trace = dt.id AND sa.portal IS NULL
      ) AS reasons,
      (
        SELECT coalesce(jsonb_object_agg(p.portal, p.alerts), '{}'::jsonb)
        FROM (
          SELECT sa.portal, ${alerts} AS alerts
          FROM scoped_alerts sa
          WHERE sa.trace = dt.id AND sa.portal IS NOT NULL
          GROUP BY sa.portal
        ) p
      ) AS "portalReasons"
    FROM day_traces dt
    JOIN trace_status ts ON ts.trace = dt.id AND ts.portal IS NULL
  `;
}

function upsertExceptionLog(
  day: Pick<DueDay, 'project' | 'date' | 'dayStart' | 'dayEnd'>
): SQL {
  const e = projectExceptionLog;
  return sql`
    INSERT INTO ${e} (${columnList(
      e.trace,
      e.project,
      e.date,
      e.dateCreated,
      e.name,
      e.environment,
      e.status,
      e.reasons,
      e.portalReasons
    )})
    ${exceptionLogQuery(day, 'all')}
    ON CONFLICT (${col(e.trace)}) DO UPDATE SET
      ${col(e.status)} = excluded.${col(e.status)},
      ${col(e.reasons)} = excluded.${col(e.reasons)},
      ${col(e.portalReasons)} = excluded.${col(e.portalReasons)}
  `;
}

// For a report over an unrolled day: the rows its roll-up would write, read
// from its traces. `traces` comes first so the caller can refuse a day too big
// to read.
export function liveDayQueries(
  day: Pick<DueDay, 'project' | 'date' | 'dayStart' | 'dayEnd'>,
  portal: string | null = null
) {
  const portals = portal ? [portal] : [];
  return {
    traces: sql`SELECT count(*)::int AS n FROM ${traces} WHERE ${dayTracesWhere(day)}`,
    summaries: traceSummariesQuery(day, { project: portal === null, portals }),
    exceptions: exceptionLogQuery(day, portals)
  };
}

// Run by ingest in the trace's transaction, after the insert, when a trace
// arrives LATE_WRITE_THRESHOLD_MS or more late. clock_timestamp(), not now():
// the stamp must postdate any roll-up this statement waited on for the row
// lock.
export function markLateWrite(projectId: string, dateCreated: Date): SQL {
  const d = projectSummaryDays;
  return sql`
    INSERT INTO ${d} (${columnList(d.project, d.date, d.lateWriteAt)})
    SELECT ${projects.id}, days.date, clock_timestamp()
    FROM ${projects}
    CROSS JOIN LATERAL (
      ${traceDays(sql`${projects.id}`, sql`${dateCreated}::timestamptz`, sql`${projects.timezone}`)}
    ) days
    WHERE ${eq(projects.id, projectId)}
    ON CONFLICT (${columnList(d.project, d.date)})
      DO UPDATE SET ${col(d.lateWriteAt)} = clock_timestamp()
  `;
}

// Run after a portal's creation or filter change commits, so a roll-up that
// started earlier and missed the change is re-rolled. Days already purged
// re-roll additively and keep their old filter.
export function markPortalChange(portalId: string): SQL {
  // A day back for timezone changes: a day's window may start before the oldest
  // trace's current-timezone date.
  const oldest = sql`(
    SELECT min((${traces.dateCreated} AT TIME ZONE ${projects.timezone})::date) - 1
    FROM ${traces}
    JOIN ${projects} ON ${projects.id} = ${traces.project}
    WHERE ${traces.project} = ${portalProjects.project}
      AND ${traces.dateExpires} > now()
  )`;
  return sql`
    UPDATE ${portalProjects}
    SET ${col(portalProjects.rollupsRebuildAt)} = clock_timestamp(),
      ${col(portalProjects.rollupsRebuildFrom)} = ${oldest}
    WHERE ${eq(portalProjects.id, portalId)}
  `;
}

type TraceToForget = {
  name: string;
  environment: string | null;
  durationMs: number | null;
};

type TraceAlerts = {
  status: 'error' | 'warn' | null;
  errorReasons: string[];
  warnReasons: string[];
  spanCount: number;
};

// Subtracts a trace from the rollups ahead of its deletion. Exact, so it works
// even after purge has made a re-roll impossible. Skips days not rolled up yet,
// and days with a full re-roll pending (that rebuilds without the trace, which
// may be the uncounted late one). Call inside the deleting transaction, before
// the delete. Takes each day's row lock, as rollupProjectDay does.
export async function forgetTraceInRollups(
  tx: Db,
  projectId: string,
  traceId: string
): Promise<void> {
  const [trace] = await tx
    .select({
      createdAt: traces.dateCreated,
      currentTimezone: projects.timezone,
      name: traces.name,
      environment: traces.environment,
      durationMs: traces.durationMs,
      metadata: traces.metadata
    })
    .from(traces)
    .innerJoin(projects, eq(projects.id, traces.project))
    .where(and(eq(traces.id, traceId), eq(traces.project, projectId)))
    // Lock the trace before its days, the same order as purge and ingest: if
    // purge is deleting it now, this waits and finds nothing.
    .for('update', { of: traces });
  if (!trace) {
    return;
  }

  await tx
    .delete(projectExceptionLog)
    .where(eq(projectExceptionLog.trace, traceId));
  // Its archived copy stops being readable at once; purge rewrites the bundle
  // without it. Files already issued in reports are never edited.
  await tx
    .delete(traceRecords)
    .where(
      and(eq(traceRecords.project, projectId), eq(traceRecords.trace, traceId))
    );
  await tx
    .update(traceArchive)
    .set({ dateErased: sql`now()` })
    .where(
      and(eq(traceArchive.project, projectId), eq(traceArchive.trace, traceId))
    );

  const { rows: dates } = await tx.execute<{ date: string }>(sql`
    SELECT to_char(date, 'YYYY-MM-DD') AS date
    FROM (
      ${traceDays(sql`${projectId}::uuid`, sql`${trace.createdAt}::timestamptz`, sql`${trace.currentTimezone}`)}
    ) days
    ORDER BY date
  `);

  // Best effort against the current filter for purged days; otherwise a pending
  // re-roll fixes it.
  const seenBy = await tx
    .select({ id: portalProjects.id })
    .from(portalProjects)
    .where(
      and(
        eq(portalProjects.project, projectId),
        portalSeesTrace(
          sql`${portalProjects.metadataFilter}`,
          sql`${JSON.stringify(trace.metadata ?? null)}::jsonb`,
          sql`${portalProjects.sharedWorkflows}`,
          sql`${trace.name}::text`
        )
      )
    );

  let alerts: { all: TraceAlerts; visible: TraceAlerts } | undefined;
  for (const { date } of dates) {
    const day = { project: projectId, date };
    await tx.insert(projectSummaryDays).values(day).onConflictDoNothing();
    const [state] = await tx
      .select({
        final: sql<boolean>`${isFinal}`,
        rolled: sql<boolean>`${projectSummaryDays.dateRolled} IS NOT NULL`,
        purged: sql<boolean>`${projectSummaryDays.purgedAt} IS NOT NULL`
      })
      .from(projectSummaryDays)
      .where(dayWhere(day))
      .for('update');
    if (!state?.rolled || (!state.final && !state.purged)) {
      continue;
    }

    alerts ??= {
      all: await traceAlerts(tx, traceId, false),
      visible: await traceAlerts(tx, traceId, true)
    };
    await subtractTrace(tx, day, null, trace, alerts.all);
    for (const portal of seenBy) {
      await subtractTrace(tx, day, portal.id, trace, alerts.visible);
    }
  }
}

async function traceAlerts(
  tx: Db,
  traceId: string,
  visibleOnly: boolean
): Promise<TraceAlerts> {
  const {
    rows: [alerts]
  } = await tx.execute<TraceAlerts>(sql`
    SELECT
      CASE
        WHEN bool_or(a->>'status' = 'error') THEN 'error'
        WHEN bool_or(a->>'status' = 'warn') THEN 'warn'
      END AS status,
      coalesce(
        array_agg(DISTINCT coalesce(nullif(a->>'label', ''), ${spans.name}))
          FILTER (WHERE a->>'status' = 'error'),
        '{}'
      ) AS "errorReasons",
      coalesce(
        array_agg(DISTINCT coalesce(nullif(a->>'label', ''), ${spans.name}))
          FILTER (WHERE a->>'status' = 'warn'),
        '{}'
      ) AS "warnReasons",
      count(DISTINCT ${spans.id})::int AS "spanCount"
    FROM ${spans}
    LEFT JOIN LATERAL jsonb_array_elements(
      CASE WHEN jsonb_typeof(${spans.alerts}) = 'array' THEN ${spans.alerts} ELSE '[]' END
    ) a ON true
    WHERE ${eq(spans.trace, traceId)}
      ${visibleOnly ? sql`AND ${visibleSpanCondition()}` : sql``}
  `);
  return alerts;
}

// A reason that isn't a key was folded into '_other' (past the workflow's top
// 50), so one comes off that instead.
function withoutReasons(column: AnyPgColumn, traceReasons: string[]): SQL {
  const reasons = sql`${sql.param(traceReasons)}::text[]`;
  return sql`(
    SELECT CASE WHEN ${column} IS NULL THEN NULL
      ELSE coalesce(jsonb_object_agg(reason, n), '{}') END
    FROM (
      SELECT
        reason,
        n::int
          - (reason = ANY(${reasons}))::int
          - CASE WHEN reason = '_other' THEN (
              SELECT count(*)::int FROM unnest(${reasons}) r
              WHERE NOT ${column} ? r
            ) ELSE 0 END
          AS n
      FROM jsonb_each_text(${column}) e(reason, n)
    ) remaining
    WHERE n > 0
  )`;
}

// Removes the row if it leaves it empty.
async function subtractTrace(
  tx: Db,
  day: Pick<DueDay, 'project' | 'date'>,
  portal: string | null,
  trace: TraceToForget,
  alerts: TraceAlerts
) {
  const errorDelta = alerts.status === 'error' ? 1 : 0;
  const warnDelta = alerts.status === 'warn' ? 1 : 0;

  const t = projectTraceSummaries;
  const summaryWhere = and(
    eq(t.project, day.project),
    portal === null ? isNull(t.portal) : eq(t.portal, portal),
    eq(t.date, day.date),
    trace.environment === null
      ? isNull(t.environment)
      : eq(t.environment, trace.environment),
    eq(t.name, trace.name)
  );
  await tx
    .update(t)
    .set({
      totalTraces: sql`${t.totalTraces} - 1`,
      errorTraces: sql`${t.errorTraces} - ${errorDelta}`,
      warnTraces: sql`${t.warnTraces} - ${warnDelta}`,
      durationSumMs: sql`${t.durationSumMs} - ${trace.durationMs ?? 0}`,
      // A NULL duration was never in the array, and array_position finds
      // nothing for it.
      durations: sql`(
        SELECT coalesce(array_agg(d ORDER BY i), '{}')
        FROM unnest(${t.durations}) WITH ORDINALITY u(d, i)
        WHERE i IS DISTINCT FROM array_position(${t.durations}, ${trace.durationMs}::int)
      )`,
      errorReasons: withoutReasons(t.errorReasons, alerts.errorReasons),
      warnReasons: withoutReasons(t.warnReasons, alerts.warnReasons),
      spanCount: sql`${t.spanCount} - ${alerts.spanCount}`
      // The previous run isn't known here; a stale last status lasts only until
      // the day is next rolled up.
    })
    .where(summaryWhere);
  await tx.delete(t).where(and(summaryWhere, sql`${t.totalTraces} <= 0`));
}
