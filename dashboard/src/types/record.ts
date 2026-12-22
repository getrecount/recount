// Shapes from db/src/records.ts and db/src/views.ts.

export type FieldType =
  | 'text'
  | 'id'
  | 'number'
  | 'money'
  | 'percent'
  | 'date'
  | 'datetime'
  | 'boolean';

export type RecordScopeFilter =
  | { field: 'name'; op: 'is' | 'contains'; value: string }
  | { field: 'environment'; op: 'is'; value: string };

export type FieldSource =
  | {
      kind: 'builtin';
      field:
        | 'trace_id'
        | 'workflow'
        | 'environment'
        | 'time'
        | 'duration'
        | 'status'
        | 'alerts';
    }
  | { kind: 'metadata'; key: string }
  | { kind: 'json'; span: string; from?: 'output' | 'input'; path: string }
  | {
      kind: 'table';
      span: string;
      from?: 'output' | 'input';
      section?: string;
      row: { label: string; match?: 'prefix' } | { index: number };
      column?: string;
    }
  | { kind: 'span_name'; span: string; pattern?: string }
  | {
      kind: 'calculation';
      span: string;
      from?: 'output' | 'input';
      calculation?: string;
      line?: string;
      input?: string;
      value?:
        | 'value'
        | 'evaluated'
        | 'difference'
        | 'quantity'
        | 'rate'
        | 'expected'
        | 'expected_difference'
        | 'check';
    };

export type TrackedField = {
  key: string;
  label: string;
  description: string;
  group: 'input' | 'output';
  type: FieldType;
  required?: boolean;
  sortable?: boolean;
  portals?: string[];
  // Decimal places applied at extraction (to the percentage, for percents);
  // exact when absent.
  places?: number;
  source: FieldSource;
};

export type RecordGrain =
  { kind: 'trace' } | { kind: 'child'; groupSpan: string };

export type RecordSetDefinition = {
  scope: RecordScopeFilter[];
  grain: RecordGrain;
  fields: TrackedField[];
  retention: '30d' | '90d' | '1y' | '2y';
};

export type RecordSet = {
  id: string;
  name: string;
  version: number;
  retention: RecordSetDefinition['retention'];
  definition: RecordSetDefinition;
  // Re-extracting after a definition change.
  rebuilding: boolean;
  dateCreated: string;
  dateUpdated: string;
};

export type RecordSetDetail = RecordSet & {
  versions: {
    version: number;
    dateCreated: string;
    createdByName: string | null;
  }[];
};

export type RecordSetPreview = {
  traces: number;
  records: {
    trace: string;
    childOrder: number | null;
    dateCreated: string;
    values: Record<string, unknown>;
    problems: Record<string, string> | null;
    privateFields: string[];
  }[];
  hitRates: { field: string; found: number; of: number }[];
  // Span names it reads that no trace in scope had in the last week.
  unknownSpans: string[];
};

// From api/src/utils/calculationCatalog.ts.
export type CatalogExample = { trace: string; span: number };

export type CatalogInput = {
  key: string;
  label: string;
  seen: number;
  example: CatalogExample;
  value: unknown;
};

export type CatalogLine = {
  key: string;
  label: string;
  money: boolean;
  seen: number;
  example: CatalogExample;
  value: unknown;
  quantity?: unknown;
  rate?: unknown;
};

export type CatalogCalculation = {
  key: string;
  title: string | null;
  seen: number;
  example: CatalogExample;
  inputs: CatalogInput[];
  lines: CatalogLine[];
};

export type CatalogPlace = {
  span: string;
  from: 'output' | 'input';
  seen: number;
  calculations: CatalogCalculation[];
};

export type CalculationCatalog = { traces: number; places: CatalogPlace[] };

// Without source or anything private.
export type VisibleField = {
  key: string;
  label: string;
  description: string;
  group: 'input' | 'output';
  type: FieldType;
  sortable?: boolean;
  places?: number;
};

export type BrowsableRecordSet = {
  id: string;
  name: string;
  grain: RecordGrain;
  fields: VisibleField[];
};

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
  field: string;
  op: RecordFilterOp;
  value?: string | number | string[] | [number, number] | [string, string];
};

export type View = {
  recordSet: string;
  columns: { field: string; label?: string }[];
  filters: RecordFilter[];
  sort: { field: string; dir: 'asc' | 'desc' }[];
};

export type RecordRow = {
  trace: string;
  // With trace, the record's key.
  childOrder: number | null;
  // 1-based; null for a whole run.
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
  // Read live from a day still being collected.
  live: boolean;
};

export type HiddenField = {
  field: string;
  reason: 'removed' | 'restricted' | 'not_sortable';
};

export type RecordPage = {
  // Without the fields in `hidden`.
  view: View;
  hidden: HiddenField[];
  rows: RecordRow[];
  next: string | null;
  // First page only: exact up to 1,000; the cap when capped.
  total?: number;
  totalCapped?: boolean;
  // Unrolled days had too many runs to read live, so only rolled-up records
  // are listed.
  liveOmitted?: boolean;
  // First page of the team's preview: unrolled runs left out (exact up to
  // 1,000), and how many of the newest were sampled (RecordsQuery.sample).
  pending?: number;
  pendingCapped?: boolean;
  sampled?: number;
};

export type IncludedIn = {
  id: string;
  kind: 'summary' | 'export';
  name: string;
  periodStart: string;
  periodEnd: string;
  timezone: string;
  dateCreated: string;
  dateFiguresChanged: string | null;
  pdfHash: string | null;
  csvHashes: string[];
};

export type RecordDetail = {
  recordSet: { id: string; name: string; grain: RecordGrain };
  fields: VisibleField[];
  record: RecordRow;
  trace: { source: 'live' | 'archive'; data: unknown } | null;
  includedIn: IncludedIn[];
};

export type SavedView = {
  id: string;
  owner: string | null;
  shared: boolean;
  recordSet: string;
  name: string;
  view: View;
  dateCreated: string;
  dateUpdated: string;
};
