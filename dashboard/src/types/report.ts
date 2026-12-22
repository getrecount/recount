import type { FieldType, View } from './record';

// Definition and snapshot shapes mirror reports/src/engine/definition.ts and
// compute.ts; keep them in step.

export type Filter =
  | { field: 'name'; op: 'is' | 'contains'; value: string }
  | { field: 'environment'; op: 'is'; value: string };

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
  sort?: { by: number | 'group'; dir: 'asc' | 'desc' };
  limit?: number;
  compare?: boolean;
};

export type Tile = { series: Series; filters?: Filter[]; compare?: boolean };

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
      limit?: number;
      appendix?: boolean;
    }
  | { id: string; type: 'changes'; title?: string }
  | { id: string; type: 'text'; markdown: string }
  | { id: string; type: 'methodology'; title?: string }
  | { id: string; type: 'data_integrity'; title?: string };

export type Period =
  | { kind: 'previous_week' | 'previous_month' }
  | { kind: 'this_week' | 'this_month' }
  | { kind: 'last_n_days'; days: number }
  | { kind: 'custom'; start: string; end: string };

// A CSV of a view's records over the period. The view's columns come first,
// then every other field.
export type ReportRecords = {
  id: string;
  title: string;
  view: View;
  totals?: string[];
};

export type TemplateDefinition = {
  scope: Filter[];
  period: Period;
  blocks: Block[];
  records?: ReportRecords[];
  // Also issue the traces behind every record.
  includeTraces?: boolean;
};

export type Retention = '90d' | '6m' | '1y' | '2y' | '3y' | '7y' | 'forever';

export type DefaultTemplateKey =
  'monthly_health' | 'exceptions_log' | 'activity_record' | 'team_digest';

export type DefaultTemplate = {
  key: DefaultTemplateKey;
  name: string;
  description: string;
};

export type ReportStatus = 'pending' | 'complete' | 'failed';

export type ReportTemplateSummary = {
  id: string;
  name: string;
  description: string | null;
  portals: ReportPortal[];
  allPortals: boolean;
  scheduled: boolean;
  retention: Retention;
  period: Period;
  dateUpdated: string;
  lastReport: {
    id: string;
    status: ReportStatus;
    attentionCount: number | null;
    dateCreated: string;
  } | null;
};

// Each portal gets its own report; none means team-only. With allPortals,
// `portals` lists the current ones.
export type TemplateAudience = Pick<ReportTemplate, 'portals' | 'allPortals'>;

export type ReportRecipients = {
  portalMembers: boolean;
  // User IDs.
  teamMembers: string[];
};

export type ReportTemplate = {
  id: string;
  name: string;
  description: string | null;
  portals: ReportPortal[];
  allPortals: boolean;
  // Sent when its period ends.
  scheduled: boolean;
  // {} until first chosen.
  recipients: Partial<ReportRecipients>;
  retention: Retention;
  version: number;
  definition: TemplateDefinition;
  dateCreated: string;
  dateUpdated: string;
};

// A new version is saved only when the definition changes.
export type ReportTemplateVersion = {
  version: number;
  current: boolean;
  definition: TemplateDefinition;
  createdByName: string | null;
  dateCreated: string;
  // Includes deleted reports.
  reportCount: number;
};

// Newest first. previousDefinition lets the oldest entry be diffed; next is
// null on the last page.
export type ReportTemplateVersionPage = {
  versions: ReportTemplateVersion[];
  previousDefinition: TemplateDefinition | null;
  next: number | null;
};

export type ReportKind = 'summary' | 'export';

export type IssuedFile = {
  id: string;
  kind: 'csv' | 'manifest' | 'traces';
  block: string | null;
  sha256: string;
  bytes: number;
  rows: number | null;
  available: boolean;
};

