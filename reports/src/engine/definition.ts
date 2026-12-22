// A report template (report_template_versions.definition). Most blocks read
// the rollups; records blocks read a record set through a view.

import type { View } from 'db';

export type Filter =
  | { field: 'name'; op: 'is' | 'contains'; value: string }
  | { field: 'environment'; op: 'is'; value: string };

// Rates are fractions (0.021 = 2.1%); durations are milliseconds; last_seen
// is a local YYYY-MM-DD date.
export type Aggregate =
  | 'count'
  | 'error_count'
  | 'warn_count'
  | 'successful_count'
  | 'error_rate'
  | 'warn_rate'
  | 'success_rate'
  | 'p50_duration'
  | 'p95_duration'
  | 'avg_duration'
  | 'active_days'
  | 'last_seen'
  | 'active_workflows'
  | 'distinct_error_reasons'
  | 'new_error_reasons';

// In the aggregate's own units (a fraction for rates).
export type Threshold = {
  direction: 'above' | 'below';
  warn?: number;
  critical?: number;
};

export type Series = {
  aggregate: Aggregate;
  label?: string;
  thresholds?: Threshold;
};

export type GroupBy =
  'name' | 'environment' | { time: 'day' | 'week' | 'month' };

export type Query = {
  filters?: Filter[];
  series: Series[];
  groupBy?: GroupBy;
  // number = index into series.
  sort?: { by: number | 'group'; dir: 'asc' | 'desc' };
  // 1-50, default 10. The rest are summarised as "…and N more".
  limit?: number;
  // Default true.
  compare?: boolean;
};

export type Tile = {
  series: Series;
  filters?: Filter[];
  // Default true.
  compare?: boolean;
};

export type Block =
  | { id: string; type: 'cover'; title: string; subtitle?: string }
  | { id: string; type: 'summary'; text: string }
  | { id: string; type: 'needs_attention' }
  | { id: string; type: 'kpis'; title?: string; tiles: Tile[] }
  | {
      id: string;
      type: 'chart';
      title: string;
      kind: 'line' | 'bar';
      query: Query;
    }
  | { id: string; type: 'table'; title: string; query: Query }
  | {
      id: string;
      type: 'exceptions';
      title?: string;
      status: 'error' | 'warn';
      filters?: Filter[];
      // Default 50.
      limit?: number;
      // List every affected run after the report body; default true.
      appendix?: boolean;
    }
  | { id: string; type: 'changes'; title?: string }
  | { id: string; type: 'text'; markdown: string }
  | { id: string; type: 'methodology'; title?: string }
  | { id: string; type: 'data_integrity'; title?: string };

export type ReportRecords = {
  // Unique within the template; names its CSV (<id>.csv).
  id: string;
  title: string;
  // Lead the CSV in this order; every other visible field follows.
  view: View;
  // Number or money fields.
  totals?: string[];
};

// this_week / this_month run to today, so read unrolled days live and aren't final.
export type Period =
  | { kind: 'previous_week' | 'previous_month' }
  | { kind: 'this_week' | 'this_month' }
  | { kind: 'last_n_days'; days: number }
  | { kind: 'custom'; start: string; end: string };

export type TemplateDefinition = {
  // On top of each block's own filters.
  scope: Filter[];
  period: Period;
  blocks: Block[];
  // Needs the auditRecords feature.
  records?: ReportRecords[];
  // Also issue the traces behind every record, kept as long as the report, so
  // it stays checkable after the trace archive expires.
  includeTraces?: boolean;
};

export type ExportDefinition = {
  view: View;
  // Local dates, inclusive.
  range: { start: string; end: string };
  // Set when it was a saved view.
  name?: string;
};

// Clients see these, never the field names.
export const AGGREGATE_LABELS: Record<Aggregate, string> = {
  count: 'Runs',
  error_count: 'Runs that failed',
  warn_count: 'Runs with warnings',
  successful_count: 'Successful runs',
  error_rate: 'Failure rate',
  warn_rate: 'Warning rate',
  success_rate: 'Success rate',
  p50_duration: 'Typical run',
  p95_duration: 'Slowest 5% took over',
  avg_duration: 'Average run',
  active_days: 'Days with runs',
  last_seen: 'Last run',
  active_workflows: 'Active workflows',
  distinct_error_reasons: 'Kinds of error',
  new_error_reasons: 'New errors this period'
};
