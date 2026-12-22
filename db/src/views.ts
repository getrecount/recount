// Views over records, and compileView, the one compiler that turns them into
// SQL. The explorer, exports, reports and record detail all go through it, so
// what a client sees is exactly what they export. Every query is bounded by
// date (trace_records is partitioned by month), so cost grows with the range
// searched, not total history.

import { randomUUID } from 'node:crypto';
import { sql, type SQL } from 'drizzle-orm';
import type { NodePgQueryResultHKT } from 'drizzle-orm/node-postgres';
import type { PgDatabase } from 'drizzle-orm/pg-core';

import { traceRecords } from './schema';
import {
  fieldExpression,
  isIndexed,
  RESERVED_FIELD_KEYS,
  type ExtractedRecord,
  type LoadedRecordSet,
  type TrackedField
} from './records';
import { NUMERIC_TYPES } from './recordValues';
import {
  portalSeesTraceData,
  portalTraceCondition,
  type PortalTraceScope
} from './spanVisibility';

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Db = PgDatabase<NodePgQueryResultHKT, any>;

export type RecordFilterOp =
  | 'is'
  | 'is_not'
  | 'in'
  | 'contains'
  | 'gt'
  | 'lt'
  | 'between'
  | 'is_empty'
  | 'has_problem';

export type RecordFilter = {
  // A field key, or a record column (RESERVED_FIELD_KEYS).
  field: string;
  op: RecordFilterOp;
  value?: string | number | string[] | [number, number] | [string, string];
};

export type View = {
  recordSet: string;
  columns: { field: string; label?: string }[];
  filters: RecordFilter[];
  // A stable tiebreak (time, trace, child) is always appended.
  sort: { field: string; dir: 'asc' | 'desc' }[];
};

export const VIEW_LIMITS = { columns: 100, filters: 20, sortKeys: 3 } as const;

export type ViewScope = {
  project: string;
  portal: (PortalTraceScope & { id: string }) | null;
};

// Local dates, inclusive; null for all time.
export type ViewRange = { start: string; end: string } | null;

type ColumnField = (typeof RESERVED_FIELD_KEYS)[number];

const COLUMN_TYPES: Record<ColumnField, 'text' | 'datetime' | 'date'> = {
  trace: 'text',
  time: 'datetime',
  date: 'date',
  workflow: 'text',
  environment: 'text',
  status: 'text'
};

function isColumnField(field: string): field is ColumnField {
  return (RESERVED_FIELD_KEYS as readonly string[]).includes(field);
}

export function visibleFields(
  set: Pick<LoadedRecordSet, 'definition'>,
  scope: ViewScope
): TrackedField[] {
  return set.definition.fields.filter(
    (f) =>
      scope.portal === null ||
      f.portals === undefined ||
      f.portals.includes(scope.portal.id)
  );
}

const SORTABLE_COLUMNS: ReadonlySet<string> = new Set(['time']);

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

// Checked wherever a view is saved and before it's run.
export function viewProblems(
  view: View,
  set: Pick<LoadedRecordSet, 'id' | 'definition'>,
  scope: ViewScope
): string[] {
  const problems: string[] = [];
  if (view.recordSet !== set.id) {
    problems.push('The view is for a different record set.');
  }
  const all = new Map(set.definition.fields.map((f) => [f.key, f]));
  const visible = new Set(visibleFields(set, scope).map((f) => f.key));
  const check = (field: string, use: string) => {
    if (isColumnField(field)) {
      return true;
    }
    if (!all.has(field)) {
      problems.push(
        `${use} uses "${field}", which isn't a field of this record set.`
      );
      return false;
    }
    if (!visible.has(field)) {
      problems.push(
        `${use} uses "${field}", which isn't available in this portal.`
      );
      return false;
    }
    return true;
  };
  if (view.columns.length === 0) {
    problems.push('A view needs at least one column.');
  }
  if (view.columns.length > VIEW_LIMITS.columns) {
    problems.push(`A view can show at most ${VIEW_LIMITS.columns} columns.`);
  }
  if (view.filters.length > VIEW_LIMITS.filters) {
    problems.push(`A view can have at most ${VIEW_LIMITS.filters} filters.`);
  }
  if (view.sort.length > VIEW_LIMITS.sortKeys) {
    problems.push(`A view can sort by at most ${VIEW_LIMITS.sortKeys} fields.`);
  }
  for (const column of view.columns) {
    check(column.field, 'A column');
  }
  for (const filter of view.filters) {
    if (!check(filter.field, 'A filter')) {
      continue;
    }
    const type = isColumnField(filter.field)
      ? COLUMN_TYPES[filter.field]
      : all.get(filter.field)!.type;
    const problem = filterProblem(filter, type);
    if (problem) {
      problems.push(problem);
    }
  }
  for (const key of view.sort) {
    if (!check(key.field, 'Sorting')) {
      continue;
    }
    const field = all.get(key.field);
    if (!SORTABLE_COLUMNS.has(key.field) && !(field && isIndexed(field))) {
      problems.push(
        `Sorting by "${key.field}" isn't available: sort by time, or by a field the team made sortable.`
      );
    }
  }
  return problems;
}

