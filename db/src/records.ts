// Record sets and the extraction that turns a day's traces into trace_records
// rows. Extraction runs inside the roll-up's transaction, so records share the
// rollups' finality and re-roll rules.

import { createHash } from 'node:crypto';
import {
  isCalculationSide,
  readDecimal,
  storedResult,
  type Line,
  type LineResult
} from 'calc';
import {
  and,
  asc,
  eq,
  gt,
  gte,
  inArray,
  isNull,
  lt,
  sql,
  type SQL
} from 'drizzle-orm';
import type { NodePgQueryResultHKT } from 'drizzle-orm/node-postgres';
import type { AnyPgColumn, PgDatabase } from 'drizzle-orm/pg-core';

import {
  projects,
  projectSummaryDays,
  recordSets,
  recordSetVersions,
  spans,
  traceRecords,
  traces
} from './schema';
import { canonicalJson } from './canonical';
import { teamHasFeature } from './entitlements';
import {
  convertValue,
  FIELD_TYPES,
  MAX_PLACES,
  NUMERIC_TYPES,
  type FieldType,
  type RecordValue,
  type ValueProblem
} from './recordValues';
import { visibleSpanOrders } from './spanVisibility';

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Db = PgDatabase<NodePgQueryResultHKT, any>;

// --- Definitions ---

export type RecordScopeFilter =
  | { field: 'name'; op: 'is' | 'contains'; value: string }
  | { field: 'environment'; op: 'is'; value: string };

export type BuiltinField =
  | 'trace_id'
  | 'workflow'
  | 'environment'
  | 'time'
  | 'duration'
  | 'status'
  | 'alerts';

// A span name, or '$self' for the record's own child span. In child grain a
// named span is looked up among the child's descendants first, then across the
// trace.
export type FieldSource =
  | { kind: 'builtin'; field: BuiltinField }
  | { kind: 'metadata'; key: string }
  | {
      kind: 'json';
      span: string;
      from?: 'output' | 'input';
      // A JSON pointer, e.g. "/annualCost".
      path: string;
    }
  | {
      kind: 'table';
      span: string;
      from?: 'output' | 'input';
      // Matched by title prefix; all sections when omitted.
      section?: string;
      // By first-column label (exact or prefix) or by index.
      row: { label: string; match?: 'prefix' } | { index: number };
      // Second column when omitted.
      column?: string;
    }
  | {
      kind: 'span_name';
      span: string;
      // First capture group, or the whole match.
      pattern?: string;
    }
  | {
      // Read by key, so it survives a label being reworded.
      kind: 'calculation';
      span: string;
      from?: 'output' | 'input';
      // The side's first when omitted.
      calculation?: string;
      // The primary line when omitted.
      line?: string;
      // Read instead of a line.
      input?: string;
      value?: CalculationValue;
    };

export const CALCULATION_VALUES = [
  'value',
  'evaluated',
  'difference',
  'quantity',
  'rate',
  'expected',
  'expected_difference',
  'check'
] as const;

export type CalculationValue = (typeof CALCULATION_VALUES)[number];

export type TrackedField = {
  // Fixed once saved.
  key: string;
  label: string;
  // Printed on a report's methodology page.
  description: string;
  group: 'input' | 'output';
  type: FieldType;
  required?: boolean;
  sortable?: boolean;
  // Absent = every portal.
  portals?: string[];
  // Number, money and percent only: rounded on extraction (percent as a
  // percentage).
  places?: number;
  source: FieldSource;
};

export type RecordSetRetention = '30d' | '90d' | '1y' | '2y';

// Single source of truth for retention lengths, used in SQL and TypeScript.
const RETENTION_LENGTHS: Record<
  RecordSetRetention,
  { n: number; unit: 'days' | 'months' }
> = {
  '30d': { n: 30, unit: 'days' },
  '90d': { n: 90, unit: 'days' },
  '1y': { n: 12, unit: 'months' },
  '2y': { n: 24, unit: 'months' }
};

export const RECORD_SET_RETENTIONS = Object.keys(
  RETENTION_LENGTHS
) as readonly RecordSetRetention[];

// An unknown value gives NULL, which callers treat as nothing due.
export function retentionInterval(
  retention: RecordSetRetention | AnyPgColumn
): SQL {
  if (typeof retention === 'string') {
    const { n, unit } = RETENTION_LENGTHS[retention];
    return sql.raw(`interval '${n} ${unit}'`);
  }
  return sql`(CASE ${retention} ${sql.join(
    Object.entries(RETENTION_LENGTHS).map(
      ([key, { n, unit }]) =>
        sql`WHEN ${key} THEN ${sql.raw(`interval '${n} ${unit}'`)}`
    ),
    sql` `
  )} END)`;
}

// TypeScript twin of retentionInterval. Months clamp like Postgres's (Jan 31 +
// 1 month is Feb 28).
export function expiresAt(date: string, retention: RecordSetRetention): Date {
  const [y, m, d] = date.split('-').map(Number);
  const { n, unit } = RETENTION_LENGTHS[retention];
  if (unit === 'days') {
    return new Date(Date.UTC(y, m - 1, d + n));
  }
  const lastDay = new Date(Date.UTC(y, m - 1 + n + 1, 0)).getUTCDate();
  return new Date(Date.UTC(y, m - 1 + n, Math.min(d, lastDay)));
}

export type RecordGrain =
  | { kind: 'trace' }
  // A trace with no children still gets one record, so empty and failed runs
  // stay in the trail.
  | { kind: 'child'; groupSpan: string };

export type RecordSetDefinition = {
  scope: RecordScopeFilter[];
  grain: RecordGrain;
  fields: TrackedField[];
  retention: RecordSetRetention;
};

export const RECORD_LIMITS = {
  recordSetsPerProject: 5,
  fieldsPerRecordSet: 100,
  indexedFieldsPerRecordSet: 5
} as const;

// Reserved for a record's own columns in views.
export const RESERVED_FIELD_KEYS = [
  'trace',
  'time',
  'date',
  'workflow',
  'environment',
  'status'
] as const;

const BUILTIN_TYPES: Record<BuiltinField, readonly FieldType[]> = {
  trace_id: ['id', 'text'],
  workflow: ['text'],
  environment: ['text'],
  time: ['datetime'],
  duration: ['number'],
  status: ['text'],
  alerts: ['text']
};

const KEY = /^[a-z][a-z0-9_]{0,63}$/;
const POINTER = /^(\/([^/~]|~[01])*)+$/;

export function isIndexed(field: Pick<TrackedField, 'type' | 'sortable'>) {
  return field.type === 'id' || field.sortable === true;
}

function sourceProblem(field: TrackedField, grain: RecordGrain): string | null {
  const name = `Field "${field.key}"`;
  const { source } = field;
  const spanName = 'span' in source ? source.span : null;
  if (spanName !== null) {
    if (!spanName.trim()) {
      return `${name} needs a span name.`;
    }
    if (spanName === '$self' && grain.kind !== 'child') {
      return `${name} reads $self, which only exists in child grain.`;
    }
  }
  switch (source.kind) {
    case 'builtin':
      if (!Object.hasOwn(BUILTIN_TYPES, source.field)) {
        return `${name} reads an unknown built-in field.`;
      }
      if (!BUILTIN_TYPES[source.field].includes(field.type)) {
        return `${name} can't be a ${field.type}: ${source.field} is a ${BUILTIN_TYPES[source.field][0]}.`;
      }
      return null;
    case 'metadata':
      return source.key.trim() && source.key.length <= 64
        ? null
        : `${name} needs a metadata key of up to 64 characters.`;
    case 'json':
      return POINTER.test(source.path)
        ? null
        : `${name}'s path must be a JSON pointer, like /annualCost.`;
    case 'table':
      if (source.section !== undefined && !source.section.trim()) {
        return `${name} needs a section title, or none.`;
      }
      if ('index' in source.row) {
        return Number.isInteger(source.row.index) && source.row.index >= 0
          ? null
          : `${name}'s row index must be 0 or more.`;
      }
      return source.row.label.trim() ? null : `${name} needs a row label.`;
    case 'span_name':
      if (source.pattern === undefined) {
        return null;
      }
      if (source.pattern.length > 200) {
        return `${name}'s pattern is too long.`;
      }
      try {
        new RegExp(source.pattern);
      } catch {
        return `${name}'s pattern isn't a valid regular expression.`;
      }
      return patternProblem(name, source.pattern);
    case 'calculation':
      for (const [what, key] of [
        ['calculation', source.calculation],
        ['line', source.line],
        ['input', source.input]
      ] as const) {
        if (key !== undefined && !KEY.test(key)) {
          return `${name}'s ${what} key must be lower-case letters, digits and _, starting with a letter.`;
        }
      }
      if (source.line !== undefined && source.input !== undefined) {
        return `${name} reads a line or an input, not both.`;
      }
      if (
        source.value !== undefined &&
        !(CALCULATION_VALUES as readonly string[]).includes(source.value)
      ) {
        return `${name} reads an unknown calculation value.`;
      }
      if (
        source.input !== undefined &&
        source.value !== undefined &&
        source.value !== 'value'
      ) {
        return `${name} reads an input, which only has a value.`;
      }
      return null;
  }
}

