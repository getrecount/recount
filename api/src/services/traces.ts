import {
  asc,
  count,
  desc,
  eq,
  getTableName,
  gt,
  ilike,
  inArray,
  isNull,
  notInArray,
  and,
  or,
  sql
} from 'drizzle-orm';
import {
  traces,
  spans,
  sandboxTraces,
  sandboxSpans,
  spansForPortal,
  visibleSpanCondition,
  withSpanVisibility,
  portalTraceCondition,
  forgetTraceInIssues,
  forgetTraceInRollups
} from 'db';

import db from './database';
import {
  metadataFilterCondition,
  withoutFilterKey,
  type MetadataFilters
} from './metadataFilters';

export { getTraceFilterKeys, getTraceEnvironments } from './traceFilters';

export async function deleteTrace(
  projectId: string,
  traceId: string,
  sandbox: boolean = false
): Promise<boolean> {
  if (sandbox) {
    const [deleted] = await db
      .delete(sandboxTraces)
      .where(
        and(eq(sandboxTraces.id, traceId), eq(sandboxTraces.project, projectId))
      )
      .returning({ id: sandboxTraces.id });
    return !!deleted;
  }

  // Also removes it from issues and the report rollups, in the order ingest
  // locks them.
  return db.transaction(async (tx) => {
    await forgetTraceInIssues(tx, projectId, traceId);
    await forgetTraceInRollups(tx, projectId, traceId);
    const [deleted] = await tx
      .delete(traces)
      .where(and(eq(traces.id, traceId), eq(traces.project, projectId)))
      .returning({ id: traces.id });
    return !!deleted;
  });
}

export interface PortalUserRestrictions {
  metadataFilter: Record<string, unknown> | null;
  sharedWorkflows?: string[];
  // Lets aggregations read the portal's own rollup rows.
  portal?: string;
}

function liveTraceCondition(
  projectId: string,
  traceId: string,
  portalUser?: PortalUserRestrictions
) {
  return and(
    eq(traces.id, traceId),
    eq(traces.project, projectId),
    gt(traces.dateExpires, sql`now()`),
    portalTraceCondition(portalUser)
  );
}

function sandboxTraceCondition(projectId: string, traceId: string) {
  return and(
    eq(sandboxTraces.id, traceId),
    eq(sandboxTraces.project, projectId),
    gt(sandboxTraces.dateExpires, sql`now()`)
  );
}

// Same access as getTrace, without the spans.
export async function getTraceForLookup(
  projectId: string,
  traceId: string,
  sandbox: boolean = false,
  portalUser?: PortalUserRestrictions
) {
  const table = sandbox ? sandboxTraces : traces;
  const [trace] = await db
    .select({
      id: table.id,
      name: table.name,
      environment: table.environment,
      metadata: table.metadata,
      dateCreated: table.dateCreated
    })
    .from(table)
    .where(
      sandbox
        ? sandboxTraceCondition(projectId, traceId)
        : liveTraceCondition(projectId, traceId, portalUser)
    )
    .limit(1);
  return trace ?? null;
}

// For testing a lookup from its settings. Blank values don't count, since a
// lookup isn't sent them. `environments` limits to the environments that use
// one of the lookup's URLs.
export async function latestTraceWithMetadataKeys(
  projectId: string,
  keys: string[],
  environments: { only: string } | { except: string[] } = { except: [] }
) {
  const [trace] = await db
    .select({
      id: traces.id,
      name: traces.name,
      environment: traces.environment,
      metadata: traces.metadata,
      dateCreated: traces.dateCreated
    })
    .from(traces)
    .where(
      and(
        eq(traces.project, projectId),
        gt(traces.dateExpires, sql`now()`),
        gt(traces.dateCreated, sql`now() - interval '30 days'`),
        ...keys.map(
          (key) => sql`btrim(coalesce(${traces.metadata} ->> ${key}, '')) <> ''`
        ),
        'only' in environments
          ? eq(traces.environment, environments.only)
          : environments.except.length > 0
            ? or(
                isNull(traces.environment),
                notInArray(traces.environment, environments.except)
              )
            : undefined
      )
    )
    .orderBy(desc(traces.dateCreated))
    .limit(1);
  return trace ?? null;
}

export async function getTrace(
  projectId: string,
  traceId: string,
  sandbox: boolean = false,
  portalUser?: PortalUserRestrictions
) {
  if (sandbox) {
    const [trace] = await db
      .select()
      .from(sandboxTraces)
      .where(sandboxTraceCondition(projectId, traceId))
      .limit(1);

    if (!trace) {
      return null;
    }

    const traceSpans = await db
      .select({
        id: sandboxSpans.id,
        type: sandboxSpans.type,
        name: sandboxSpans.name,
        description: sandboxSpans.description,
        input: sandboxSpans.input,
        output: sandboxSpans.output,
        metadata: sandboxSpans.metadata,
        alerts: sandboxSpans.alerts,
        durationMs: sandboxSpans.durationMs,
        order: sandboxSpans.order,
        parentOrder: sandboxSpans.parentOrder,
        public: sandboxSpans.public
      })
      .from(sandboxSpans)
      .where(eq(sandboxSpans.trace, traceId))
      .orderBy(asc(sandboxSpans.order));

    return { ...trace, spans: withSpanVisibility(traceSpans) };
  }

  const [trace] = await db
    .select()
    .from(traces)
    .where(liveTraceCondition(projectId, traceId, portalUser))
    .limit(1);

  if (!trace) {
    return null;
  }

  const traceSpans = await db
    .select({
      id: spans.id,
      type: spans.type,
      name: spans.name,
      description: spans.description,
      input: spans.input,
      output: spans.output,
      metadata: spans.metadata,
      alerts: spans.alerts,
      durationMs: spans.durationMs,
      order: spans.order,
      parentOrder: spans.parentOrder,
      public: spans.public
    })
    .from(spans)
    .where(
      portalUser
        ? and(eq(spans.trace, traceId), visibleSpanCondition())
        : eq(spans.trace, traceId)
    )
    .orderBy(asc(spans.order));

  return {
    ...trace,
    spans: withSpanVisibility(
      portalUser ? spansForPortal(traceSpans) : traceSpans
    )
  };
}