export type HiddenField = {
  field: string;
  reason: 'removed' | 'restricted' | 'not_sortable';
};

// Drops columns, filters and sorts the scope can no longer use, listing them so
// the explorer can say why. Exports and templates are refused instead
// (viewProblems): a file shouldn't silently drop a column.
export function fitViewToScope(
  view: View,
  set: Pick<LoadedRecordSet, 'id' | 'definition'>,
  scope: ViewScope
): { view: View; hidden: HiddenField[] } {
  const all = new Map(set.definition.fields.map((f) => [f.key, f]));
  const visible = new Set(visibleFields(set, scope).map((f) => f.key));
  const hidden = new Map<string, HiddenField['reason']>();
  const usable = (field: string) => {
    if (isColumnField(field) || visible.has(field)) {
      return true;
    }
    hidden.set(field, all.has(field) ? 'restricted' : 'removed');
    return false;
  };
  const columns = view.columns.filter((c) => usable(c.field));
  const filters = view.filters.filter((f) => usable(f.field));
  const sort = view.sort.filter((key) => {
    if (!usable(key.field)) {
      return false;
    }
    const field = all.get(key.field);
    if (SORTABLE_COLUMNS.has(key.field) || (field && isIndexed(field))) {
      return true;
    }
    hidden.set(key.field, 'not_sortable');
    return false;
  });
  return {
    view: {
      ...view,
      columns: columns.length > 0 ? columns : [{ field: 'workflow' }],
      filters,
      sort
    },
    hidden: [...hidden].map(([field, reason]) => ({ field, reason }))
  };
}

// Values that won't cast to the field's Postgres type are refused when checked,
// rather than failing the query.
const NUMBER_TEXT = /^\s*[-+]?(\d+\.?\d*|\.\d+)([eE][-+]?\d+)?\s*$/;
const DATE_TEXT = /^\d{4}-\d{2}-\d{2}$/;
const DATETIME_TEXT =
  /^\d{4}-\d{2}-\d{2}([T ]\d{2}:\d{2}(:\d{2}(\.\d+)?)?)?(Z|[+-]\d{2}(:?\d{2})?)?$/i;

function readsAs(value: unknown, type: string): boolean {
  const text = String(value);
  if (NUMERIC_TYPES.has(type as never)) {
    return NUMBER_TEXT.test(text);
  }
  if (type === 'date') {
    return DATE_TEXT.test(text) && realDate(text);
  }
  if (type === 'datetime') {
    return (
      DATETIME_TEXT.test(text) && realDate(text.slice(0, 10)) && realTime(text)
    );
  }
  return true;
}

// Date.parse rolls "2026-02-30" over to 2 March, which Postgres refuses.
function realDate(text: string): boolean {
  const parsed = new Date(`${text}T00:00:00Z`);
  return (
    !Number.isNaN(parsed.getTime()) &&
    parsed.toISOString().slice(0, 10) === text
  );
}

function realTime(text: string): boolean {
  const time = /[T ](\d{2}):(\d{2})(?::(\d{2}))?/i.exec(text);
  return (
    !time ||
    (Number(time[1]) < 24 && Number(time[2]) < 60 && Number(time[3] ?? 0) < 60)
  );
}