export type Report = {
  id: string;
  kind: ReportKind;
  // Null for an export.
  template: string | null;
  templateName: string;
  templateDeleted: boolean;
  templateVersion: number | null;
  portal: string | null;
  portalName: string | null;
  supersedes: string | null;
  status: ReportStatus;
  scheduled: boolean;
  triggeredBy: string | null;
  triggeredByName: string | null;
  // Exports via the Portal API; null once the key is revoked.
  triggeredByApiKeyName: string | null;
  periodStart: string;
  periodEnd: string;
  timezone: string;
  final: boolean;
  // Late data has since changed figures it was generated from.
  dateFiguresChanged: string | null;
  snapshotHash: string | null;
  pdfHash: string | null;
  attentionCount: number | null;
  errorMessage: string | null;
  dateCreated: string;
  dateExpires: string | null;
  dateDeleted: string | null;
  deletedByName: string | null;
};

export type ReportDelivery = {
  email: string;
  name: string | null;
  audience: 'team' | 'portal';
  status: 'pending' | 'sent' | 'failed';
  dateSent: string | null;
};

export type ReportDetail = Report & {
  expired: boolean;
  snapshot: ReportSnapshot | ExportSnapshot | null;
  files: IssuedFile[];
  deliveries: ReportDelivery[];
};

export type ReportPortal = { id: string; name: string };

// Complete, undeleted, and without who generated it.
export type PortalReport = {
  id: string;
  kind: ReportKind;
  templateName: string;
  periodStart: string;
  periodEnd: string;
  timezone: string;
  final: boolean;
  snapshotHash: string | null;
  pdfHash: string | null;
  attentionCount: number | null;
  dateCreated: string;
  dateExpires: string | null;
  expired: boolean;
};

// Exports are listed as soon as requested; summaries only once issued.
export type PortalReportStatus =
  'queued' | 'generating' | 'complete' | 'failed';

export type PortalReportList = {
  // Newest first; replacedBy is a regeneration for the same period.
  reports: (PortalReport & {
    status: PortalReportStatus;
    replacedBy: string | null;
  })[];
  // With none and no reports, the tab stays hidden.
  scopedTemplates: number;
};

export type PortalReportDetail = PortalReport & {
  snapshot: ReportSnapshot | ExportSnapshot | null;
  files: IssuedFile[];
};

// --- Snapshot: the computed results a report is rendered from ---

export type DateRange = { start: string; end: string };

export type ThresholdStatus = 'ok' | 'warn' | 'critical';

export type SeriesValue = {
  aggregate: Aggregate;
  label: string;
  value: number | string | null;
  previous?: number | string | null;
  change: number | null;
  status: ThresholdStatus;
};

export type GroupRow = { key: string; label: string; values: SeriesValue[] };

export type QueryResult =
  | { grouped: false; values: SeriesValue[] }
  | {
      grouped: true;
      groupBy: GroupBy;
      columns: { aggregate: Aggregate; label: string }[];
      rows: GroupRow[];
      more: { groups: number; runs: number; share: number | null } | null;
      hiddenBreaches: GroupRow[];
    };

export type AttentionItem = {
  kind: 'threshold' | 'stopped' | 'volume_drop' | 'new_error';
  severity: 'critical' | 'warn' | 'info';
  title: string;
  detail: string;
};

export type ExceptionCause = {
  reason: string;
  runs: number;
  workflows: string[];
  // ISO instants, shown as local days in the report's timezone.
  firstSeen: string;
  lastSeen: string;
  examples: string[];
  isNew: boolean;
};

export type AffectedRun = {
  trace: string;
  dateCreated: string;
  name: string;
  environment: string | null;
  reasons: string[];
};

export type ChangeItem = {
  kind: 'workflow' | 'environment' | 'error_reason';
  change: 'new' | 'gone';
  name: string;
  detail: string;
  count?: number;
};

export type KpiTile = SeriesValue & { compare: boolean };