function patternProblem(name: string, pattern: string): string | null {
  const risk = patternRisk(pattern);
  return risk ? `${name}'s pattern ${risk}` : null;
}

// Caps matching cost together with patternRisk's limits.
const PATTERN_INPUT = 256;
const MAX_UNBOUNDED = 3;

// Why a pattern could backtrack catastrophically (null when safe), so one field
// can't stall the shared roll-up. Refuses nested repeats ("(a+)+", "(a|aa)*"),
// backreferences, lookarounds, and more than three unbounded repeats.
export function patternRisk(pattern: string): string | null {
  type Group = { repeats: boolean; alternates: boolean };
  const stack: Group[] = [{ repeats: false, alternates: false }];
  let unbounded = 0;
  let last: Group | 'atom' | null = null;
  for (let i = 0; i < pattern.length; i++) {
    const c = pattern[i];
    if (c === '\\') {
      const next = pattern[i + 1] ?? '';
      if (/[1-9]/.test(next) || next === 'k') {
        return "can't refer back to a group.";
      }
      i++;
      last = 'atom';
      continue;
    }
    if (c === '[') {
      i++;
      if (pattern[i] === '^') {
        i++;
      }
      if (pattern[i] === ']') {
        i++;
      }
      while (i < pattern.length && pattern[i] !== ']') {
        if (pattern[i] === '\\') {
          i++;
        }
        i++;
      }
      last = 'atom';
      continue;
    }
    if (c === '(') {
      if (pattern[i + 1] === '?') {
        const kind = pattern.slice(i + 2, i + 4);
        if (
          kind[0] === '=' ||
          kind[0] === '!' ||
          kind === '<=' ||
          kind === '<!'
        ) {
          return "can't look ahead or behind.";
        }
      }
      stack.push({ repeats: false, alternates: false });
      last = null;
      continue;
    }
    if (c === ')') {
      const group = stack.pop();
      if (!group || stack.length === 0) {
        return "has a bracket that doesn't match.";
      }
      const parent = stack[stack.length - 1];
      parent.repeats ||= group.repeats;
      last = group;
      continue;
    }
    if (c === '|') {
      stack[stack.length - 1].alternates = true;
      last = null;
      continue;
    }
    const bounds =
      c === '{' ? /^\{(\d+)(,(\d*))?\}/.exec(pattern.slice(i)) : null;
    if (c === '*' || c === '+' || c === '?' || bounds) {
      const repeats =
        c === '*' ||
        c === '+' ||
        (bounds !== null &&
          (bounds[2] === undefined
            ? Number(bounds[1]) > 1
            : bounds[3] === '' || Number(bounds[3]) > 1));
      const isUnbounded =
        c === '*' || c === '+' || (bounds !== null && bounds[3] === '');
      if (bounds) {
        i += bounds[0].length - 1;
      }
      if (pattern[i + 1] === '?') {
        i++;
      }
      if (repeats && last !== null && last !== 'atom') {
        if (last.repeats || last.alternates) {
          return 'repeats a group that repeats or has alternatives, which can take too long to match.';
        }
      }
      if (repeats) {
        stack[stack.length - 1].repeats = true;
      }
      if (isUnbounded && ++unbounded > MAX_UNBOUNDED) {
        return `has more than ${MAX_UNBOUNDED} open-ended repeats ("*", "+"), which can take too long to match.`;
      }
      last = null;
      continue;
    }
    last = 'atom';
  }
  return null;
}

// Null for a pattern patternRisk refuses (saved before the check); such a field
// reads as missing.
const compiledPatterns = new Map<string, RegExp | null>();
function compiledPattern(pattern: string): RegExp | null {
  if (!compiledPatterns.has(pattern)) {
    let compiled: RegExp | null;
    try {
      compiled = patternRisk(pattern) ? null : new RegExp(pattern);
    } catch {
      compiled = null;
    }
    compiledPatterns.set(pattern, compiled);
  }
  return compiledPatterns.get(pattern)!;
}

export function recordSetProblems(definition: RecordSetDefinition): string[] {
  const problems: string[] = [];
  const { fields, grain } = definition;
  if (!RECORD_SET_RETENTIONS.includes(definition.retention)) {
    problems.push('Retention must be 30d, 90d, 1y or 2y.');
  }
  if (grain.kind === 'child' && !grain.groupSpan.trim()) {
    problems.push('Child grain needs the name of the group span.');
  }
  if (fields.length === 0) {
    problems.push('A record set needs at least one field.');
  }
  if (fields.length > RECORD_LIMITS.fieldsPerRecordSet) {
    problems.push(
      `A record set can have at most ${RECORD_LIMITS.fieldsPerRecordSet} fields.`
    );
  }
  const indexed = fields.filter(isIndexed).length;
  if (indexed > RECORD_LIMITS.indexedFieldsPerRecordSet) {
    problems.push(
      `At most ${RECORD_LIMITS.indexedFieldsPerRecordSet} fields can be IDs or sortable, so sorting and lookups stay fast.`
    );
  }
  const seen = new Set<string>();
  for (const field of fields) {
    const name = `Field "${field.key}"`;
    if (!KEY.test(field.key)) {
      problems.push(
        `${name}: keys are lowercase letters, digits and underscores, starting with a letter.`
      );
    } else if ((RESERVED_FIELD_KEYS as readonly string[]).includes(field.key)) {
      problems.push(
        `${name}: "${field.key}" is reserved for the record's own column.`
      );
    }
    if (seen.has(field.key)) {
      problems.push(`${name} appears more than once.`);
    }
    seen.add(field.key);
    if (!field.label.trim() || field.label.length > 100) {
      problems.push(`${name} needs a label of up to 100 characters.`);
    }
    if (field.description.length > 500) {
      problems.push(`${name}'s description is over 500 characters.`);
    }
    if (!FIELD_TYPES.includes(field.type)) {
      problems.push(`${name} has an unknown type.`);
    }
    if (field.places !== undefined) {
      if (!NUMERIC_TYPES.has(field.type)) {
        problems.push(
          `${name}: only numbers, money and percentages can be rounded.`
        );
      } else if (
        !Number.isInteger(field.places) ||
        field.places < 0 ||
        field.places > MAX_PLACES
      ) {
        problems.push(
          `${name}: decimal places must be a whole number from 0 to ${MAX_PLACES}.`
        );
      }
    }
    const problem = sourceProblem(field, grain);
    if (problem) {
      problems.push(problem);
    }
  }
  return problems;
}

// Whether a save needs re-extraction. Labels, descriptions, groups, allowlists
// and sortable are read live.
export function changesExtraction(
  before: RecordSetDefinition,
  after: RecordSetDefinition
): boolean {
  // Ignore key order (jsonb reorders) and column order (records hold values by
  // key).
  const extracted = (d: RecordSetDefinition) =>
    canonicalJson({
      scope: d.scope,
      grain: d.grain,
      fields: d.fields
        .map((f) => ({
          key: f.key,
          type: f.type,
          required: f.required ?? false,
          places: f.places ?? null,
          source: f.source
        }))
        .sort((a, b) => (a.key < b.key ? -1 : a.key > b.key ? 1 : 0))
    });
  return extracted(before) !== extracted(after);
}

// Ignores key order, which jsonb doesn't preserve.
export function sameDefinition(
  a: RecordSetDefinition,
  b: RecordSetDefinition
): boolean {
  return canonicalJson(a) === canonicalJson(b);
}

// --- Partitions ---

const PARTITION = /^trace_records_\d{4}_\d{2}$/;

function monthStart(date: string): string {
  return `${date.slice(0, 7)}-01`;
}

function nextMonth(month: string): string {
  const [y, m] = month.split('-').map(Number);
  return m === 12
    ? `${y + 1}-01-01`
    : `${y}-${String(m + 1).padStart(2, '0')}-01`;
}