function filterProblem(filter: RecordFilter, type: string): string | null {
  const problem = filterShapeProblem(filter, type);
  if (problem) {
    return problem;
  }
  const { op, value } = filter;
  if (op === 'contains' || op === 'is_empty' || op === 'has_problem') {
    return null;
  }
  const values = Array.isArray(value) ? value : [value];
  const bad = values.find((v) => !readsAs(v, type));
  if (bad === undefined) {
    return null;
  }
  const kind = NUMERIC_TYPES.has(type as never)
    ? 'a number'
    : type === 'date'
      ? 'a date (YYYY-MM-DD)'
      : 'a date and time';
  return `The filter on "${filter.field}" needs ${kind}, not "${String(bad)}".`;
}

function filterShapeProblem(filter: RecordFilter, type: string): string | null {
  const { op, value } = filter;
  const numeric = NUMERIC_TYPES.has(type as never);
  const ordered = numeric || type === 'date' || type === 'datetime';
  const name = `The filter on "${filter.field}"`;
  switch (op) {
    case 'is':
    case 'is_not':
    case 'contains':
      if (typeof value !== 'string' && typeof value !== 'number') {
        return `${name} needs a value.`;
      }
      if (op === 'contains' && (numeric || type === 'boolean')) {
        return `${name} can't use "contains" on a ${type}.`;
      }
      return null;
    case 'in':
      return Array.isArray(value) && value.length > 0 && value.length <= 100
        ? null
        : `${name} needs a list of 1 to 100 values.`;
    case 'gt':
    case 'lt':
      if (!ordered) {
        return `${name} can only compare numbers and dates.`;
      }
      return typeof value === 'string' || typeof value === 'number'
        ? null
        : `${name} needs a value.`;
    case 'between':
      if (!ordered) {
        return `${name} can only compare numbers and dates.`;
      }
      return Array.isArray(value) && value.length === 2
        ? null
        : `${name} needs a low and a high value.`;
    case 'is_empty':
    case 'has_problem':
      return null;
    default:
      return `${name} has an unknown operator.`;
  }
}

// --- Compiling ---

export type RecordRow = {
  trace: string;
  childOrder: number | null;
  // From 1; null like childOrder.
  item: number | null;
  date: string;
  dateCreated: string;
  name: string;
  environment: string | null;
  status: 'error' | 'warn' | null;
  recordSetVersion: number;
  values: Record<string, unknown>;
  problems: Record<string, string> | null;
  alerts: { status: string; reason: string }[] | null;
  // From a day not rolled up yet: may still change.
  live: boolean;
};

const LIVE_COLUMNS = `
  project uuid, record_set uuid, record_set_version int, trace uuid,
  child_order int, item int, date date, date_created timestamptz, name text,
  environment text, status text, metadata jsonb, "values" jsonb,
  problems jsonb, alerts jsonb, private_fields text[], child_public boolean
`;

// Built on compile, not on import.
const recordColumns = () => ({
  project: sql.raw('r.project'),
  recordSet: sql.raw('r.record_set'),
  version: sql.raw('r.record_set_version'),
  trace: sql.raw('r.trace'),
  childOrder: sql.raw('r.child_order'),
  item: sql.raw('r.item'),
  date: sql.raw('r.date'),
  dateCreated: sql.raw('r.date_created'),
  name: sql.raw('r.name'),
  environment: sql.raw('r.environment'),
  status: sql.raw('r.status'),
  metadata: sql.raw('r.metadata'),
  values: sql.raw('r."values"'),
  problems: sql.raw('r.problems'),
  alerts: sql.raw('r.alerts'),
  privateFields: sql.raw('r.private_fields'),
  childPublic: sql.raw('r.child_public'),
  live: sql.raw('r.live')
});

function literal(text: string): SQL {
  return sql.raw(`'${text.replace(/'/g, "''")}'`);
}

export type CompiledView = {
  // <from> is every project's records; <where> scopes them, so always read
  // through viewQuery.
  select: SQL;
  from: SQL;
  where: SQL[];
  orderBy: SQL;
  cursorOf(row: RecordRow & { sortKeys: unknown[] }): string;
  after(cursor: string): SQL;
};

export function viewQuery(
  compiled: CompiledView,
  extra: SQL[] = [],
  select: SQL = compiled.select
): SQL {
  const where = [...compiled.where, ...extra];
  return sql`SELECT ${select} FROM ${compiled.from}
    ${where.length > 0 ? sql`WHERE ${sql.join(where, sql` AND `)}` : sql``}`;
}

