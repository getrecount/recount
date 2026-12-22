import {
  isCalculationSide,
  isCurrency,
  lineUnit,
  readDecimal,
  storedResult
} from 'calc';

import type { Span, TraceDetail } from '@/types/trace';
import type {
  CalculationCatalog,
  CatalogExample,
  CatalogPlace,
  FieldSource,
  FieldType,
  RecordGrain,
  RecordSetDefinition,
  TrackedField
} from '@/types/record';

// Click-to-pick for the record set editor. Reads traces the same way
// extraction does (db/src/records.ts).

// Mirror the API's RECORD_LIMITS.fieldsPerRecordSet and VIEW_LIMITS.columns.
export const MAX_FIELDS = 100;
export const MAX_VIEW_COLUMNS = 100;

// Mirrors RESERVED_FIELD_KEYS in db/src/records.ts.
const RESERVED_KEYS = new Set([
  'trace',
  'time',
  'date',
  'workflow',
  'environment',
  'status'
]);

// A unique snake_case key, starting with a letter.
export function fieldKeyFrom(label: string, taken: string[]): string {
  let base = label
    // annualCost -> annual_cost
    .replace(/([a-z0-9])([A-Z])/g, '$1_$2')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, 60);
  if (!/^[a-z]/.test(base)) {
    base = `field_${base}`.replace(/_+$/, '');
  }
  if (RESERVED_KEYS.has(base)) {
    base = `${base}_value`;
  }
  let key = base;
  for (let n = 2; taken.includes(key); n++) {
    key = `${base}_${n}`;
  }
  return key;
}

export function guessType(value: unknown): FieldType {
  if (typeof value === 'boolean') {
    return 'boolean';
  }
  if (typeof value === 'number') {
    return 'number';
  }
  if (typeof value !== 'string') {
    return 'text';
  }
  const text = value.trim();
  if (/^-?\s*[$€£]\s*-?[\d,]+(\.\d+)?$/.test(text)) {
    return 'money';
  }
  if (/^-?[\d,.]+\s*%/.test(text)) {
    return 'percent';
  }
  if (/^-?\d[\d,]*(\.\d+)?$/.test(text)) {
    return 'number';
  }
  if (/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/.test(text)) {
    return 'datetime';
  }
  if (/^\d{4}-\d{2}-\d{2}$/.test(text)) {
    return 'date';
  }
  return 'text';
}

