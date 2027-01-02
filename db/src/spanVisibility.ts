import { aliasedTable, and, eq, exists, or, sql, type SQL } from 'drizzle-orm';
import { QueryBuilder, type AnyPgColumn } from 'drizzle-orm/pg-core';

import { calculationSideForPortal } from 'calc';

import { spans, traces } from './schema';

// What a portal's members can see, shared by live views, portal rollups,
// records and archived traces so they can't drift: a report must never show a
// portal member data they couldn't see live.

// metadataFilter is required (null for none) so passing a bare filter where a
// scope belongs is a type error, not a silently unfiltered read.
export type PortalTraceScope = {
  metadataFilter: Record<string, unknown> | null;
  // Visible regardless of the filter.
  sharedWorkflows?: readonly string[] | null;
};

const hasFilter = (
  filter: Record<string, unknown> | null | undefined
): filter is Record<string, unknown> =>
  !!filter && Object.keys(filter).length > 0;

// Traces whose metadata contains the filter, plus every trace of a shared
// workflow. An empty filter counts as none: `@> '{}'` would still drop traces
// with no metadata. Undefined (no portal) means no condition.
export function portalTraceCondition(
  portal: PortalTraceScope | null | undefined,
  // Columns from traces or trace_records.
  columns: { metadata: SQL | AnyPgColumn; name: SQL | AnyPgColumn } = traces
): SQL | undefined {
  if (!portal || !hasFilter(portal.metadataFilter)) {
    return undefined;
  }
  const matches = sql`${columns.metadata} @> ${JSON.stringify(portal.metadataFilter)}::jsonb`;
  const shared = portal.sharedWorkflows ?? [];
  return shared.length > 0
    ? sql`(${matches} OR ${columns.name} = ANY(${sql.param([...shared])}::text[]))`
    : matches;
}

// For a filter read from the portals table inside a query. A JSON null counts
// as no filter.
export function portalSeesTrace(
  filter: SQL,
  metadata: SQL,
  sharedWorkflows: SQL,
  name: SQL
): SQL {
  return sql`(
    ${filter} IS NULL
    OR ${filter} IN ('null'::jsonb, '{}'::jsonb)
    OR ${metadata} @> ${filter}
    OR ${name} = ANY(coalesce(${sharedWorkflows}, '{}'::text[]))
  )`;
}

// A span is visible if it's public, or a group span with at least one public
// child. Correlated on the outer `spans.trace`, so it composes with any trace
// filter.
export function visibleSpanCondition(): SQL {
  const childSpans = aliasedTable(spans, 'visible_child_spans');

  return or(
    eq(spans.public, true),
    and(
      eq(spans.type, 'group'),
      exists(
        new QueryBuilder()
          .select({ one: sql`1` })
          .from(childSpans)
          .where(
            and(
              eq(childSpans.trace, spans.trace),
              eq(childSpans.parentOrder, spans.order),
              eq(childSpans.public, true)
            )
          )
      )
    )
  )!;
}

// TypeScript mirrors of the rules above, for data read out whole (archived
// traces, worker-extracted records). spanVisibility.test.ts runs both forms
// over the same fixtures.

export function portalSeesTraceData(
  portal: PortalTraceScope | null | undefined,
  trace: { metadata: unknown; name: string }
): boolean {
  if (!portal || !hasFilter(portal.metadataFilter)) {
    return true;
  }
  if ((portal.sharedWorkflows ?? []).includes(trace.name)) {
    return true;
  }
  return jsonContains(trace.metadata, portal.metadataFilter);
}

// jsonb @> for flat metadata (ingest allows only scalar values), so key-by-key
// equality.
function jsonContains(value: unknown, filter: Record<string, unknown>) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    return false;
  }
  const object = value as Record<string, unknown>;
  return Object.entries(filter).every(
    ([key, wanted]) =>
      Object.hasOwn(object, key) && sameJson(object[key], wanted)
  );
}

function sameJson(a: unknown, b: unknown): boolean {
  if (
    a === null ||
    b === null ||
    typeof a !== 'object' ||
    typeof b !== 'object'
  ) {
    return a === b;
  }
  return JSON.stringify(a) === JSON.stringify(b);
}

export type SpanVisibilityInput = {
  order: number;
  parentOrder?: number | null;
  type: string;
  public: boolean;
};

export function visibleSpanOrders(
  traceSpans: readonly SpanVisibilityInput[]
): Set<number> {
  const withPublicChild = new Set<number>();
  for (const span of traceSpans) {
    if (span.public && span.parentOrder != null) {
      withPublicChild.add(span.parentOrder);
    }
  }
  return new Set(
    traceSpans
      .filter(
        (span) =>
          span.public ||
          (span.type === 'group' && withPublicChild.has(span.order))
      )
      .map((span) => span.order)
  );
}

export type SpanVisibility = 'internal' | 'portal';

// Replaces the stored public flag with visibility. Groups are stored as not
// public, so the flag alone says nothing about whether a portal shows them.
export function withSpanVisibility<S extends SpanVisibilityInput>(
  traceSpans: readonly S[]
): (Omit<S, 'public'> & { visibility: SpanVisibility })[] {
  const visible = visibleSpanOrders(traceSpans);
  return traceSpans.map(({ public: _stored, ...span }) => ({
    ...span,
    visibility: visible.has(span.order) ? 'portal' : 'internal'
  }));
}

function withoutAlertKeys<S extends { alerts?: unknown }>(span: S): S {
  return Array.isArray(span.alerts)
    ? { ...span, alerts: span.alerts.map(({ key: _key, ...alert }) => alert) }
    : span;
}

// Strips check results from lines that didn't opt into alerts, links to spans
// the portal can't see, and alert keys, which are the team's own. Every path that sends span bodies to a portal
// goes through here.
export function spansForPortal<
  S extends {
    type: string;
    name: string;
    input?: unknown;
    output?: unknown;
    alerts?: unknown;
  }
>(visible: S[]): S[] {
  const names = new Set(visible.map((s) => s.name));
  return visible.map(withoutAlertKeys).map((span) =>
    span.type === 'table'
      ? {
          ...span,
          input: calculationSideForPortal(span.input, names),
          output: calculationSideForPortal(span.output, names)
        }
      : span
  );
}