// Nulls sort last either way. A never-null key sorts as
// trace_records_newest_idx reads (nulls last forwards, first backwards) so the
// index can give the order.
type SortKey = {
  expression: SQL;
  dir: 'asc' | 'desc';
  cast: string;
  nullable: boolean;
};

function nullsFirst(key: SortKey): boolean {
  return !key.nullable && key.dir === 'asc';
}

const NOT_NULL_COLUMNS: ReadonlySet<ColumnField> = new Set([
  'trace',
  'time',
  'date',
  'workflow'
]);

// A cursor value of the wrong form (from another sort, or tampered) is refused
// rather than failing the query's cast.
const CURSOR_FORMS: Record<string, RegExp> = {
  boolean: /^(true|false)$/,
  int: /^-?\d+$/,
  uuid: /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/,
  numeric: /^-?\d+(\.\d+)?([eE][-+]?\d+)?$/,
  date: /^\d{4}-\d{2}-\d{2}$/,
  timestamptz:
    /^\d{4}-\d{2}-\d{2}[ T]\d{2}:\d{2}:\d{2}(\.\d+)?([+-]\d{2}(:?\d{2}){0,2}|Z)?$/
};

function cursorValueFits(value: unknown, cast: string): boolean {
  if (value === null) {
    return true;
  }
  if (typeof value !== 'string') {
    return false;
  }
  const form = CURSOR_FORMS[cast];
  return !form || form.test(value);
}