export function partitionName(month: string): string {
  return `trace_records_${month.slice(0, 4)}_${month.slice(5, 7)}`;
}

// Idempotent. Run outside the roll-up's transaction, since creating a partition
// locks the parent.
export async function ensureRecordPartitions(
  db: Db,
  from: string,
  to: string
): Promise<void> {
  for (let month = monthStart(from); month <= to; month = nextMonth(month)) {
    const name = partitionName(month);
    const end = nextMonth(month);
    if (!PARTITION.test(name) || !/^\d{4}-\d{2}-01$/.test(end)) {
      throw new Error(`Bad partition ${name}`);
    }
    // DDL takes no parameters; both bounds are validated above.
    await db.execute(sql`
      CREATE TABLE IF NOT EXISTS ${sql.identifier(name)}
      PARTITION OF ${traceRecords}
      FOR VALUES FROM (${sql.raw(`'${month}'`)}) TO (${sql.raw(`'${end}'`)})
    `);
  }
}

export async function dropRecordPartitionsBefore(
  db: Db,
  before: string
): Promise<string[]> {
  const dropped: string[] = [];
  for (const name of await recordPartitions(db)) {
    if (nextMonth(partitionMonth(name)) <= before) {
      await db.execute(sql`DROP TABLE IF EXISTS ${sql.identifier(name)}`);
      dropped.push(name);
    }
  }
  return dropped;
}

// Batched by ctid per partition: shortening a retention can make years of
// records due at once. Stops at `until`; the next run carries on.
export async function purgeExpiredRecords(
  db: Db,
  until: Date,
  batch = 10_000
): Promise<number> {
  const { rows: sets } = await db.execute<{ id: string; cutoff: string }>(sql`
    SELECT ${recordSets.id} AS id, to_char((now() - ${retentionInterval(recordSets.retention)})::date, 'YYYY-MM-DD') AS cutoff
    FROM ${recordSets}
    WHERE ${recordSets.dateDeleted} IS NULL
      AND ${retentionInterval(recordSets.retention)} IS NOT NULL
  `);
  const partitions = await recordPartitions(db);
  let deleted = 0;
  for (const set of sets) {
    for (const name of partitions) {
      if (partitionMonth(name) >= set.cutoff) {
        continue;
      }
      deleted += await deleteInBatches(
        db,
        name,
        sql`${sql.identifier('record_set')} = ${set.id} AND ${sql.identifier('date')} < ${set.cutoff}::date`,
        until,
        batch
      );
      if (new Date() >= until) {
        return deleted;
      }
    }
  }
  return deleted;
}

function partitionMonth(name: string): string {
  return `${name.slice(14, 18)}-${name.slice(19, 21)}-01`;
}

async function recordPartitions(db: Db): Promise<string[]> {
  const { rows } = await db.execute<{ name: string }>(sql`
    SELECT c.relname AS name
    FROM pg_inherits i
    JOIN pg_class c ON c.oid = i.inhrelid
    WHERE i.inhparent = 'trace_records'::regclass
    ORDER BY 1
  `);
  return rows.map((r) => r.name).filter((name) => PARTITION.test(name));
}

// ctid is unique within a partition.
async function deleteInBatches(
  db: Db,
  partitionName: string,
  where: SQL,
  until: Date,
  batch: number,
  onBatch?: (deleted: number) => void
): Promise<number> {
  const partition = sql.identifier(partitionName);
  let deleted = 0;
  while (new Date() < until) {
    const result = await db.execute(sql`
      DELETE FROM ${partition}
      WHERE ctid = ANY(ARRAY(
        SELECT ctid FROM ${partition} WHERE ${where} LIMIT ${batch}
      ))
    `);
    const n = result.rowCount ?? 0;
    deleted += n;
    onBatch?.(n);
    if (n < batch) {
      break;
    }
  }
  return deleted;
}

// Sets are left for an hour after deletion: a roll-up that loaded one just
// before may still be writing its records and would fail on the foreign key.
// Stops at `until`; the next run carries on.
export async function purgeDeletedRecordSets(
  db: Db,
  until: Date,
  batch = 10_000
): Promise<{ records: number; sets: number }> {
  const deleted = await db
    .select({ id: recordSets.id })
    .from(recordSets)
    .where(lt(recordSets.dateDeleted, sql`now() - interval '1 hour'`));
  if (deleted.length === 0) {
    return { records: 0, sets: 0 };
  }
  const partitions = await recordPartitions(db);
  let records = 0;
  let sets = 0;
  for (const { id } of deleted) {
    for (const name of partitions) {
      records += await deleteInBatches(
        db,
        name,
        sql`${sql.identifier('record_set')} = ${id}`,
        until,
        batch
      );
      if (new Date() >= until) {
        return { records, sets };
      }
    }
    await db.delete(recordSets).where(eq(recordSets.id, id));
    sets++;
  }
  return { records, sets };
}

// `onBatch` hears of each batch as it commits, so a failure part-way still
// accounts for earlier batches.
export async function deleteEnvironmentRecords(
  db: Db,
  input: { project: string; environment: string; cutoff: Date },
  until: Date,
  batch = 10_000,
  onBatch?: (deleted: number) => void
): Promise<{ deleted: number; done: boolean }> {
  // A record's date is its trace's local day, which ahead of UTC can be after
  // the cutoff's UTC date.
  const lastDay = new Date(input.cutoff.getTime() + 2 * 86_400_000)
    .toISOString()
    .slice(0, 10);
  let deleted = 0;
  for (const name of await recordPartitions(db)) {
    if (new Date() >= until) {
      return { deleted, done: false };
    }
    if (partitionMonth(name) > lastDay) {
      continue;
    }
    deleted += await deleteInBatches(
      db,
      name,
      sql`${sql.identifier('project')} = ${input.project}
        AND ${sql.identifier('environment')} = ${input.environment}
        AND ${sql.identifier('date_created')} <= ${input.cutoff.toISOString()}::timestamptz`,
      until,
      batch,
      onBatch
    );
  }
  return { deleted, done: new Date() < until };
}

// --- Loading record sets ---

// Once a project stops keeping records, extraction and archiving stop; existing
// records stay until their retention.
export function projectKeepsRecords(project: SQL): SQL {
  return sql`(
    EXISTS (
      SELECT 1 FROM ${recordSets}
      WHERE ${recordSets.project} = ${project}
        AND ${recordSets.dateDeleted} IS NULL
    )
    AND EXISTS (
      SELECT 1 FROM ${projects}
      WHERE ${projects.id} = ${project}
        AND ${teamHasFeature(projects.team, 'auditRecords')}
    )
  )`;
}

export async function activeRecordSets(
  db: Db,
  projectId: string
): Promise<LoadedRecordSet[]> {
  const { rows } = await db.execute<{ yes: boolean }>(
    sql`SELECT ${projectKeepsRecords(sql`${projectId}::uuid`)} AS yes`
  );
  return rows[0]?.yes ? loadRecordSets(db, projectId) : [];
}

export type LoadedRecordSet = {
  id: string;
  project: string;
  name: string;
  version: number;
  definition: RecordSetDefinition;
  dateCreated: Date;
};

export async function loadRecordSets(
  db: Db,
  projectId: string
): Promise<LoadedRecordSet[]> {
  const rows = await db
    .select({
      id: recordSets.id,
      project: recordSets.project,
      name: recordSets.name,
      version: recordSets.currentVersion,
      definition: recordSetVersions.definition,
      dateCreated: recordSets.dateCreated
    })
    .from(recordSets)
    .innerJoin(
      recordSetVersions,
      and(
        eq(recordSetVersions.recordSet, recordSets.id),
        eq(recordSetVersions.version, recordSets.currentVersion)
      )
    )
    .where(
      and(eq(recordSets.project, projectId), isNull(recordSets.dateDeleted))
    )
    .orderBy(asc(recordSets.dateCreated), asc(recordSets.id));
  return rows.map((r) => ({
    ...r,
    definition: r.definition as RecordSetDefinition
  }));
}

// --- Extraction ---

export function scopeCondition(
  scope: RecordScopeFilter[],
  columns: { name: SQL | AnyPgColumn; environment: SQL | AnyPgColumn } = traces
): SQL | undefined {
  if (scope.length === 0) {
    return undefined;
  }
  return and(
    ...scope.map((f) => {
      if (f.field === 'environment') {
        return sql`${columns.environment} = ${f.value}`;
      }
      return f.op === 'is'
        ? sql`${columns.name} = ${f.value}`
        : sql`${columns.name} ILIKE ${`%${f.value.replace(/[\\%_]/g, '\\$&')}%`}`;
    })
  );
}

