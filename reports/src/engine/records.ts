// One pass over a view's records (RecordsAccumulator) gives the counts,
// totals and coverage.

import {
  type CalculationValue,
  type FieldSource,
  type FieldType,
  type RecordRow,
  type RecordSetDefinition,
  type TrackedField
} from 'db';

import { addDecimal, isDecimal } from './csv';

export type RecordsColumn = { field: string; label: string; type: FieldType };

export type RecordsResult = {
  id: string;
  title: string;
  recordSet: { id: string; name: string };
  total: number;
  traces: number;
  totals: { field: string; label: string; type: FieldType; value: string }[];
  file: { sha256: string; rows: number; bytes: number };
  live: boolean;
};

export type MethodologyField = {
  key: string;
  label: string;
  description: string;
  group: 'input' | 'output';
  type: FieldType;
  source: string;
};

export type MethodologyResult = {
  id: string;
  type: 'methodology';
  title?: string;
  sets: {
    id: string;
    name: string;
    record: string;
    scope: string;
    versions: number[];
    fields: MethodologyField[];
  }[];
};

export type IntegritySet = {
  id: string;
  name: string;
  records: number;
  traces: number;
  withProblems: number;
  withAlerts: number;
  coverage: { field: string; label: string; supplied: number }[];
  // Set when the period starts before the first record.
  recordsFrom: string | null;
};

export type DataIntegrityResult = {
  id: string;
  type: 'data_integrity';
  title?: string;
  sets: IntegritySet[];
  daysStillChanging: number;
  // Project-wide, with no way to tell which client they belong to, so a
  // portal's report leaves them out (null).
  daysUpdatedLate: number | null;
  ingestFailures: number | null;
  // Read live, so not archived yet.
  notArchived: number;
};

export type ReportFileRef = {
  kind: 'csv' | 'manifest' | 'traces';
  block: string | null;
  sha256: string;
  bytes: number;
  rows?: number;
};

// --- One pass over a view's records ---

export class RecordsAccumulator {
  total = 0;
  live = false;
  // Until moved into a report's shared set; `traces` counts them either way.
  readonly traceIds = new Set<string>();
  private moved: number | null = null;
  private withProblems = 0;
  private withAlerts = 0;
  private readonly sums = new Map<string, string>();
  private readonly supplied = new Map<string, number>();
  private readonly versions = new Set<number>();

  constructor(
    private readonly totalFields: RecordsColumn[],
    private readonly coverageFields: RecordsColumn[],
    private readonly valueOf: (row: RecordRow, field: string) => unknown
  ) {}

  add(row: RecordRow) {
    if (this.moved !== null) {
      throw new Error('Records read after their runs were moved');
    }
    this.total++;
    this.traceIds.add(row.trace);
    this.versions.add(row.recordSetVersion);
    this.live ||= row.live;
    if (row.problems && Object.keys(row.problems).length > 0) {
      this.withProblems++;
    }
    if (row.alerts && row.alerts.length > 0) {
      this.withAlerts++;
    }
    for (const field of this.totalFields) {
      const value = this.valueOf(row, field.field);
      if (isDecimal(value)) {
        this.sums.set(
          field.field,
          addDecimal(this.sums.get(field.field) ?? '0', value)
        );
      }
    }
    for (const field of this.coverageFields) {
      // A redacted value was supplied, just not kept.
      const value = this.valueOf(row, field.field);
      if (value !== null && value !== undefined) {
        this.supplied.set(
          field.field,
          (this.supplied.get(field.field) ?? 0) + 1
        );
      }
    }
  }

  get traces(): number {
    return this.moved ?? this.traceIds.size;
  }

  // Shared across a report's records so only one copy is held. Reads no more
  // rows after.
  moveTraceIdsInto(into: Set<string>) {
    this.moved = this.traceIds.size;
    for (const id of this.traceIds) {
      into.add(id);
    }
    this.traceIds.clear();
  }

  totals(): RecordsResult['totals'] {
    return this.totalFields.map((f) => ({
      field: f.field,
      label: f.label,
      type: f.type,
      value: this.sums.get(f.field) ?? '0'
    }));
  }