export function compileView(
  view: View,
  set: Pick<LoadedRecordSet, 'id' | 'definition'>,
  scope: ViewScope,
  range: ViewRange,
  options: { live?: ExtractedRecord[] } = {}
): CompiledView {
  const r = recordColumns();
  const portal = scope.portal;
  const fields = new Map(set.definition.fields.map((f) => [f.key, f]));
  const visible = visibleFields(set, scope);
  const restricted = set.definition.fields
    .filter((f) => !visible.includes(f))
    .map((f) => f.key);
  const alertFields = visible
    .filter((f) => f.source.kind === 'builtin' && f.source.field === 'alerts')
    .map((f) => f.key);
  const statusFields = visible
    .filter((f) => f.source.kind === 'builtin' && f.source.field === 'status')
    .map((f) => f.key);

  // For a portal, alerts and status are rebuilt from spans it can see, as
  // portal rollups count them.
  const publicAlerts = sql`(
    SELECT jsonb_agg(jsonb_build_object('status', a->>'status', 'reason', a->>'reason')
      ORDER BY a->>'status', a->>'reason')
    FROM jsonb_array_elements(coalesce(${r.alerts}, '[]'::jsonb)) a
    WHERE (a->>'public')::boolean
  )`;
  const allAlerts = sql`(
    SELECT jsonb_agg(jsonb_build_object('status', a->>'status', 'reason', a->>'reason')
      ORDER BY a->>'status', a->>'reason')
    FROM jsonb_array_elements(coalesce(${r.alerts}, '[]'::jsonb)) a
  )`;
  const statusFrom = (alerts: SQL) => sql`(
    SELECT CASE
      WHEN bool_or(a->>'status' = 'error') THEN 'error'
      WHEN bool_or(a->>'status' = 'warn') THEN 'warn'
    END
    FROM jsonb_array_elements(coalesce(${alerts}, '[]'::jsonb)) a
  )`;
  const statusOut = portal ? statusFrom(publicAlerts) : r.status;
  const alertsOut = portal ? publicAlerts : allAlerts;
  const alertText = (alerts: SQL) => sql`(
    SELECT string_agg(a->>'reason', '; ' ORDER BY a->>'status', a->>'reason')
    FROM jsonb_array_elements(coalesce(${alerts}, '[]'::jsonb)) a
  )`;

  const fieldValue = (field: TrackedField): SQL => {
    if (portal && alertFields.includes(field.key)) {
      return alertText(publicAlerts);
    }
    if (portal && statusFields.includes(field.key)) {
      return statusOut;
    }
    const expression = fieldExpression(field, r.values);
    return portal
      ? sql`(CASE WHEN ${literal(field.key)} = ANY(${r.privateFields}) THEN NULL ELSE ${expression} END)`
      : expression;
  };

  const columnValue = (field: ColumnField): SQL => {
    switch (field) {
      case 'trace':
        return sql`${r.trace}::text`;
      case 'time':
        return r.dateCreated;
      case 'date':
        return r.date;
      case 'workflow':
        return r.name;
      case 'environment':
        return r.environment;
      case 'status':
        return statusOut;
    }
  };

  const valueOf = (key: string) =>
    isColumnField(key) ? columnValue(key) : fieldValue(fields.get(key)!);
  const castOf = (key: string): string => {
    if (isColumnField(key)) {
      return { text: 'text', datetime: 'timestamptz', date: 'date' }[
        COLUMN_TYPES[key]
      ];
    }
    const type = fields.get(key)!.type;
    if (NUMERIC_TYPES.has(type)) {
      return 'numeric';
    }
    return type === 'date'
      ? 'date'
      : type === 'datetime'
        ? 'timestamptz'
        : 'text';
  };

  const conditions: SQL[] = view.filters.map((filter) => {
    // Compare as a uuid so the trace index is used in every partition.
    if (
      filter.field === 'trace' &&
      filter.op === 'is' &&
      typeof filter.value === 'string'
    ) {
      return UUID.test(filter.value)
        ? sql`${r.trace} = ${filter.value}::uuid`
        : sql`false`;
    }
    const value = valueOf(filter.field);
    const cast = sql.raw(castOf(filter.field));
    const typed = (v: unknown) => sql`${String(v)}::${cast}`;
    // Datetimes are UTC ISO strings, compared as timestamps. Only values in the
    // stored form are cast (see fieldExpression).
    const compared =
      castOf(filter.field) === 'timestamptz' && !isColumnField(filter.field)
        ? sql`(CASE WHEN (${value}) ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-9]{2}:[0-9]{2}([.][0-9]+)?Z$' THEN (${value})::timestamptz END)`
        : castOf(filter.field) === 'date' && !isColumnField(filter.field)
          ? sql`(CASE WHEN (${value}) ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$' THEN (${value})::date END)`
          : value;
    switch (filter.op) {
      case 'is':
        return sql`${compared} = ${typed(filter.value)}`;
      case 'is_not':
        return sql`${compared} IS DISTINCT FROM ${typed(filter.value)}`;
      case 'in':
        return sql`${compared} IN (${sql.join(
          (filter.value as string[]).map(typed),
          sql`, `
        )})`;
      case 'contains':
        return sql`(${value})::text ILIKE ${`%${String(filter.value).replace(/[\\%_]/g, '\\$&')}%`}`;
      case 'gt':
        return sql`${compared} > ${typed(filter.value)}`;
      case 'lt':
        return sql`${compared} < ${typed(filter.value)}`;
      case 'between': {
        const [low, high] = filter.value as [unknown, unknown];
        return sql`${compared} BETWEEN ${typed(low)} AND ${typed(high)}`;
      }
      case 'is_empty':
        return sql`${value} IS NULL`;
      case 'has_problem':
        return isColumnField(filter.field)
          ? sql`false`
          : portal
            ? sql`(${r.problems} ? ${filter.field} AND NOT ${literal(filter.field)} = ANY(${r.privateFields}))`
            : sql`${r.problems} ? ${filter.field}`;
    }
  });

  // Project, set and dates are filtered in the outer WHERE, not per side:
  // Postgres only merge-appends a UNION ALL (reading stored records from the
  // index page by page) when neither side has its own WHERE.
  const stored = sql`
    SELECT ${sql.raw(
      [
        'project',
        'record_set',
        'record_set_version',
        'trace',
        'child_order',
        'item',
        'date',
        'date_created',
        'name',
        'environment',
        'status',
        'metadata',
        '"values"',
        'problems',
        'alerts',
        'private_fields',
        'child_public'
      ].join(', ')
    )}, false AS live
    FROM ${traceRecords}
  `;
  // The query applies the same rules, but a portal shouldn't pay to ship other
  // clients' live rows. portalSeesTraceData mirrors portalTraceCondition.
  const live = (options.live ?? []).filter(
    (row) =>
      row.project === scope.project &&
      row.recordSet === set.id &&
      (!portal ||
        ((row.childPublic || row.childOrder === null) &&
          portalSeesTraceData(portal, row)))
  );
  const source =
    live.length > 0
      ? sql`(${stored} UNION ALL
          SELECT x.*, true AS live
          FROM jsonb_to_recordset(${JSON.stringify(
            live.map((row) => ({
              project: row.project,
              record_set: row.recordSet,
              record_set_version: row.recordSetVersion,
              trace: row.trace,
              child_order: row.childOrder,
              item: row.item,
              date: row.date,
              date_created: row.dateCreated.toISOString(),
              name: row.name,
              environment: row.environment,
              status: row.status,
              metadata: row.metadata,
              values: row.values,
              problems: row.problems,
              alerts: row.alerts,
              private_fields: row.privateFields,
              child_public: row.childPublic
            }))
          )}::jsonb) AS x(${sql.raw(LIVE_COLUMNS)})
        )`
      : sql`(${stored})`;

  const masked = [...restricted];
  const valuesOut = portal
    ? (() => {
        let out = sql`(${r.values} - ${r.privateFields} - ${sql.param(masked)}::text[])`;
        for (const key of alertFields) {
          out = sql`(${out} || jsonb_build_object(${key}::text, ${alertText(publicAlerts)}))`;
        }
        for (const key of statusFields) {
          out = sql`(${out} || jsonb_build_object(${key}::text, ${statusOut}))`;
        }
        return out;
      })()
    : r.values;
  const problemsOut = portal
    ? sql`nullif(coalesce(${r.problems}, '{}'::jsonb) - ${r.privateFields} - ${sql.param(masked)}::text[], '{}'::jsonb)`
    : r.problems;

  const where = [
    sql`${r.project} = ${scope.project}`,
    sql`${r.recordSet} = ${set.id}`,
    range
      ? sql`${r.date} BETWEEN ${range.start}::date AND ${range.end}::date`
      : undefined,
    portal
      ? portalTraceCondition(portal, { metadata: r.metadata, name: r.name })
      : undefined,
    portal ? sql`(${r.childPublic} OR ${r.childOrder} IS NULL)` : undefined,
    ...conditions
  ].filter((c): c is SQL => c !== undefined);

  // Tiebreak: newest first (trace_records_newest_idx's order), by trace, then
  // item order with the trace's own record last.
  const keys: SortKey[] = [];
  const sorts =
    view.sort.length > 0
      ? view.sort
      : [{ field: 'time', dir: 'desc' as const }];
  for (const key of sorts) {
    // Stored dates are canonical ISO text, which sorts in time order and
    // matches the field's index, so they sort and compare as text.
    const cast = castOf(key.field);
    keys.push({
      expression: valueOf(key.field),
      dir: key.dir,
      cast:
        !isColumnField(key.field) && (cast === 'date' || cast === 'timestamptz')
          ? 'text'
          : cast,
      nullable: !(isColumnField(key.field) && NOT_NULL_COLUMNS.has(key.field))
    });
  }
  keys.push(
    {
      expression: r.dateCreated,
      dir: 'desc',
      cast: 'timestamptz',
      nullable: false
    },
    { expression: r.trace, dir: 'desc', cast: 'uuid', nullable: false },
    { expression: r.childOrder, dir: 'asc', cast: 'int', nullable: true }
  );

  const sortKeySelect = sql`jsonb_build_array(${sql.join(
    keys.map((k) => sql`(${k.expression})::text`),
    sql`, `
  )}) AS sort_keys`;

  const select = sql`
    ${r.trace}::text AS trace,
      ${r.childOrder} AS child_order,
      ${r.item} AS item,
      to_char(${r.date}, 'YYYY-MM-DD') AS date,
      ${r.dateCreated} AS date_created,
      ${r.name} AS name,
      ${r.environment} AS environment,
      ${statusOut} AS status,
      ${r.version} AS record_set_version,
      ${valuesOut} AS "values",
      ${problemsOut} AS problems,
      ${alertsOut} AS alerts,
      ${r.live} AS live,
      ${sortKeySelect}
  `;

  const orderBy = sql.join(
    keys.map(
      (k) =>
        sql`${k.expression} ${sql.raw(k.dir === 'asc' ? 'ASC' : 'DESC')} ${sql.raw(nullsFirst(k) ? 'NULLS FIRST' : 'NULLS LAST')}`
    ),
    sql`, `
  );

  return {
    select,
    from: sql`${source} r`,
    where,
    orderBy,
    cursorOf: (row) =>
      Buffer.from(JSON.stringify(row.sortKeys)).toString('base64url'),
    after(cursor: string) {
      let values: (string | null)[];
      try {
        values = JSON.parse(Buffer.from(cursor, 'base64url').toString('utf8'));
      } catch {
        throw new Error('Bad cursor');
      }
      if (
        !Array.isArray(values) ||
        values.length !== keys.length ||
        !values.every((v, i) => cursorValueFits(v, keys[i].cast))
      ) {
        throw new Error('Bad cursor');
      }
      // Equality is IS NOT DISTINCT FROM, so null keys chain.
      const value = (i: number) => sql`${values[i]}::${sql.raw(keys[i].cast)}`;
      const terms: SQL[] = [];
      for (let i = 0; i < keys.length; i++) {
        const equal = keys
          .slice(0, i)
          .map((k, j) => sql`${k.expression} IS NOT DISTINCT FROM ${value(j)}`);
        const beyond = beyondCursor(keys[i], values[i], value(i));
        if (beyond) {
          terms.push(sql.join([...equal, beyond], sql` AND `));
        }
      }
      // Gives the index a range to start from rather than reading from the top.
      const first = keys[0];
      const bound =
        !first.nullable && values[0] !== null
          ? sql`${first.expression} ${sql.raw(first.dir === 'asc' ? '>=' : '<=')} ${value(0)} AND `
          : sql``;
      return sql`${bound}(${sql.join(
        terms.map((t) => sql`(${t})`),
        sql` OR `
      )})`;
    }
  };
}