export type BlockResult =
  | { id: string; type: 'cover'; title: string; subtitle?: string }
  | { id: string; type: 'summary'; text: string }
  | { id: string; type: 'needs_attention'; items: AttentionItem[] }
  | { id: string; type: 'kpis'; title?: string; tiles: KpiTile[] }
  | {
      id: string;
      type: 'chart';
      title: string;
      kind: 'line' | 'bar';
      result: QueryResult;
    }
  | { id: string; type: 'table'; title: string; result: QueryResult }
  | {
      id: string;
      type: 'exceptions';
      title?: string;
      status: 'error' | 'warn';
      runs: number;
      causes: ExceptionCause[];
      more: { causes: number; runs: number } | null;
      affected: AffectedRun[] | null;
    }
  | { id: string; type: 'changes'; title?: string; items: ChangeItem[] }
  | { id: string; type: 'text'; markdown: string }
  | MethodologyResult
  | DataIntegrityResult;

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
    fields: {
      key: string;
      label: string;
      description: string;
      group: 'input' | 'output';
      type: FieldType;
      source: string;
    }[];
  }[];
};

export type DataIntegrityResult = {
  id: string;
  type: 'data_integrity';
  title?: string;
  sets: {
    id: string;
    name: string;
    records: number;
    traces: number;
    withProblems: number;
    withAlerts: number;
    coverage: { field: string; label: string; supplied: number }[];
    recordsFrom: string | null;
  }[];
  daysStillChanging: number;
  // Null in a portal's report (project-wide figures).
  daysUpdatedLate: number | null;
  ingestFailures: number | null;
  notArchived: number;
};

// Raw name -> client-friendly label.
export type ReportLabels = {
  workflow: Record<string, string>;
  reason: Record<string, string>;
};

export type ReportSnapshot = {
  version: 1;
  period: DateRange & { label: string };
  previousPeriod: DateRange & { label: string };
  hasPrevious: boolean;
  attentionCount: number;
  blocks: BlockResult[];
  records?: RecordsResult[];
  // Absent from reports made before labels existed.
  labels?: ReportLabels;
  totals?: { runs: number; errorRate: number | null };
  // The report whose figures fill the previous period; null (or absent in
  // older reports) when recalculated.
  comparedWith?: { reportId: string } | null;
  files?: {
    kind: IssuedFile['kind'];
    block: string | null;
    sha256: string;
    bytes: number;
    rows?: number;
  }[];
};

export type ExportSnapshot = {
  version: 1;
  kind: 'export';
  name: string | null;
  view: View;
  range: DateRange;
  timezone: string;
  final: boolean;
  recordSet: { id: string; name: string };
  columns: { field: string; label: string; type: FieldType }[];
  total: number;
  traces: number;
  versions: number[];
  live: boolean;
  files: NonNullable<ReportSnapshot['files']>;
};

// --- Labels screen ---

export type LabelKind = keyof ReportLabels;

export type LabelRow = {
  raw: string;
  // In a portal's view, the portal's override.
  label: string | null;
  // Portal view only.
  projectLabel?: string | null;
  // Seen in the last 90 days.
  seen: boolean;
};

export type ReportLabelList = { workflows: LabelRow[]; reasons: LabelRow[] };

export type RetainedReports = {
  count: number;
  keptForever: boolean;
  latestExpiry: string | null;
};

// --- The public verify page ---

export type VerifiedReport = {
  id: string;
  // Local dates in the report's timezone.
  periodStart: string;
  periodEnd: string;
  timezone: string;
  teamName: string;
  dateCreated: string;
  dateExpires: string | null;
  dateDeleted: string | null;
  expired: boolean;
};

export type VerifyResult =
  | { match: false }
  | {
      match: true;
      kind: 'pdf' | 'csv' | 'manifest' | 'traces';
      report: VerifiedReport;
      // Newest first. Two exports of the same view and period can be
      // byte-identical.
      reports: VerifiedReport[];
    };