export type RecordAlert = {
  status: 'error' | 'warn';
  reason: string;
  public: boolean;
};

export type ExtractedRecord = {
  project: string;
  recordSet: string;
  recordSetVersion: number;
  trace: string;
  childOrder: number | null;
  // From 1; null like childOrder.
  item: number | null;
  date: string;
  dateCreated: Date;
  name: string;
  environment: string | null;
  status: 'error' | 'warn' | null;
  metadata: unknown;
  values: Record<string, RecordValue>;
  problems: Record<string, ValueProblem> | null;
  alerts: RecordAlert[] | null;
  privateFields: string[];
  childPublic: boolean;
};

type TraceRow = {
  id: string;
  name: string;
  environment: string | null;
  metadata: unknown;
  durationMs: number | null;
  dateCreated: Date;
};

type SpanRow = {
  trace: string;
  order: number;
  parentOrder: number | null;
  type: string;
  name: string;
  public: boolean;
  alerts: unknown;
  durationMs: number | null;
};

type SpanContent = { input: unknown; output: unknown };

const BATCH = 500;

// `from` may be later than the day's start: each trace belongs only to its
// earliest day, which can overlap under a previous timezone.
export type ExtractionDay = {
  project: string;
  date: string;
  from: Date;
  to: Date;
  timezone: string;
};

class TraceSpans {
  readonly byOrder = new Map<number, SpanRow>();
  readonly children = new Map<number, SpanRow[]>();
  readonly visible: Set<number>;
  // [null] for trace grain or a trace with no such children: one record either
  // way.
  readonly rows: (SpanRow | null)[];
  // Spans outside every record row's subtree. Never another item's, so one item
  // can't take a sibling's value.
  private readonly shared: SpanRow[];

  constructor(
    readonly spans: SpanRow[],
    grain: RecordSetDefinition['grain']
  ) {
    for (const span of spans) {
      this.byOrder.set(span.order, span);
      if (span.parentOrder !== null) {
        const siblings = this.children.get(span.parentOrder) ?? [];
        siblings.push(span);
        this.children.set(span.parentOrder, siblings);
      }
    }
    this.visible = visibleSpanOrders(spans);
    const children =
      grain.kind === 'trace'
        ? []
        : spans
            .filter((s) => s.name === grain.groupSpan)
            .flatMap((group) => this.children.get(group.order) ?? [])
            .sort((a, b) => a.order - b.order);
    this.rows = children.length > 0 ? children : [null];
    const inRows = new Set(
      children.flatMap((row) => this.subtree(row.order)).map((s) => s.order)
    );
    this.shared = spans.filter((s) => !inRows.has(s.order));
  }

  // Cached: building these per lookup made extraction quadratic. Callers
  // mustn't mutate them.
  private readonly subtrees = new Map<number, SpanRow[]>();
  private readonly subtreeNames = new Map<number, Map<string, SpanRow[]>>();
  private sharedNames: Map<string, SpanRow[]> | null = null;

  subtree(order: number): SpanRow[] {
    const cached = this.subtrees.get(order);
    if (cached) {
      return cached;
    }
    const result: SpanRow[] = [];
    const stack = [order];
    while (stack.length > 0) {
      const next = this.byOrder.get(stack.pop()!);
      if (!next) {
        continue;
      }
      result.push(next);
      for (const child of this.children.get(next.order) ?? []) {
        stack.push(child.order);
      }
    }
    this.subtrees.set(order, result);
    return result;
  }

  // Within record row `rowOrder`, else outside every record row.
  named(name: string, rowOrder: number | null): SpanRow[] {
    if (rowOrder !== null) {
      let names = this.subtreeNames.get(rowOrder);
      if (!names) {
        names = byName(this.subtree(rowOrder));
        this.subtreeNames.set(rowOrder, names);
      }
      const local = names.get(name);
      if (local) {
        return local;
      }
    }
    this.sharedNames ??= byName(this.shared);
    return this.sharedNames.get(name) ?? [];
  }
}

function byName(list: SpanRow[]): Map<string, SpanRow[]> {
  const names = new Map<string, SpanRow[]>();
  for (const span of list) {
    const group = names.get(span.name);
    if (group) {
      group.push(span);
    } else {
      names.set(span.name, [span]);
    }
  }
  for (const group of names.values()) {
    group.sort((a, b) => a.order - b.order);
  }
  return names;
}

export function readPointer(value: unknown, pointer: string): unknown {
  let current = value;
  for (const part of pointer.split('/').slice(1)) {
    const key = part.replace(/~1/g, '/').replace(/~0/g, '~');
    if (Array.isArray(current) && /^\d+$/.test(key)) {
      current = current[Number(key)];
    } else if (current && typeof current === 'object') {
      current = Object.hasOwn(current, key)
        ? (current as Record<string, unknown>)[key]
        : undefined;
    } else {
      return undefined;
    }
  }
  return current;
}

function columnLabel(column: unknown): string | null {
  if (typeof column === 'string') {
    return column;
  }
  if (column && typeof column === 'object' && 'label' in column) {
    return String((column as { label: unknown }).label);
  }
  return null;
}

function isWrappedCell(cell: unknown): boolean {
  return (
    !!cell &&
    typeof cell === 'object' &&
    ('__cellSpan' in cell || '__cell' in cell)
  );
}

function cellValue(cell: unknown): unknown {
  if (isWrappedCell(cell)) {
    return (cell as { value?: unknown }).value;
  }
  return cell;
}

function cellSpan(cell: unknown): number {
  if (isWrappedCell(cell)) {
    const span = Number((cell as { span?: unknown }).span);
    return Number.isInteger(span) && span > 1 ? span : 1;
  }
  return 1;
}

// A spanned cell covers the columns after it. -1 when the row is too short.
function cellIndexAt(row: unknown[], column: number): number {
  let start = 0;
  for (let i = 0; i < row.length; i++) {
    start += cellSpan(row[i]);
    if (column < start) {
      return i;
    }
  }
  return -1;
}

function rowLabel(row: unknown): string {
  return Array.isArray(row) ? String(cellValue(row[0]) ?? '').trim() : '';
}

// "Total (incl. GST): $4,080.70" after "Total" is "$4,080.70"; "Refund - $5.00"
// works too. A dash without a following space is a sign and kept.
export function textAfterLabel(text: string, label: string): string {
  const rest = text.slice(label.length);
  const separator = /[:=]/.exec(rest);
  return separator
    ? rest.slice(separator.index + 1).trim()
    : rest.replace(/^\s*[–—-](?=\s)/, '').trim();
}

// Ingest already evaluated the calculations; extraction does no arithmetic.
export function readCalculationValue(
  data: unknown,
  source: Pick<
    Extract<FieldSource, { kind: 'calculation' }>,
    'calculation' | 'line' | 'input' | 'value'
  >
): unknown {
  if (!isCalculationSide(data)) {
    return undefined;
  }
  const index =
    source.calculation === undefined
      ? 0
      : data.calculations.findIndex((c) => c.key === source.calculation);
  const calc = data.calculations[index];
  if (!calc) {
    return undefined;
  }
  if (source.input !== undefined) {
    return (calc.inputs ?? []).find((i) => i.key === source.input)?.value;
  }
  const result = storedResult(data, index);
  const key = source.line ?? result.primary;
  const line = calc.lines.find((l) => l.key === key);
  const outcome = result.lines.find((l) => l.key === key);
  if (!line || !outcome) {
    return undefined;
  }
  return readLineValue(line, outcome, source.value ?? 'value');
}

export function readLineValue(
  line: Line,
  outcome: LineResult,
  value: NonNullable<Extract<FieldSource, { kind: 'calculation' }>['value']>
): unknown {
  switch (value) {
    case 'value':
      return line.value !== undefined && readDecimal(line.value) === null
        ? line.value
        : (outcome.value ?? undefined);
    case 'evaluated':
      return outcome.evaluated ?? undefined;
    case 'difference':
      return outcome.difference;
    case 'quantity':
      return outcome.quantity ?? undefined;
    case 'rate':
      return outcome.rate ?? undefined;
    case 'expected':
      return outcome.expected?.value ?? undefined;
    case 'expected_difference':
      return outcome.expected?.difference ?? undefined;
    case 'check':
      return outcome.status;
  }
}

export type TableCell = { value: unknown; ambiguous: boolean };