const PAGE = 'page';

// The worst alert status across a trace's spans, correlated against the
// already-paginated `PAGE` rows so the cost is `pageSize` index lookups
// rather than a scan of every matching trace's spans.
//
// `bool_or` over no rows is NULL, so a trace with no (visible) spans has a
// NULL status.
//
// Identifiers are spelled out because drizzle rewrites column references to
// bare names in a single-table select: the outer `id` would silently bind to
// the subquery's `spans.id`.
//
// `portalUser` limits it to spans the member can see (visibleSpanCondition).
// That condition is written against `spans`, so with any other table the
// query fails rather than exposing every alert.
function alertStatusSubquery(
  spansTable: typeof spans | typeof sandboxSpans,
  portalUser: boolean
) {
  const s = sql.identifier(getTableName(spansTable));
  const page = sql.identifier(PAGE);

  return sql<'warn' | 'error' | null>`(
    SELECT CASE
      WHEN bool_or(${s}."alerts" @> '[{"status":"error"}]'::jsonb) THEN 'error'
      WHEN bool_or(${s}."alerts" @> '[{"status":"warn"}]'::jsonb) THEN 'warn'
      ELSE NULL
    END
    FROM ${s}
    WHERE ${s}."trace" = ${page}."id"${
      portalUser ? sql` AND ${visibleSpanCondition()}` : sql``
    }
  )`;
}

export async function getProjectTraces(
  projectId: string,
  page: number,
  pageSize: number,
  name?: string,
  filters?: MetadataFilters,
  sandbox: boolean = false,
  portalUser?: PortalUserRestrictions
) {
  // Environment isn't metadata: it narrows on its own, regardless of match all/any.
  const { filters: metaOnlyFilters, values: environments } = withoutFilterKey(
    filters,
    'environment'
  );

  if (sandbox) {
    const where = and(
      eq(sandboxTraces.project, projectId),
      gt(sandboxTraces.dateExpires, sql`now()`),
      name ? ilike(sandboxTraces.name, `%${name}%`) : undefined,
      environments
        ? inArray(sandboxTraces.environment, environments)
        : undefined,
      metadataFilterCondition(sandboxTraces.metadata, metaOnlyFilters)
    );

    const [{ total }] = await db
      .select({ total: count() })
      .from(sandboxTraces)
      .where(where);

    const sandboxPage = db
      .select({
        id: sandboxTraces.id,
        name: sandboxTraces.name,
        environment: sandboxTraces.environment,
        durationMs: sandboxTraces.durationMs,
        dateCreated: sandboxTraces.dateCreated,
        dateExpires: sandboxTraces.dateExpires
      })
      .from(sandboxTraces)
      .where(where)
      .orderBy(desc(sandboxTraces.dateCreated))
      .limit(pageSize)
      .offset((page - 1) * pageSize)
      .as(PAGE);

    const data = await db
      .select({
        id: sandboxPage.id,
        name: sandboxPage.name,
        environment: sandboxPage.environment,
        durationMs: sandboxPage.durationMs,
        dateCreated: sandboxPage.dateCreated,
        dateExpires: sandboxPage.dateExpires,
        alertStatus: alertStatusSubquery(sandboxSpans, false)
      })
      .from(sandboxPage)
      .orderBy(desc(sandboxPage.dateCreated));

    return { data, total };
  }

  const where = and(
    eq(traces.project, projectId),
    gt(traces.dateExpires, sql`now()`),
    name ? ilike(traces.name, `%${name}%`) : undefined,
    environments ? inArray(traces.environment, environments) : undefined,
    portalTraceCondition(portalUser),
    metadataFilterCondition(traces.metadata, metaOnlyFilters)
  );

  const [{ total }] = await db
    .select({ total: count() })
    .from(traces)
    .where(where);

  // Selected first, so the alert subquery only runs for rows that survive
  // LIMIT/OFFSET. Flattened, the planner evaluates it for every skipped row.
  const tracePage = db
    .select({
      id: traces.id,
      name: traces.name,
      environment: traces.environment,
      durationMs: traces.durationMs,
      dateCreated: traces.dateCreated,
      dateExpires: traces.dateExpires
    })
    .from(traces)
    .where(where)
    .orderBy(desc(traces.dateCreated))
    .limit(pageSize)
    .offset((page - 1) * pageSize)
    .as(PAGE);

  const data = await db
    .select({
      id: tracePage.id,
      name: tracePage.name,
      environment: tracePage.environment,
      durationMs: tracePage.durationMs,
      dateCreated: tracePage.dateCreated,
      dateExpires: tracePage.dateExpires,
      alertStatus: alertStatusSubquery(spans, !!portalUser)
    })
    .from(tracePage)
    .orderBy(desc(tracePage.dateCreated));

  return { data, total };
}