function escapePointer(part: string): string {
  return part.replace(/~/g, '~0').replace(/\//g, '~1');
}

// Scalar values with their JSON pointers, in document order.
export function jsonLeaves(
  value: unknown,
  limit = 300
): { pointer: string; value: unknown }[] {
  const leaves: { pointer: string; value: unknown }[] = [];
  const walk = (node: unknown, pointer: string) => {
    if (leaves.length >= limit) {
      return;
    }
    if (Array.isArray(node)) {
      node.forEach((item, i) => walk(item, `${pointer}/${i}`));
    } else if (node && typeof node === 'object') {
      for (const [key, item] of Object.entries(node)) {
        walk(item, `${pointer}/${escapePointer(key)}`);
      }
    } else if (pointer !== '') {
      leaves.push({ pointer, value: node });
    }
  };
  walk(value, '');
  return leaves;
}

export type PickCell = { value: unknown; column: number; span: number };

export type PickSection = { title: string | null; rows: PickCell[][] };

export type PickTable = {
  columns: string[];
  sections: PickSection[];
};

function cellValue(cell: unknown): unknown {
  if (cell && typeof cell === 'object' && '__cellSpan' in cell) {
    return (cell as { value?: unknown }).value;
  }
  return cell;
}

function cellSpan(cell: unknown): number {
  if (cell && typeof cell === 'object' && '__cellSpan' in cell) {
    const span = Number((cell as { span?: unknown }).span);
    return Number.isInteger(span) && span > 1 ? span : 1;
  }
  return 1;
}

function layoutRow(row: unknown): PickCell[] {
  if (!Array.isArray(row)) {
    return [];
  }
  let column = 0;
  return row.map((cell) => {
    const laid = { value: cellValue(cell), column, span: cellSpan(cell) };
    column += laid.span;
    return laid;
  });
}

// Null when the data isn't a table. A table without sections gets one untitled section.
export function tableOf(data: unknown): PickTable | null {
  if (!data || typeof data !== 'object' || Array.isArray(data)) {
    return null;
  }
  const table = data as {
    columns?: unknown[];
    rows?: unknown[][];
    sections?: { title?: unknown; rows?: unknown[][] }[];
  };
  if (!Array.isArray(table.columns) || (!table.rows && !table.sections)) {
    return null;
  }
  const sections = table.sections
    ? table.sections.map((s) => ({
        title:
          typeof s?.title === 'string' && s.title.trim()
            ? s.title.trim()
            : null,
        rows: s?.rows ?? []
      }))
    : [{ title: null, rows: table.rows ?? [] }];
  return {
    columns: table.columns.map((c) =>
      c && typeof c === 'object' && 'label' in c
        ? String((c as { label: unknown }).label)
        : String(c ?? '')
    ),
    sections: sections.map((s) => ({
      title: s.title,
      rows: s.rows.map(layoutRow)
    }))
  };
}

// Read by key, so a field survives a label being reworded.
export type PickCalculationValue = {
  value: unknown;
  read: 'value' | 'quantity' | 'rate';
};

export type PickCalculation = {
  key: string;
  title: string | null;
  inputs: { key: string; label: string; value: unknown }[];
  lines: {
    key: string;
    label: string;
    money: boolean;
    values: PickCalculationValue[];
  }[];
};

export function calculationsOf(data: unknown): PickCalculation[] | null {
  if (!isCalculationSide(data)) {
    return null;
  }
  return data.calculations.map((calc, i) => {
    const result = storedResult(data, i);
    return {
      key: calc.key,
      title: calc.title?.trim() || null,
      inputs: (calc.inputs ?? []).map((input) => ({
        key: input.key,
        label: input.label ?? input.key,
        value: input.value
      })),
      lines: calc.lines.map((line) => {
        const outcome = result.lines.find((l) => l.key === line.key);
        const values: PickCalculationValue[] = [
          {
            read: 'value',
            value:
              line.value !== undefined && readDecimal(line.value) === null
                ? line.value
                : (outcome?.value ?? line.value)
          }
        ];
        if (outcome?.quantity != null) {
          values.push({ read: 'quantity', value: outcome.quantity });
        }
        if (outcome?.rate != null) {
          values.push({ read: 'rate', value: outcome.rate });
        }
        return {
          key: line.key,
          label: line.label ?? line.key,
          money: isCurrency(lineUnit(line, calc)),
          values
        };
      })
    };
  });
}

// Drops bracketed parts containing digits, which vary between runs:
// "Usage tier 1 (first 11 kWh per day)" -> "Usage tier 1".
export function steadyLabel(label: string): string {
  const steady = label
    .replace(/\s*\([^()]*\d[^()]*\)/g, '')
    .replace(/\s+/g, ' ')
    .trim();
  return steady || label.trim();
}

export type CalculationRead = PickCalculationValue['read'];

export function calculationFieldLabel(
  label: string,
  read: CalculationRead
): string {
  const steady = steadyLabel(label);
  return read === 'value' ? steady : `${steady} ${read}`;
}

export function calculationFieldType(
  read: CalculationRead,
  money: boolean,
  value: unknown
): FieldType {
  if (read !== 'value') {
    return 'number';
  }
  if (money) {
    return 'money';
  }
  return guessType(value);
}

export type Seen = { count: number; of: number };

export type GridLine = {
  key: string;
  label: string;
  money: boolean;
  // From this item when it has the line, else from a run that did.
  values: PickCalculationValue[];
  here: boolean;
  seen: Seen | null;
  example: CatalogExample | null;
  // usage_2 is a tier of usage.
  tierOf: string | null;
  tiers: string[];
};

export type GridInput = {
  key: string;
  label: string;
  value: unknown;
  here: boolean;
  seen: Seen | null;
  example: CatalogExample | null;
};

export type GridCalculation = {
  key: string;
  title: string | null;
  here: boolean;
  seen: Seen | null;
  example: CatalogExample | null;
  inputs: GridInput[];
  lines: GridLine[];
};

// Inserts each new key after its predecessor, as the API's catalogue orders them.
function mergeOrder(order: string[], keys: string[]) {
  let at = -1;
  for (const key of keys) {
    const found = order.indexOf(key);
    if (found >= 0) {
      at = found;
    } else {
      order.splice(at + 1, 0, key);
      at += 1;
    }
  }
}

const TIER_KEY = /^(.+)_(\d+)$/;

function byKeyOf<T extends { key: string }>(items: T[] | undefined) {
  const map = new Map<string, T>();
  for (const item of items ?? []) {
    if (!map.has(item.key)) {
      map.set(item.key, item);
    }
  }
  return map;
}

// The sample's calculations merged with every key recent runs had there.
export function calculationGrid(
  sample: PickCalculation[] | null,
  place: CatalogPlace | null
): GridCalculation[] {
  const own = byKeyOf(sample ?? []);
  const seen = byKeyOf(place?.calculations);
  const order = (place?.calculations ?? []).map((c) => c.key);
  mergeOrder(order, [...own.keys()]);
  return order.map((key): GridCalculation => {
    const mine = own.get(key);
    const theirs = seen.get(key);
    const inputOrder = (theirs?.inputs ?? []).map((i) => i.key);
    mergeOrder(
      inputOrder,
      (mine?.inputs ?? []).map((i) => i.key)
    );
    const lineOrder = (theirs?.lines ?? []).map((l) => l.key);
    mergeOrder(
      lineOrder,
      (mine?.lines ?? []).map((l) => l.key)
    );
    const of = theirs?.seen ?? 0;
    const myLines = byKeyOf(mine?.lines);
    const theirLines = byKeyOf(theirs?.lines);
    const lines = lineOrder.map((k): GridLine => {
      const a = myLines.get(k);
      const b = theirLines.get(k);
      const values: PickCalculationValue[] = a
        ? a.values
        : [
            { read: 'value', value: b?.value },
            ...(b?.quantity != null
              ? [{ read: 'quantity' as const, value: b.quantity }]
              : []),
            ...(b?.rate != null
              ? [{ read: 'rate' as const, value: b.rate }]
              : [])
          ];
      return {
        key: k,
        label: a?.label ?? b?.label ?? k,
        money: a?.money ?? b?.money ?? false,
        values,
        here: !!a,
        seen: b ? { count: b.seen, of } : null,
        example: b?.example ?? null,
        tierOf: null,
        tiers: []
      };
    });
    const byKey = byKeyOf(lines);
    const tierNumber = new Map<string, number>();
    for (const line of lines) {
      const match = TIER_KEY.exec(line.key);
      const base = match && byKey.get(match[1]);
      if (base) {
        line.tierOf = base.key;
        base.tiers.push(line.key);
        tierNumber.set(line.key, Number(match[2]));
      }
    }
    for (const line of lines) {
      line.tiers.sort((x, y) => tierNumber.get(x)! - tierNumber.get(y)!);
    }
    const myInputs = byKeyOf(mine?.inputs);
    const theirInputs = byKeyOf(theirs?.inputs);
    return {
      key,
      title: mine?.title ?? theirs?.title ?? null,
      here: !!mine,
      seen: theirs && place ? { count: theirs.seen, of: place.seen } : null,
      example: theirs?.example ?? null,
      inputs: inputOrder.map((k): GridInput => {
        const a = myInputs.get(k);
        const b = theirInputs.get(k);
        return {
          key: k,
          label: a?.label ?? b?.label ?? k,
          value: a ? a.value : b?.value,
          here: !!a,
          seen: b ? { count: b.seen, of } : null,
          example: b?.example ?? null
        };
      }),
      lines
    };
  });
}

export function catalogPlace(
  catalog: CalculationCatalog | null | undefined,
  span: string,
  from: 'output' | 'input'
): CatalogPlace | null {
  return (
    catalog?.places.find((p) => p.span === span && p.from === from) ?? null
  );
}

// Skips tiers already kept as fields.
export function tierFields(input: {
  calculation: GridCalculation;
  base: GridLine;
  reads: CalculationRead[];
  span: string;
  from: 'output' | 'input';
  group: TrackedField['group'];
  fields: TrackedField[];
}): TrackedField[] {
  const { calculation, base, span, from, group } = input;
  const taken = input.fields.map((f) => f.key);
  const kept = new Set(input.fields.map((f) => JSON.stringify(f.source)));
  const made: TrackedField[] = [];
  for (const key of base.tiers) {
    const line = calculation.lines.find((l) => l.key === key)!;
    for (const read of input.reads) {
      const source: FieldSource = {
        kind: 'calculation',
        span,
        ...(from === 'input' && { from }),
        calculation: calculation.key,
        line: key,
        ...(read !== 'value' && { value: read })
      };
      if (kept.has(JSON.stringify(source))) {
        continue;
      }
      const value = line.values.find((v) => v.read === read)?.value;
      const field = pickedField({
        label: calculationFieldLabel(line.label, read),
        value,
        source,
        group,
        taken,
        type: calculationFieldType(read, line.money, value)
      });
      taken.push(field.key);
      made.push(field);
    }
  }
  return made;
}

// "Total (incl. GST): $4,080.70" -> "Total (incl. GST)". Null without a ":" or "=".
export function labelPrefix(label: string): string | null {
  const match = /^(.*?\S)\s*[:=]\s*\S/.exec(label.trim());
  return match ? match[1] : null;
}

// Mirrors textAfterLabel in db/src/records.ts.
export function textAfterLabel(text: string, label: string): string {
  const rest = text.slice(label.length);
  const separator = /[:=]/.exec(rest);
  return separator
    ? rest.slice(separator.index + 1).trim()
    : rest.replace(/^\s*[–—-](?=\s)/, '').trim();
}

function rowLabel(row: PickCell[] | undefined): string {
  const first = row?.[0];
  return first && (first.value === null || typeof first.value !== 'object')
    ? String(first.value ?? '').trim()
    : '';
}

type RowMatch = { label: string; match?: 'prefix' };

function matches(row: PickCell[], by: RowMatch): boolean {
  return by.match === 'prefix'
    ? rowLabel(row).startsWith(by.label)
    : rowLabel(row) === by.label;
}

// Uses the section's title when it uniquely names it; otherwise all sections'
// rows as one list.
function rowsFor(
  table: PickTable,
  section: number,
  row: number
): { section?: string; rows: PickCell[][]; row: number } {
  const own = table.sections[section];
  if (table.sections.length > 1 && own?.title) {
    const name = labelPrefix(own.title) ?? own.title;
    const named = table.sections.filter((s) => s.title?.startsWith(name));
    if (named.length === 1) {
      return { section: name, rows: own.rows, row };
    }
  }
  const before = table.sections
    .slice(0, section)
    .reduce((n, s) => n + s.rows.length, 0);
  return {
    rows: table.sections.flatMap((s) => s.rows),
    row: before + row
  };
}

// Match by label (or label prefix) when unique; null means match by position.
function rowMatch(rows: PickCell[][], row: number): RowMatch | null {
  const label = rowLabel(rows[row]);
  if (!label) {
    return null;
  }
  const prefix = labelPrefix(label);
  const by: RowMatch = prefix ? { label: prefix, match: 'prefix' } : { label };
  return rows.filter((r) => matches(r, by)).length === 1 ? by : null;
}

// The second column is the default, so it's left unnamed.
export function tableCellSource(
  span: string,
  from: 'output' | 'input',
  table: PickTable,
  section: number,
  row: number,
  column: number
): FieldSource {
  const found = rowsFor(table, section, row);
  const by = rowMatch(found.rows, found.row);
  return {
    kind: 'table',
    span,
    ...(from === 'input' && { from }),
    ...(found.section !== undefined && { section: found.section }),
    row: by ?? { index: found.row },
    ...(column !== 1 && { column: table.columns[column] })
  };
}

export function rowName(table: PickTable, section: number, row: number) {
  const label = rowLabel(table.sections[section]?.rows[row]);
  return labelPrefix(label) ?? label;
}

// A full-width label cell can hold its value after the label
// ("Total (incl. GST): $4,080.70"). Only when the row matches by prefix.
export function labelCellValue(
  table: PickTable,
  section: number,
  row: number
): string | null {
  const first = table.sections[section]?.rows[row]?.[0];
  if (!first || first.column !== 0 || first.span < 2) {
    return null;
  }
  const found = rowsFor(table, section, row);
  const by = rowMatch(found.rows, found.row);
  if (!by || by.match !== 'prefix') {
    return null;
  }
  const value = textAfterLabel(rowLabel(found.rows[found.row]), by.label);
  return value || null;
}

// Direct children of every group span, as TraceSpans in db/src/records.ts finds them.
export function childSpans(trace: TraceDetail, grain: RecordGrain): Span[] {
  if (grain.kind !== 'child') {
    return [];
  }
  const groups = new Set(
    trace.spans.filter((s) => s.name === grain.groupSpan).map((s) => s.order)
  );
  return trace.spans
    .filter((s) => s.parentOrder !== null && groups.has(s.parentOrder))
    .sort((a, b) => a.order - b.order);
}

export function descendants(trace: TraceDetail, order: number): Span[] {
  const under = new Set([order]);
  const found: Span[] = [];
  // A child's order is always after its parent's.
  for (const span of [...trace.spans].sort((a, b) => a.order - b.order)) {
    if (span.parentOrder !== null && under.has(span.parentOrder)) {
      under.add(span.order);
      found.push(span);
    }
  }
  return found;
}

export function describeSource(source: FieldSource): string {
  const span = (name: string) => (name === '$self' ? 'each item' : `"${name}"`);
  const where = (from?: 'output' | 'input') =>
    from === 'input' ? ' input' : '';
  switch (source.kind) {
    case 'builtin':
      return `Built-in: ${source.field.replace('_', ' ')}`;
    case 'metadata':
      return `Metadata "${source.key}"`;
    case 'json':
      return `${span(source.span)}${where(source.from)} ${source.path}`;
    case 'table': {
      const row =
        'label' in source.row
          ? source.row.match === 'prefix'
            ? `row starting "${source.row.label}"`
            : `row "${source.row.label}"`
          : `row ${source.row.index + 1}`;
      const section = source.section ? `, section "${source.section}"` : '';
      return `${span(source.span)}${where(source.from)} table${section}, ${row}${source.column ? `, column "${source.column}"` : ''}`;
    }
    case 'span_name':
      return `Name of ${span(source.span)}${source.pattern ? ` matching ${source.pattern}` : ''}`;
    case 'calculation': {
      const calc = source.calculation ? ` "${source.calculation}"` : '';
      const part =
        source.input !== undefined
          ? `input "${source.input}"`
          : `${source.line ? `line "${source.line}"` : 'headline line'}${source.value && source.value !== 'value' ? ` ${source.value.replace('_', ' ')}` : ''}`;
      return `${span(source.span)}${where(source.from)} calculation${calc}, ${part}`;
    }
  }
}

export function pickedField(input: {
  label: string;
  value: unknown;
  source: FieldSource;
  group: TrackedField['group'];
  taken: string[];
  // Overrides guessType.
  type?: FieldType;
}): TrackedField {
  const label = input.label.trim().slice(0, 100) || 'Value';
  return {
    key: fieldKeyFrom(label, input.taken),
    label,
    description: '',
    group: input.group,
    type: input.type ?? guessType(input.value),
    source: input.source
  };
}

const FIELD_TYPES: ReadonlySet<string> = new Set([
  'text',
  'id',
  'number',
  'money',
  'percent',
  'date',
  'datetime',
  'boolean'
]);
const SOURCE_KINDS: ReadonlySet<string> = new Set([
  'builtin',
  'metadata',
  'json',
  'table',
  'span_name',
  'calculation'
]);
const RETENTIONS: ReadonlySet<string> = new Set(['30d', '90d', '1y', '2y']);

function isObject(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === 'object' && !Array.isArray(value);
}

// Checks only the shape the editor needs; the API validates the rest.
export function definitionProblem(value: unknown): string | null {
  if (!isObject(value)) {
    return 'The definition must be an object.';
  }
  const { scope, grain, fields, retention } = value;
  if (
    !Array.isArray(scope) ||
    !scope.every((f) => isObject(f) && typeof f.value === 'string')
  ) {
    return '"scope" must be a list of conditions, each with a "value".';
  }
  if (
    !isObject(grain) ||
    !(
      grain.kind === 'trace' ||
      (grain.kind === 'child' && typeof grain.groupSpan === 'string')
    )
  ) {
    return '"grain" must be { "kind": "trace" } or { "kind": "child", "groupSpan": "…" }.';
  }
  if (!Array.isArray(fields)) {
    return '"fields" must be a list.';
  }
  for (const [i, field] of fields.entries()) {
    if (
      !isObject(field) ||
      typeof field.key !== 'string' ||
      typeof field.label !== 'string' ||
      typeof field.description !== 'string' ||
      (field.group !== 'input' && field.group !== 'output') ||
      !FIELD_TYPES.has(field.type as string) ||
      !isObject(field.source) ||
      !SOURCE_KINDS.has(field.source.kind as string)
    ) {
      return `Field ${i + 1} needs a "key", "label", "description", "group" (input or output), a known "type" and a "source".`;
    }
  }
  if (!RETENTIONS.has(retention as string)) {
    return '"retention" must be one of 30d, 90d, 1y or 2y.';
  }
  return null;
}

// How the editor groups columns. Without a sample, output columns are
// assumed to come from each item.
export type ColumnPlace = 'builtin' | 'trace' | 'item';

export const COLUMN_PLACES: { place: ColumnPlace; label: string }[] = [
  { place: 'builtin', label: 'Built in' },
  { place: 'trace', label: 'Trace' },
  { place: 'item', label: 'Each item' }
];

export function columnPlace(
  field: TrackedField,
  grain: RecordGrain,
  sample: TraceDetail | null
): ColumnPlace {
  const { source } = field;
  if (source.kind === 'builtin') {
    return 'builtin';
  }
  if (source.kind === 'metadata' || grain.kind !== 'child') {
    return 'trace';
  }
  if (source.span === '$self') {
    return 'item';
  }
  if (!sample) {
    return field.group === 'output' ? 'item' : 'trace';
  }
  const inItem = childSpans(sample, grain).some((item) =>
    descendants(sample, item.order).some((s) => s.name === source.span)
  );
  return inItem ? 'item' : 'trace';
}

// Built-ins shared by every row from a trace.
const TRACE_BUILTINS = new Set(['trace_id', 'workflow', 'environment', 'time']);

export function sameForEachItem(
  field: TrackedField,
  grain: RecordGrain,
  sample: TraceDetail | null
): boolean {
  if (grain.kind !== 'child') {
    return false;
  }
  const place = columnPlace(field, grain, sample);
  return (
    place === 'trace' ||
    (field.source.kind === 'builtin' && TRACE_BUILTINS.has(field.source.field))
  );
}

// Stable sort by place.
export function inPlaceOrder(
  fields: TrackedField[],
  grain: RecordGrain,
  sample: TraceDetail | null
): TrackedField[] {
  const rank = (f: TrackedField) =>
    COLUMN_PLACES.findIndex((p) => p.place === columnPlace(f, grain, sample));
  return fields
    .map((field, i) => ({ field, i, rank: rank(field) }))
    .sort((a, b) => a.rank - b.rank || a.i - b.i)
    .map((x) => x.field);
}

// JSON with sorted keys, for order-independent comparison.
function canonical(value: unknown): string {
  if (Array.isArray(value)) {
    return `[${value.map(canonical).join(',')}]`;
  }
  if (value && typeof value === 'object') {
    return `{${Object.keys(value)
      .sort()
      .filter((k) => (value as Record<string, unknown>)[k] !== undefined)
      .map(
        (k) =>
          `${JSON.stringify(k)}:${canonical((value as Record<string, unknown>)[k])}`
      )
      .join(',')}}`;
  }
  return JSON.stringify(value);
}

// Whether saving would re-extract past records. Mirrors changesExtraction in
// db/src/records.ts.
export function changesExtraction(
  before: RecordSetDefinition,
  after: RecordSetDefinition
): boolean {
  const extracted = (d: RecordSetDefinition) =>
    canonical({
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

// Best guess from the trace. Columns not read from an item apply to every item.
export function itemHasValue(
  field: TrackedField,
  trace: TraceDetail,
  grain: RecordGrain,
  item: Span
): boolean {
  const { source } = field;
  if (!('span' in source)) {
    return true;
  }
  let span: Span | undefined;
  if (source.span === '$self') {
    span = item;
  } else {
    span = [item, ...descendants(trace, item.order)].find(
      (s) => s.name === source.span
    );
    if (!span) {
      // A span outside every item applies to all of them.
      const inItems = new Set(
        childSpans(trace, grain).flatMap((it) => [
          it.order,
          ...descendants(trace, it.order).map((s) => s.order)
        ])
      );
      return trace.spans.some(
        (s) => s.name === source.span && !inItems.has(s.order)
      );
    }
  }
  if (source.kind === 'span_name' || source.kind === 'table') {
    return true;
  }
  const side = source.from === 'input' ? span.input : span.output;
  if (side === null || side === undefined) {
    return false;
  }
  if (source.kind === 'json') {
    return jsonLeaves(side).some(
      (leaf) =>
        leaf.pointer === source.path ||
        leaf.pointer.startsWith(`${source.path}/`)
    );
  }
  const calculations = calculationsOf(side);
  const calc =
    source.calculation === undefined
      ? calculations?.[0]
      : calculations?.find((c) => c.key === source.calculation);
  if (!calc) {
    return false;
  }
  if (source.input !== undefined) {
    return calc.inputs.some((i) => i.key === source.input);
  }
  return (
    source.line === undefined || calc.lines.some((l) => l.key === source.line)
  );
}