// When the row's label cell itself spans the column (a "Total: $4,080.70" row),
// the value is the text after the label. Ambiguous when the section or row
// matched more than one; the first is read.
export function readTableCell(
  data: unknown,
  source: {
    section?: string;
    row: { label: string; match?: 'prefix' } | { index: number };
    column?: string;
  }
): TableCell {
  const none: TableCell = { value: undefined, ambiguous: false };
  if (!data || typeof data !== 'object') {
    return none;
  }
  const table = data as {
    columns?: unknown[];
    rows?: unknown[][];
    sections?: { title?: unknown; rows?: unknown[][] }[];
  };
  let ambiguous = false;
  let rows: unknown[];
  if (source.section !== undefined) {
    const prefix = source.section.trim();
    const sections = (table.sections ?? []).filter(
      (s) => typeof s?.title === 'string' && s.title.trim().startsWith(prefix)
    );
    if (sections.length === 0) {
      return none;
    }
    ambiguous = sections.length > 1;
    rows = sections[0].rows ?? [];
  } else {
    rows = table.sections
      ? table.sections.flatMap((s) => s?.rows ?? [])
      : (table.rows ?? []);
  }
  const columns = (table.columns ?? []).map(columnLabel);
  const column =
    source.column === undefined
      ? 1
      : columns.findIndex((c) => c === source.column);
  if (column < 0) {
    return none;
  }
  const { row } = source;
  let found: unknown;
  if ('index' in row) {
    found = rows[row.index];
  } else {
    const matches = rows.filter((r) =>
      row.match === 'prefix'
        ? rowLabel(r).startsWith(row.label)
        : rowLabel(r) === row.label
    );
    found = matches[0];
    ambiguous ||= matches.length > 1;
  }
  if (!Array.isArray(found)) {
    return { value: undefined, ambiguous };
  }
  const index = cellIndexAt(found, column);
  if (index < 0) {
    return { value: undefined, ambiguous };
  }
  if (index === 0 && column > 0) {
    const text = cellValue(found[0]);
    const after =
      typeof text === 'string' && !('index' in row)
        ? textAfterLabel(text.trim(), row.label)
        : '';
    return { value: after === '' ? undefined : after, ambiguous };
  }
  return { value: cellValue(found[index]), ambiguous };
}

function alertsOf(spanList: SpanRow[], visible: Set<number>): RecordAlert[] {
  const seen = new Map<string, RecordAlert>();
  for (const span of spanList) {
    if (!Array.isArray(span.alerts)) {
      continue;
    }
    for (const alert of span.alerts as {
      status?: unknown;
      label?: unknown;
    }[]) {
      if (alert?.status !== 'error' && alert?.status !== 'warn') {
        continue;
      }
      const reason =
        typeof alert.label === 'string' && alert.label !== ''
          ? alert.label
          : span.name;
      const isPublic = visible.has(span.order);
      const key = `${alert.status}\u0000${reason}`;
      const existing = seen.get(key);
      // Public if any span raising it is.
      if (!existing || (!existing.public && isPublic)) {
        seen.set(key, { status: alert.status, reason, public: isPublic });
      }
    }
  }
  return [...seen.values()].sort((a, b) =>
    a.status !== b.status
      ? a.status < b.status
        ? -1
        : 1
      : a.reason < b.reason
        ? -1
        : a.reason > b.reason
          ? 1
          : 0
  );
}

function statusOf(alerts: RecordAlert[]): 'error' | 'warn' | null {
  if (alerts.some((a) => a.status === 'error')) {
    return 'error';
  }
  return alerts.length > 0 ? 'warn' : null;
}

type Resolved = { raw: unknown; problem?: ValueProblem; private: boolean };

function resolveField(
  field: TrackedField,
  trace: TraceRow,
  traceSpans: TraceSpans,
  child: SpanRow | null,
  content: Map<number, SpanContent>,
  alerts: RecordAlert[]
): Resolved {
  const { source } = field;
  switch (source.kind) {
    case 'builtin':
      switch (source.field) {
        case 'trace_id':
          return { raw: trace.id, private: false };
        case 'workflow':
          return { raw: trace.name, private: false };
        case 'environment':
          return { raw: trace.environment, private: false };
        case 'time':
          return { raw: trace.dateCreated.toISOString(), private: false };
        case 'duration':
          return {
            raw: child ? child.durationMs : trace.durationMs,
            private: false
          };
        case 'status':
          return { raw: statusOf(alerts), private: false };
        case 'alerts':
          // Portal reads rebuild this from the alerts they can see, so it's
          // never withheld whole.
          return {
            raw: alerts.length > 0 ? alerts.map((a) => a.reason) : undefined,
            private: false
          };
      }
      break;
    case 'metadata': {
      const metadata = trace.metadata as Record<string, unknown> | null;
      return {
        raw:
          metadata && Object.hasOwn(metadata, source.key)
            ? metadata[source.key]
            : undefined,
        private: false
      };
    }
    case 'json':
    case 'table':
    case 'span_name':
    case 'calculation': {
      let candidates: SpanRow[];
      if (source.span === '$self') {
        candidates = child ? [child] : [];
      } else {
        candidates = traceSpans.named(source.span, child ? child.order : null);
      }
      if (candidates.length === 0) {
        return { raw: undefined, private: false };
      }
      const span = candidates[0];
      let ambiguous = candidates.length > 1;
      const isPrivate = !traceSpans.visible.has(span.order);
      let raw: unknown;
      if (source.kind === 'span_name') {
        raw = span.name;
        if (source.pattern !== undefined) {
          const match = compiledPattern(source.pattern)?.exec(
            span.name.slice(0, PATTERN_INPUT)
          );
          raw = match ? (match[1] ?? match[0]) : undefined;
        }
      } else {
        const body = content.get(span.order);
        const data = source.from === 'input' ? body?.input : body?.output;
        if (source.kind === 'json') {
          raw = readPointer(data, source.path);
        } else if (source.kind === 'calculation') {
          raw = readCalculationValue(data, source);
        } else {
          const cell = readTableCell(data, source);
          raw = cell.value;
          ambiguous ||= cell.ambiguous;
        }
      }
      return {
        raw,
        private: isPrivate,
        ...(ambiguous && { problem: 'ambiguous' as const })
      };
    }
  }
}

type SpanSides = { input: boolean; output: boolean };

// Only the span sides fields read are fetched; skipping unneeded bodies is most
// of the saving.
function spansToFetch(
  definition: RecordSetDefinition,
  traceSpans: TraceSpans,
  rows: (SpanRow | null)[]
): Map<number, SpanSides> {
  const orders = new Map<number, SpanSides>();
  const want = (order: number, side: 'input' | 'output') => {
    const sides = orders.get(order) ?? { input: false, output: false };
    sides[side] = true;
    orders.set(order, sides);
  };
  for (const field of definition.fields) {
    const { source } = field;
    if (
      source.kind !== 'json' &&
      source.kind !== 'table' &&
      source.kind !== 'calculation'
    ) {
      continue;
    }
    const side = source.from === 'input' ? 'input' : 'output';
    for (const child of rows) {
      if (source.span === '$self') {
        if (child) {
          want(child.order, side);
        }
        continue;
      }
      const span = traceSpans.named(source.span, child ? child.order : null)[0];
      if (span) {
        want(span.order, side);
      }
    }
  }
  return orders;
}

function buildRecord(
  set: Pick<LoadedRecordSet, 'id' | 'project' | 'version' | 'definition'>,
  day: Pick<ExtractionDay, 'date' | 'timezone'>,
  trace: TraceRow,
  traceSpans: TraceSpans,
  child: SpanRow | null,
  item: number | null,
  content: Map<number, SpanContent>
): ExtractedRecord {
  const scopeSpans = child ? traceSpans.subtree(child.order) : traceSpans.spans;
  const alerts = alertsOf(scopeSpans, traceSpans.visible);
  const values: Record<string, RecordValue> = {};
  const problems: Record<string, ValueProblem> = {};
  const privateFields: string[] = [];
  for (const field of set.definition.fields) {
    const resolved = resolveField(
      field,
      trace,
      traceSpans,
      child,
      content,
      alerts
    );
    const converted = convertValue(resolved.raw, field.type, {
      timezone: day.timezone,
      required: field.required,
      places: field.places
    });
    values[field.key] = converted.value;
    const problem = converted.problem ?? resolved.problem;
    if (problem) {
      problems[field.key] = problem;
    }
    if (resolved.private) {
      privateFields.push(field.key);
    }
  }
  return {
    project: set.project,
    recordSet: set.id,
    recordSetVersion: set.version,
    trace: trace.id,
    childOrder: child ? child.order : null,
    item,
    date: day.date,
    dateCreated: trace.dateCreated,
    name: trace.name,
    environment: trace.environment,
    status: statusOf(alerts),
    metadata: trace.metadata ?? null,
    values,
    problems: Object.keys(problems).length > 0 ? problems : null,
    alerts: alerts.length > 0 ? alerts : null,
    privateFields,
    childPublic: child ? traceSpans.visible.has(child.order) : true
  };
}