// Nothing is past a null that sorts last.
function beyondCursor(
  key: SortKey,
  cursor: string | null,
  value: SQL
): SQL | null {
  if (cursor === null) {
    return nullsFirst(key) ? sql`${key.expression} IS NOT NULL` : null;
  }
  const past = sql`${key.expression} ${sql.raw(key.dir === 'asc' ? '>' : '<')} ${value}`;
  return nullsFirst(key) || !key.nullable
    ? past
    : sql`(${past} OR ${key.expression} IS NULL)`;
}

type RawRow = {
  trace: string;
  child_order: number | null;
  item: number | null;
  date: string;
  date_created: string | Date;
  name: string;
  environment: string | null;
  status: 'error' | 'warn' | null;
  record_set_version: number;
  values: unknown;
  problems: unknown;
  alerts: unknown;
  live: boolean;
  sort_keys: unknown;
};

function json<T>(value: unknown): T {
  return (typeof value === 'string' ? JSON.parse(value) : value) as T;
}

function toRow(raw: RawRow): RecordRow & { sortKeys: unknown[] } {
  return {
    trace: raw.trace,
    childOrder: raw.child_order === null ? null : Number(raw.child_order),
    item: raw.item === null ? null : Number(raw.item),
    date: raw.date,
    dateCreated: new Date(raw.date_created).toISOString(),
    name: raw.name,
    environment: raw.environment,
    status: raw.status,
    recordSetVersion: Number(raw.record_set_version),
    values: json<Record<string, unknown>>(raw.values) ?? {},
    problems: json<Record<string, string> | null>(raw.problems),
    alerts: json<{ status: string; reason: string }[] | null>(raw.alerts),
    live: raw.live === true || (raw.live as unknown) === 't',
    sortKeys: json<unknown[]>(raw.sort_keys)
  };
}