  integrity(): Pick<
    IntegritySet,
    'records' | 'traces' | 'withProblems' | 'withAlerts' | 'coverage'
  > {
    return {
      records: this.total,
      traces: this.traces,
      withProblems: this.withProblems,
      withAlerts: this.withAlerts,
      coverage: this.coverageFields.map((f) => ({
        field: f.field,
        label: f.label,
        supplied: this.supplied.get(f.field) ?? 0
      }))
    };
  }

  definitionVersions(): number[] {
    return [...this.versions].sort((a, b) => a - b);
  }
}

// --- Plain-language descriptions, for the methodology page ---

const BUILTIN_WORDS: Record<string, string> = {
  trace_id: "The run's ID",
  workflow: "The run's workflow",
  environment: "The run's environment",
  time: 'When the run started',
  duration: 'How long it took',
  status: 'Whether it raised an error or warning',
  alerts: 'The errors and warnings it raised'
};

const quote = (text: string) => `“${text}”`;

export function describeSource(source: FieldSource): string {
  switch (source.kind) {
    case 'builtin':
      return BUILTIN_WORDS[source.field] ?? source.field;
    case 'metadata':
      return `Run metadata ${quote(source.key)}`;
    case 'json': {
      const span =
        source.span === '$self'
          ? 'The record’s own step'
          : `Step ${quote(source.span)}`;
      return `${span}, ${source.from === 'input' ? 'input' : 'output'} ${source.path}`;
    }
    case 'table': {
      const span =
        source.span === '$self'
          ? 'The record’s own table'
          : `Table ${quote(source.span)}`;
      const row =
        'label' in source.row
          ? `row ${quote(source.row.label)}`
          : `row ${source.row.index + 1}`;
      return `${span}, ${row}${source.column ? `, column ${quote(source.column)}` : ''}`;
    }
    case 'span_name':
      return source.span === '$self'
        ? 'The name of the record’s own step'
        : `The name of step ${quote(source.span)}`;
    case 'calculation': {
      const span =
        source.span === '$self'
          ? 'The record’s own calculation'
          : `Calculation in ${quote(source.span)}`;
      const which = source.calculation ? ` ${quote(source.calculation)}` : '';
      if (source.input !== undefined) {
        return `${span}${which}, input ${quote(source.input)}`;
      }
      const line = source.line
        ? `line ${quote(source.line)}`
        : 'its headline line';
      const value = CALCULATION_VALUE_WORDS[source.value ?? 'value'];
      return `${span}${which}, ${line}${value ? `, ${value}` : ''}`;
    }
  }
}

const CALCULATION_VALUE_WORDS: Record<CalculationValue, string> = {
  value: '',
  evaluated: 'as Recount worked it out',
  difference: 'the difference between its formula and its stated value',
  quantity: 'its quantity',
  rate: 'its rate',
  expected: 'the figure it’s compared with',
  expected_difference: 'its difference from the figure it’s compared with',
  check: 'whether it passed its check'
};

export function describeRecord(definition: RecordSetDefinition): string {
  return definition.grain.kind === 'trace'
    ? 'One record per run.'
    : `One record per item under ${quote(definition.grain.groupSpan)} in each run, or one for a run with none.`;
}

export function describeRecordScope(definition: RecordSetDefinition): string {
  if (definition.scope.length === 0) {
    return 'Every workflow.';
  }
  return `${definition.scope
    .map((f) =>
      f.field === 'environment'
        ? `the ${f.value} environment`
        : f.op === 'is'
          ? `the ${quote(f.value)} workflow`
          : `workflows named like ${quote(f.value)}`
    )
    .join(' and ')
    .replace(/^./, (c) => c.toUpperCase())}.`;
}

export function methodologyField(field: TrackedField): MethodologyField {
  return {
    key: field.key,
    label: field.label,
    description: field.description,
    group: field.group,
    type: field.type,
    source: describeSource(field.source)
  };
}