// Read-only: the caller writes them (roll-up) or shows them (live read).
export async function* extractRecords(
  db: Db,
  set: Pick<LoadedRecordSet, 'id' | 'project' | 'version' | 'definition'>,
  day: ExtractionDay,
  options: { traceIds?: string[] } = {}
): AsyncGenerator<ExtractedRecord[]> {
  let after: string | null = null;
  for (;;) {
    const batch: TraceRow[] = await db
      .select({
        id: traces.id,
        name: traces.name,
        environment: traces.environment,
        metadata: traces.metadata,
        durationMs: traces.durationMs,
        dateCreated: traces.dateCreated
      })
      .from(traces)
      .where(
        and(
          eq(traces.project, day.project),
          gte(traces.dateCreated, day.from),
          lt(traces.dateCreated, day.to),
          scopeCondition(set.definition.scope),
          options.traceIds ? inArray(traces.id, options.traceIds) : undefined,
          after ? gt(traces.id, after) : undefined
        )
      )
      .orderBy(asc(traces.id))
      .limit(BATCH);
    if (batch.length === 0) {
      return;
    }
    after = batch[batch.length - 1].id;

    const ids = batch.map((t) => t.id);
    const spanRows: SpanRow[] = await db
      .select({
        trace: spans.trace,
        order: spans.order,
        parentOrder: spans.parentOrder,
        type: spans.type,
        name: spans.name,
        public: spans.public,
        alerts: spans.alerts,
        durationMs: spans.durationMs
      })
      .from(spans)
      .where(inArray(spans.trace, ids));
    const byTrace = new Map<string, SpanRow[]>();
    for (const span of spanRows) {
      const list = byTrace.get(span.trace) ?? [];
      list.push(span);
      byTrace.set(span.trace, list);
    }

    const plans = batch.map((trace) => {
      const traceSpans = new TraceSpans(
        byTrace.get(trace.id) ?? [],
        set.definition.grain
      );
      const rows = traceSpans.rows;
      return {
        trace,
        traceSpans,
        rows,
        fetch: spansToFetch(set.definition, traceSpans, rows)
      };
    });

    const wanted = plans.flatMap((p) =>
      [...p.fetch].map(([order, sides]) => ({
        trace: p.trace.id,
        order,
        wantInput: sides.input,
        wantOutput: sides.output
      }))
    );
    const contents = new Map<string, Map<number, SpanContent>>();
    if (wanted.length > 0) {
      const { rows } = await db.execute<{
        trace: string;
        order: number;
        input: unknown;
        output: unknown;
      }>(sql`
        -- A side no field reads is left as NULL: CASE never touches it,
        -- so Postgres doesn't read its TOASTed body off disk.
        SELECT s.${sql.identifier(spans.trace.name)} AS trace,
          s.${sql.identifier(spans.order.name)} AS "order",
          CASE WHEN w.want_input
            THEN s.${sql.identifier(spans.input.name)} END AS input,
          CASE WHEN w.want_output
            THEN s.${sql.identifier(spans.output.name)} END AS output
        FROM ${spans} s
        JOIN unnest(
          ${sql.param(wanted.map((w) => w.trace))}::uuid[],
          ${sql.param(wanted.map((w) => w.order))}::int[],
          ${sql.param(wanted.map((w) => w.wantInput))}::boolean[],
          ${sql.param(wanted.map((w) => w.wantOutput))}::boolean[]
        ) AS w(trace, ord, want_input, want_output)
          ON s.${sql.identifier(spans.trace.name)} = w.trace
          AND s.${sql.identifier(spans.order.name)} = w.ord
      `);
      for (const row of rows) {
        const map = contents.get(row.trace) ?? new Map<number, SpanContent>();
        map.set(Number(row.order), {
          input: json(row.input),
          output: json(row.output)
        });
        contents.set(row.trace, map);
      }
    }

    yield plans.flatMap((plan) =>
      plan.rows.map((child, i) =>
        buildRecord(
          set,
          day,
          plan.trace,
          plan.traceSpans,
          child,
          child ? i + 1 : null,
          contents.get(plan.trace.id) ?? new Map()
        )
      )
    );
    if (batch.length < BATCH) {
      return;
    }
  }
}

function json(value: unknown): unknown {
  if (typeof value !== 'string') {
    return value;
  }
  try {
    return JSON.parse(value);
  } catch {
    return value;
  }
}

const INSERT_BATCH = 500;

// Without `upsert`, the caller has already cleared the day.
export async function writeRecords(
  db: Db,
  rows: ExtractedRecord[],
  options: { upsert?: boolean } = {}
): Promise<number> {
  const t = traceRecords;
  for (let i = 0; i < rows.length; i += INSERT_BATCH) {
    const chunk = rows.slice(i, i + INSERT_BATCH).map((r) => ({
      ...r,
      status: r.status,
      metadata: r.metadata as object | null,
      values: r.values,
      problems: r.problems,
      alerts: r.alerts
    }));
    const insert = db.insert(t).values(chunk);
    await (options.upsert
      ? insert.onConflictDoUpdate({
          target: [t.recordSet, t.date, t.trace, t.childOrder],
          set: {
            recordSetVersion: sql`excluded.${sql.identifier(t.recordSetVersion.name)}`,
            item: sql`excluded.${sql.identifier(t.item.name)}`,
            dateCreated: sql`excluded.${sql.identifier(t.dateCreated.name)}`,
            name: sql`excluded.${sql.identifier(t.name.name)}`,
            environment: sql`excluded.${sql.identifier(t.environment.name)}`,
            status: sql`excluded.${sql.identifier(t.status.name)}`,
            metadata: sql`excluded.${sql.identifier(t.metadata.name)}`,
            values: sql`excluded.${sql.identifier(t.values.name)}`,
            problems: sql`excluded.${sql.identifier(t.problems.name)}`,
            alerts: sql`excluded.${sql.identifier(t.alerts.name)}`,
            privateFields: sql`excluded.${sql.identifier(t.privateFields.name)}`,
            childPublic: sql`excluded.${sql.identifier(t.childPublic.name)}`
          }
        })
      : insert);
  }
  return rows.length;
}

// Full extraction replaces the day's records; additive (traces partly purged)
// only upserts surviving traces.
export async function extractDay(
  db: Db,
  set: LoadedRecordSet,
  day: ExtractionDay,
  mode: 'full' | 'additive'
): Promise<number> {
  if (mode === 'full') {
    await db
      .delete(traceRecords)
      .where(
        and(eq(traceRecords.recordSet, set.id), eq(traceRecords.date, day.date))
      );
  }
  let written = 0;
  for await (const batch of extractRecords(db, set, day)) {
    written += await writeRecords(db, batch, { upsert: mode === 'additive' });
  }
  return written;
}

// Numbers as numeric, everything else as text. Only strings are cast, so a
// redaction marker reads as null rather than failing the cast.
export function fieldExpression(
  field: Pick<TrackedField, 'key' | 'type'>,
  values: SQL = sql`${traceRecords.values}`
): SQL {
  const key = sql.raw(quoteLiteral(field.key));
  const text = sql`(${values} ->> ${key})`;
  // Values that don't parse as numbers (e.g. from before a type change, until
  // rebuilt) read as empty rather than failing every sort or filter.
  return NUMERIC_TYPES.has(field.type)
    ? sql`(CASE WHEN jsonb_typeof(${values} -> ${key}) = 'string' AND ${text} ~ '^-?[0-9]+([.][0-9]+)?([eE][-+]?[0-9]+)?$' THEN ${text}::numeric END)`
    : sql`(CASE WHEN jsonb_typeof(${values} -> ${key}) IN ('string', 'number', 'boolean') THEN ${text} END)`;
}

// Keys are validated but escaped anyway. Literals rather than parameters, so
// index and query expressions match exactly and the planner uses the index.
function quoteLiteral(text: string): string {
  return `'${text.replace(/'/g, "''")}'`;
}