// Null child: a trace-grain record.
export function onlyChild(
  compiled: CompiledView,
  childOrder: number | null
): CompiledView {
  return {
    ...compiled,
    where: [
      ...compiled.where,
      sql`${recordColumns().childOrder} IS NOT DISTINCT FROM ${childOrder}::int`
    ]
  };
}

export async function readRecordPage(
  db: Db,
  compiled: CompiledView,
  options: { limit: number; after?: string | null }
): Promise<{ rows: RecordRow[]; next: string | null }> {
  const after = options.after ? [compiled.after(options.after)] : [];
  const result = await db.execute<RawRow>(sql`
    ${viewQuery(compiled, after)}
    ORDER BY ${compiled.orderBy}
    LIMIT ${options.limit + 1}
  `);
  const page = result.rows.slice(0, options.limit).map(toRow);
  const next =
    result.rows.length > options.limit && page.length > 0
      ? compiled.cursorOf(page[page.length - 1])
      : null;
  return { rows: page, next };
}

// Exact up to `cap`; null past it.
export async function countRecords(
  db: Db,
  compiled: CompiledView,
  cap: number
): Promise<number | null> {
  const { rows } = await db.execute<{ n: number }>(sql`
    SELECT count(*)::int AS n FROM (
      ${viewQuery(compiled, [], sql`1`)} LIMIT ${cap + 1}
    ) capped
  `);
  const n = Number(rows[0]?.n ?? 0);
  return n > cap ? null : n;
}