// Includes the value kind, so a type change gets a new index. Within Postgres's
// 63 characters; long keys end in a hash so similar prefixes never collide.
export function fieldIndexName(
  recordSetId: string,
  field: Pick<TrackedField, 'key' | 'type'>
): string {
  const kind = NUMERIC_TYPES.has(field.type) ? 'n' : 't';
  const name = `${fieldIndexPrefix(recordSetId)}${kind}_${field.key}`;
  return name.length <= 63
    ? name
    : `${name.slice(0, 54)}_${createHash('sha256').update(field.key).digest('hex').slice(0, 8)}`;
}

function fieldIndexPrefix(recordSetId: string): string {
  return `trace_records_f_${recordSetId.replace(/-/g, '').slice(0, 16)}_`;
}

// Deterministic, so retries reuse it.
function partitionIndexName(parent: string, partition: string): string {
  return `trf_${createHash('sha256').update(parent).digest('hex').slice(0, 16)}_${partition.slice(-7)}`;
}

// Postgres can't build a partitioned index concurrently, so the parent's is
// created ON ONLY, each partition is indexed CONCURRENTLY and attached, and the
// parent becomes valid once all are. An interrupted build is resumed on the
// next run.
export async function syncFieldIndexes(
  db: Db,
  set: { id: string; definition: RecordSetDefinition }
): Promise<void> {
  const wanted = new Map(
    set.definition.fields
      .filter(isIndexed)
      .map((f) => [fieldIndexName(set.id, f), f])
  );
  const { rows } = await db.execute<{ name: string; valid: boolean }>(sql`
    SELECT c.relname AS name, i.indisvalid AS valid
    FROM pg_index i
    JOIN pg_class c ON c.oid = i.indexrelid
    JOIN pg_class t ON t.oid = i.indrelid
    WHERE t.relname = 'trace_records'
      AND c.relname LIKE ${`${fieldIndexPrefix(set.id)}%`}
  `);
  for (const { name } of rows) {
    if (!wanted.has(name)) {
      // Drops the partitions' indexes too.
      await db.execute(sql`DROP INDEX IF EXISTS ${sql.identifier(name)}`);
    }
  }
  const valid = new Set(rows.filter((r) => r.valid).map((r) => r.name));
  for (const [name, field] of wanted) {
    if (valid.has(name)) {
      continue;
    }
    await buildFieldIndex(db, set.id, name, field);
  }
}

async function buildFieldIndex(
  db: Db,
  recordSetId: string,
  name: string,
  field: TrackedField
) {
  const columns = sql`(${sql.identifier('project')}, ${fieldExpression(field, sql`${sql.identifier('values')}`)})`;
  const where = sql`WHERE ${sql.identifier('record_set')} = ${sql.raw(quoteLiteral(recordSetId))}`;
  await db.execute(sql`
    CREATE INDEX IF NOT EXISTS ${sql.identifier(name)}
    ON ONLY ${traceRecords} ${columns} ${where}
  `);
  const { rows: partitions } = await db.execute<{
    partition: string;
    attached: string | null;
  }>(sql`
    SELECT c.relname AS partition, (
      SELECT ci.relname
      FROM pg_inherits ii
      JOIN pg_class ci ON ci.oid = ii.inhrelid
      JOIN pg_index x ON x.indexrelid = ci.oid
      WHERE ii.inhparent = ${name}::regclass AND x.indrelid = c.oid
    ) AS attached
    FROM pg_inherits i
    JOIN pg_class c ON c.oid = i.inhrelid
    WHERE i.inhparent = 'trace_records'::regclass
  `);
  for (const { partition, attached } of partitions) {
    if (attached !== null || !PARTITION.test(partition)) {
      continue;
    }
    const child = partitionIndexName(name, partition);
    // A concurrent build that failed leaves an invalid index behind.
    const { rows: leftover } = await db.execute<{ valid: boolean }>(sql`
      SELECT x.indisvalid AS valid FROM pg_index x
      JOIN pg_class ci ON ci.oid = x.indexrelid
      WHERE ci.relname = ${child}
    `);
    if (leftover.length > 0 && !leftover[0].valid) {
      await db.execute(
        sql`DROP INDEX CONCURRENTLY IF EXISTS ${sql.identifier(child)}`
      );
    }
    await db.execute(sql`
      CREATE INDEX CONCURRENTLY IF NOT EXISTS ${sql.identifier(child)}
      ON ${sql.identifier(partition)} ${columns} ${where}
    `);
    await db.execute(
      sql`ALTER INDEX ${sql.identifier(name)} ATTACH PARTITION ${sql.identifier(child)}`
    );
  }
}

// --- Days and rebuilds ---

// Each trace belongs to its earliest day: overlap with a previous day rolled up
// under another timezone is left to that day.
export async function extractionDay(
  db: Db,
  day: {
    project: string;
    date: string;
    dayStart: Date;
    dayEnd: Date;
    timezone: string;
  }
): Promise<ExtractionDay> {
  const d = projectSummaryDays;
  const [previous] = await db
    .select({
      end: sql<string>`((${d.date} + 1)::timestamp AT TIME ZONE ${d.timezone})`
    })
    .from(d)
    .where(
      and(
        eq(d.project, day.project),
        eq(d.date, sql`${day.date}::date - 1`),
        sql`${d.timezone} IS NOT NULL`,
        sql`${d.dateRolled} IS NOT NULL`
      )
    );
  const previousEnd = previous ? new Date(previous.end) : null;
  return {
    project: day.project,
    date: day.date,
    from:
      previousEnd && previousEnd > day.dayStart ? previousEnd : day.dayStart,
    to: day.dayEnd,
    timezone: day.timezone
  };
}

// Marks a set for a records-only re-extraction over days that may still hold
// traces, after creation or a save that changes extraction. Doesn't flag
// reports as changed, since the data didn't move. Also re-marks those days for
// archiving, as the set may bring already-archived days' traces into scope.
// Returns SQL to execute.
export function markRecordSetChange(recordSetId: string): SQL {
  // A day back for timezone changes, as markPortalChange does.
  const oldest = sql`(
    SELECT min((${traces.dateCreated} AT TIME ZONE ${projects.timezone})::date) - 1
    FROM ${traces}
    JOIN ${projects} ON ${projects.id} = ${traces.project}
    WHERE ${traces.project} = ${recordSets.project}
      AND ${traces.dateExpires} > now()
  )`;
  const d = projectSummaryDays;
  return sql`
    WITH marked AS (
      UPDATE ${recordSets}
      SET ${sql.identifier(recordSets.rebuildAt.name)} = clock_timestamp(),
        ${sql.identifier(recordSets.rebuildFrom.name)} = ${oldest}
      WHERE ${eq(recordSets.id, recordSetId)}
      RETURNING ${recordSets.project} AS project,
        ${recordSets.rebuildFrom} AS rebuild_from
    )
    UPDATE ${d}
    SET ${sql.identifier(d.archivedAt.name)} = NULL
    FROM marked
    WHERE ${d.project} = marked.project
      AND ${d.date} >= marked.rebuild_from
      AND ${d.archivedAt} IS NOT NULL
  `;
}

// Runs under each day's row lock, as a roll-up does. Rests `restRatio` times as
// long as the last day took between days, so the API's reads get the disk back.
export async function runRecordRebuilds(
  db: Db,
  timeLeftMs: () => number,
  stopWithMsLeft: number,
  pacing: {
    restRatio?: number;
    sleep?: (ms: number) => Promise<void>;
  } = {}
): Promise<number> {
  const restRatio = pacing.restRatio ?? 0;
  const sleep =
    pacing.sleep ??
    ((ms: number) => new Promise<void>((r) => setTimeout(r, ms)));
  let lastDayMs: number | null = null;
  const pending = await db
    .select({
      id: recordSets.id,
      // As text: compared back exactly below, and a Date drops
      // clock_timestamp()'s microseconds.
      rebuildAt: sql<string>`${recordSets.rebuildAt}::text`,
      rebuildFrom: recordSets.rebuildFrom,
      project: recordSets.project
    })
    .from(recordSets)
    .where(
      and(
        sql`${recordSets.rebuildAt} IS NOT NULL`,
        isNull(recordSets.dateDeleted),
        projectKeepsRecords(sql`${recordSets.project}`)
      )
    )
    .orderBy(asc(recordSets.rebuildAt));
  let rebuilt = 0;
  for (const item of pending) {
    const sets = await loadRecordSets(db, item.project);
    const set = sets.find((s) => s.id === item.id);
    if (!set) {
      continue;
    }
    const d = projectSummaryDays;
    const days = await db
      .select({
        date: sql<string>`to_char(${d.date}, 'YYYY-MM-DD')`,
        timezone: d.timezone,
        dayStart: sql<string>`(${d.date}::timestamp AT TIME ZONE ${d.timezone})`,
        dayEnd: sql<string>`((${d.date} + 1)::timestamp AT TIME ZONE ${d.timezone})`
      })
      .from(d)
      .where(
        and(
          eq(d.project, item.project),
          sql`${d.dateRolled} IS NOT NULL`,
          sql`${d.timezone} IS NOT NULL`,
          item.rebuildFrom ? gte(d.date, item.rebuildFrom) : undefined
        )
      )
      .orderBy(asc(d.date));
    if (days.length > 0) {
      await ensureRecordPartitions(
        db,
        days[0].date,
        days[days.length - 1].date
      );
    }
    let finished = true;
    for (const day of days) {
      if (lastDayMs !== null) {
        const rest = Math.min(
          lastDayMs * restRatio,
          timeLeftMs() - stopWithMsLeft
        );
        if (rest > 0) {
          await sleep(rest);
        }
      }
      if (timeLeftMs() < stopWithMsLeft) {
        finished = false;
        break;
      }
      const dayStarted = Date.now();
      const current = await db.transaction(async (tx) => {
        // A set changed meanwhile restarts its rebuild next run. Locked so a
        // change can't land mid-day; taken before the day's lock, as nothing
        // locks a day then its set.
        const [still] = await tx
          .select({ id: recordSets.id })
          .from(recordSets)
          .where(
            and(
              eq(recordSets.id, item.id),
              sql`${recordSets.rebuildAt}::text = ${item.rebuildAt}`
            )
          )
          .for('update');
        if (!still) {
          return false;
        }
        const [state] = await tx
          .select({
            purged: sql<boolean>`${d.purgedAt} IS NOT NULL`
          })
          .from(d)
          .where(and(eq(d.project, item.project), eq(d.date, day.date)))
          .for('update');
        const extraction = await extractionDay(tx, {
          project: item.project,
          date: day.date,
          dayStart: new Date(day.dayStart),
          dayEnd: new Date(day.dayEnd),
          timezone: day.timezone!
        });
        await extractDay(
          tx,
          set,
          extraction,
          state?.purged ? 'additive' : 'full'
        );
        // Progress is kept, so an interrupted run resumes here.
        await tx
          .update(recordSets)
          .set({ rebuildFrom: sql`${day.date}::date + 1` })
          .where(
            and(
              eq(recordSets.id, item.id),
              sql`${recordSets.rebuildAt}::text = ${item.rebuildAt}`
            )
          );
        return true;
      });
      if (!current) {
        break;
      }
      rebuilt++;
      lastDayMs = Date.now() - dayStarted;
    }
    if (finished) {
      await db
        .update(recordSets)
        .set({ rebuildAt: null, rebuildFrom: null })
        .where(
          and(
            eq(recordSets.id, item.id),
            sql`${recordSets.rebuildAt}::text = ${item.rebuildAt}`
          )
        );
    } else {
      break;
    }
  }
  return rebuilt;
}

// Older than LOOKBACK_DAYS never will be rolled up.
export async function unrolledDays(
  db: Db,
  projectId: string,
  range: { start: string; end: string } | null,
  lookbackDays: number
): Promise<{ date: string; dayStart: Date; dayEnd: Date; timezone: string }[]> {
  const { rows } = await db.execute<{
    date: string;
    dayStart: string;
    dayEnd: string;
    timezone: string;
  }>(sql`
    WITH p AS (
      SELECT ${projects.timezone} AS tz,
        (now() AT TIME ZONE ${projects.timezone})::date AS today,
        -- date_created has no zone and holds UTC: read as UTC, then
        -- the project's local date (as rollups.ts reads it).
        (${projects.dateCreated} AT TIME ZONE 'UTC' AT TIME ZONE ${projects.timezone})::date AS created
      FROM ${projects} WHERE ${projects.id} = ${projectId}
    )
    SELECT to_char(d::date, 'YYYY-MM-DD') AS date,
      (d::date::timestamp AT TIME ZONE p.tz) AS "dayStart",
      ((d::date + 1)::timestamp AT TIME ZONE p.tz) AS "dayEnd",
      p.tz AS timezone
    FROM p, generate_series(
      greatest(
        p.today - ${lookbackDays}::int,
        p.created,
        ${range ? sql`${range.start}::date` : sql`p.today - ${lookbackDays}::int`}
      ),
      least(p.today, ${range ? sql`${range.end}::date` : sql`p.today`}),
      interval '1 day'
    ) d
    WHERE NOT EXISTS (
      SELECT 1 FROM ${projectSummaryDays} s
      WHERE s.project = ${projectId} AND s.date = d::date
        AND s.date_rolled IS NOT NULL
    )
    ORDER BY d
  `);
  return rows.map((r) => ({
    date: r.date,
    dayStart: new Date(r.dayStart),
    dayEnd: new Date(r.dayEnd),
    timezone: r.timezone
  }));
}

function dayTracesWhere(
  set: Pick<LoadedRecordSet, 'project' | 'definition'>,
  days: Pick<ExtractionDay, 'from' | 'to'>[]
): SQL {
  const scope = scopeCondition(set.definition.scope);
  return sql`${traces.project} = ${set.project}
    AND (${sql.join(
      days.map(
        (d) =>
          sql`(${traces.dateCreated} >= ${d.from} AND ${traces.dateCreated} < ${d.to})`
      ),
      sql` OR `
    )})
    ${scope ? sql`AND ${scope}` : sql``}`;
}

function cappedDayTraces(
  set: Pick<LoadedRecordSet, 'project' | 'definition'>,
  days: Pick<ExtractionDay, 'from' | 'to'>[],
  max: number
): SQL {
  return sql`
    SELECT ${traces.id} AS id FROM ${traces}
    WHERE ${dayTracesWhere(set, days)}
    LIMIT ${max + 1}
  `;
}

// Counts up to max + 1: enough to tell whether reading live is over a cap.
export async function countDayTraces(
  db: Db,
  set: Pick<LoadedRecordSet, 'project' | 'definition'>,
  days: Pick<ExtractionDay, 'from' | 'to'>[],
  max: number
): Promise<number> {
  if (days.length === 0) {
    return 0;
  }
  const { rows } = await db.execute<{ n: number }>(sql`
    SELECT count(*)::int AS n FROM (${cappedDayTraces(set, days, max)}) capped
  `);
  return Number(rows[0]?.n ?? 0);
}

// For a reader extracting only the traces it hasn't seen.
export async function dayTraceIds(
  db: Db,
  set: Pick<LoadedRecordSet, 'project' | 'definition'>,
  days: Pick<ExtractionDay, 'from' | 'to'>[],
  max: number
): Promise<string[]> {
  if (days.length === 0) {
    return [];
  }
  const { rows } = await db.execute<{ id: string }>(
    cappedDayTraces(set, days, max)
  );
  return rows.map((r) => r.id);
}

export async function latestDayTraceIds(
  db: Db,
  set: Pick<LoadedRecordSet, 'project' | 'definition'>,
  days: Pick<ExtractionDay, 'from' | 'to'>[],
  limit: number
): Promise<string[]> {
  if (days.length === 0 || limit <= 0) {
    return [];
  }
  const { rows } = await db.execute<{ id: string }>(sql`
    SELECT ${traces.id} AS id FROM ${traces}
    WHERE ${dayTracesWhere(set, days)}
    ORDER BY ${traces.dateCreated} DESC
    LIMIT ${limit}
  `);
  return rows.map((r) => r.id);
}

export async function liveDays(
  db: Db,
  project: string,
  range: { start: string; end: string } | null,
  lookbackDays: number
): Promise<ExtractionDay[]> {
  return Promise.all(
    (await unrolledDays(db, project, range, lookbackDays)).map((day) =>
      extractionDay(db, { project, ...day })
    )
  );
}

// `days`, when given, are liveDays' result for the range.
export async function liveRecordsFor(
  db: Db,
  set: Pick<LoadedRecordSet, 'id' | 'project' | 'version' | 'definition'>,
  range: { start: string; end: string } | null,
  lookbackDays: number,
  options: { traceIds?: string[]; days?: ExtractionDay[] } = {}
): Promise<ExtractedRecord[]> {
  const days =
    options.days ?? (await liveDays(db, set.project, range, lookbackDays));
  const rows: ExtractedRecord[] = [];
  for (const extraction of days) {
    for await (const batch of extractRecords(db, set, extraction, options)) {
      rows.push(...batch);
    }
  }
  return rows;
}