// One query read through a cursor, so live rows are sent once and memory stays
// at one batch. Must be called inside a transaction.
export async function* streamRecords(
  db: Db,
  compiled: CompiledView,
  batch = 2000
): AsyncGenerator<RecordRow[]> {
  const cursor = sql.identifier(`records_${randomUUID().replace(/-/g, '')}`);
  await db.execute(sql`
    DECLARE ${cursor} NO SCROLL CURSOR FOR
    ${viewQuery(compiled)}
    ORDER BY ${compiled.orderBy}
  `);
  try {
    for (;;) {
      const { rows } = await db.execute<RawRow>(
        sql`FETCH FORWARD ${sql.raw(String(Math.trunc(batch)))} FROM ${cursor}`
      );
      if (rows.length > 0) {
        yield rows.map((raw) => {
          const { sortKeys: _, ...row } = toRow(raw);
          return row;
        });
      }
      if (rows.length < batch) {
        return;
      }
    }
  } finally {
    // After a failed query the transaction is aborted and the cursor gone; that
    // failure is the one worth reporting.
    await db.execute(sql`CLOSE ${cursor}`).catch(() => {});
  }
}

// TypeScript mirror of compileView's filters, so record detail can check a
// record against every report's view without a query each.
export function recordMatchesFilters(
  filters: RecordFilter[],
  set: Pick<LoadedRecordSet, 'definition'>,
  record: Pick<
    RecordRow,
    | 'trace'
    | 'dateCreated'
    | 'date'
    | 'name'
    | 'environment'
    | 'status'
    | 'values'
    | 'problems'
  >
): boolean {
  const fields = new Map(set.definition.fields.map((f) => [f.key, f]));
  return filters.every((filter) => {
    // Compared as a uuid, so case-insensitive.
    if (
      filter.field === 'trace' &&
      filter.op === 'is' &&
      typeof filter.value === 'string'
    ) {
      return (
        UUID.test(filter.value) &&
        record.trace.toLowerCase() === filter.value.toLowerCase()
      );
    }
    const field = fields.get(filter.field);
    const raw: unknown = isColumnField(filter.field)
      ? {
          trace: record.trace,
          time: record.dateCreated,
          date: record.date,
          workflow: record.name,
          environment: record.environment,
          status: record.status
        }[filter.field]
      : record.values[filter.field];
    const empty =
      raw === null ||
      raw === undefined ||
      (typeof raw === 'object' && !Array.isArray(raw));
    const numeric = field ? NUMERIC_TYPES.has(field.type) : false;
    const isTime = filter.field === 'time' || field?.type === 'datetime';
    const compare = (wanted: unknown): number | null => {
      if (empty) {
        return null;
      }
      if (numeric) {
        return Number(raw) - Number(wanted);
      }
      if (isTime) {
        return Date.parse(String(raw)) - Date.parse(String(wanted));
      }
      const a = String(raw);
      const b = String(wanted);
      return a < b ? -1 : a > b ? 1 : 0;
    };
    switch (filter.op) {
      case 'is':
        return compare(filter.value) === 0;
      case 'is_not':
        return compare(filter.value) !== 0;
      case 'in':
        return (filter.value as unknown[]).some((v) => compare(v) === 0);
      case 'contains':
        return (
          !empty &&
          String(raw).toLowerCase().includes(String(filter.value).toLowerCase())
        );
      case 'gt': {
        const c = compare(filter.value);
        return c !== null && c > 0;
      }
      case 'lt': {
        const c = compare(filter.value);
        return c !== null && c < 0;
      }
      case 'between': {
        const [low, high] = filter.value as [unknown, unknown];
        const a = compare(low);
        const b = compare(high);
        return a !== null && b !== null && a >= 0 && b <= 0;
      }
      case 'is_empty':
        return empty;
      case 'has_problem':
        return (
          !!record.problems && Object.hasOwn(record.problems, filter.field)
        );
    }
  });
}
