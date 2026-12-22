// Pure and deterministic: the snapshot is hashed, so the same inputs must
// always produce the same JSON.

import {
  AGGREGATE_LABELS,
  type Aggregate,
  type Block,
  type GroupBy,
  type Query,
  type Series,
  type TemplateDefinition,
  type Threshold
} from './definition';
import {
  describeChange,
  formatCount,
  formatRate,
  formatValue,
  listNames,
  plural,
  relativeChange
} from './format';
import {
  aggregate,
  EMPTY_PERIOD,
  errorReasons,
  filterPeriod,
  groupKey,
  groupPeriod,
  type ExceptionRow,
  type PeriodData
} from './metrics';
import {
  eachDay,
  formatRange,
  monthEnd,
  type DateRange,
  type ResolvedPeriod
} from './periods';
import type {
  DataIntegrityResult,
  MethodologyResult,
  RecordsResult,
  ReportFileRef
} from './records';

export type ThresholdStatus = 'ok' | 'warn' | 'critical';

export type SeriesValue = {
  aggregate: Aggregate;
  label: string;
  value: number | string | null;
  // undefined when comparison is off.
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
      // Rows past the limit that breach a threshold: hidden, but still flagged.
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
  firstSeen: string;
  lastSeen: string;
  // Most recent first.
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
  // Set when this item stands for several changes of the same kind.
  count?: number;
};

// `compare` lets a report without a previous period tell "nothing to compare
// with" from "not compared".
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
      // Runs whose overall status is this block's.
      runs: number;
      causes: ExceptionCause[];
      more: { causes: number; runs: number } | null;
      // Uncapped here; the PDF shows the first 1,000.
      affected: AffectedRun[] | null;
    }
  | { id: string; type: 'changes'; title?: string; items: ChangeItem[] }
  | { id: string; type: 'text'; markdown: string }
  | MethodologyResult
  | DataIntegrityResult;

// Raw value -> client-friendly label. Snapshots keep raw values and record
// the labels they used.
export type ReportLabels = {
  workflow: Record<string, string>;
  reason: Record<string, string>;
};

export const NO_LABELS: ReportLabels = { workflow: {}, reason: {} };

// `labels` is undefined in snapshots from before labels.
export function labelFor(
  labels: ReportLabels | undefined,
  kind: keyof ReportLabels,
  raw: string
): string {
  const named = labels?.[kind];
  return named && Object.hasOwn(named, raw) ? named[raw] : raw;
}

export function changeLabel(
  labels: ReportLabels | undefined,
  item: Pick<ChangeItem, 'kind' | 'name'>
): string {
  switch (item.kind) {
    case 'workflow':
      return labelFor(labels, 'workflow', item.name);
    case 'error_reason':
      return labelFor(labels, 'reason', item.name);
    default:
      return item.name;
  }
}

// Later reports take their previous-period totals from here.
export type ReportTotals = { runs: number; errorRate: number | null };

export type ReportSnapshot = {
  version: 1;
  period: DateRange & { label: string };
  previousPeriod: DateRange & { label: string };
  hasPrevious: boolean;
  attentionCount: number;
  blocks: BlockResult[];
  records?: RecordsResult[];
  labels: ReportLabels;
  totals?: ReportTotals;
  // The report previous-period figures were copied from; null when recalculated.
  comparedWith?: { reportId: string } | null;
  // Every file issued besides the PDF, hashed, so the snapshot hash covers them.
  files?: ReportFileRef[];
};

export type SentReport = { reportId: string; snapshot: ReportSnapshot };

const DEFAULT_TABLE_LIMIT = 10;
const MAX_TABLE_LIMIT = 50;
const DEFAULT_CAUSE_LIMIT = 50;
const VOLUME_DROP = 0.5;

export function thresholdStatus(
  value: number | string | null,
  threshold: Threshold | undefined
): ThresholdStatus {
  if (!threshold || typeof value !== 'number') {
    return 'ok';
  }
  const breaches = (limit: number | undefined) =>
    limit !== undefined &&
    (threshold.direction === 'above' ? value >= limit : value <= limit);
  if (breaches(threshold.critical)) {
    return 'critical';
  }
  if (breaches(threshold.warn)) {
    return 'warn';
  }
  return 'ok';
}

function seriesValue(
  series: Series,
  current: PeriodData,
  previous: PeriodData,
  compare: boolean,
  // null when there's no data before the previous period.
  beforeCurrent: PeriodData | null
): SeriesValue {
  const value =
    beforeCurrent === null && series.aggregate === 'new_error_reasons'
      ? null
      : aggregate(series.aggregate, current, beforeCurrent ?? EMPTY_PERIOD);
  // Never compared: no meaningful previous without the period before that.
  const previousValue =
    !compare || series.aggregate === 'new_error_reasons'
      ? undefined
      : aggregate(series.aggregate, previous);
  return {
    aggregate: series.aggregate,
    label: series.label ?? AGGREGATE_LABELS[series.aggregate],
    value,
    ...(previousValue !== undefined && { previous: previousValue }),
    change:
      typeof value === 'number' && typeof previousValue === 'number'
        ? relativeChange(value, previousValue)
        : null,
    status: thresholdStatus(value, series.thresholds)
  };
}

function groupLabel(
  key: string,
  groupBy: GroupBy,
  labels: ReportLabels
): string {
  if (groupBy === 'environment') {
    return key || '(no environment)';
  }
  if (groupBy === 'name') {
    return labelFor(labels, 'workflow', key);
  }
  switch (groupBy.time) {
    case 'day':
      return formatRange({ start: key, end: key });
    case 'week':
      return `Week of ${formatRange({ start: key, end: key })}`;
    case 'month':
      return formatRange({ start: key, end: monthEnd(key) });
  }
}

// `previous` null means nothing is compared.
export function computeQuery(
  query: Query,
  current: PeriodData,
  previous: PeriodData | null,
  range: DateRange,
  labels: ReportLabels = NO_LABELS
): QueryResult {
  const filters = query.filters ?? [];
  const cur = filterPeriod(current, filters);
  const prev = previous && filterPeriod(previous, filters);
  const compare = (query.compare ?? true) && prev !== null;

  if (!query.groupBy) {
    return {
      grouped: false,
      values: query.series.map((s) =>
        seriesValue(s, cur, prev ?? EMPTY_PERIOD, compare, prev)
      )
    };
  }

  const groupBy = query.groupBy;
  const isTime = typeof groupBy === 'object';
  const curGroups = groupPeriod(cur, groupBy);
  const prevGroups = groupPeriod(prev ?? EMPTY_PERIOD, groupBy);

  // Time buckets include empty ones so charts show gaps as zero.
  const keys = isTime
    ? [
        ...new Set(
          eachDay(range).map((date) =>
            groupKey({ date, name: '', environment: null }, groupBy)
          )
        )
      ]
    : [...curGroups.keys()].filter(
        (key) => aggregate('count', curGroups.get(key)!) !== 0
      );

  let rows: GroupRow[] = keys.map((key) => {
    const group = curGroups.get(key) ?? EMPTY_PERIOD;
    // Time buckets don't line up across periods, so only named groups are compared.
    const groupPrev = prevGroups.get(key) ?? EMPTY_PERIOD;
    return {
      key,
      label: groupLabel(key, groupBy, labels),
      values: query.series.map((s) =>
        seriesValue(s, group, groupPrev, compare && !isTime, prev && groupPrev)
      )
    };
  });

  const sort =
    query.sort ??
    (isTime
      ? { by: 'group' as const, dir: 'asc' as const }
      : { by: 0, dir: 'desc' as const });
  rows = [...rows].sort((a, b) => {
    const byKey = a.key < b.key ? -1 : a.key > b.key ? 1 : 0;
    if (sort.by === 'group') {
      return sort.dir === 'asc' ? byKey : -byKey;
    }
    const av = a.values[sort.by]?.value ?? null;
    const bv = b.values[sort.by]?.value ?? null;
    // Missing values sort last either way; ties fall back to the group key.
    if (av === null && bv === null) {
      return byKey;
    }
    if (av === null) {
      return 1;
    }
    if (bv === null) {
      return -1;
    }
    if (av === bv) {
      return byKey;
    }
    const order = av < bv ? -1 : 1;
    return sort.dir === 'asc' ? order : -order;
  });

  let more: Extract<QueryResult, { grouped: true }>['more'] = null;
  let hiddenBreaches: GroupRow[] = [];
  if (!isTime) {
    const limit = Math.min(
      Math.max(query.limit ?? DEFAULT_TABLE_LIMIT, 1),
      MAX_TABLE_LIMIT
    );
    const rest = rows.slice(limit);
    if (rest.length > 0) {
      const runs = rest.reduce(
        (total, row) =>
          total + (aggregate('count', curGroups.get(row.key)!) as number),
        0
      );
      const all = aggregate('count', cur) as number;
      more = {
        groups: rest.length,
        runs,
        share: all === 0 ? null : runs / all
      };
      hiddenBreaches = rest.filter((row) =>
        row.values.some((value) => value.status !== 'ok')
      );
    }
    rows = rows.slice(0, limit);
  }

  return {
    grouped: true,
    groupBy,
    columns: query.series.map((s) => ({
      aggregate: s.aggregate,
      label: s.label ?? AGGREGATE_LABELS[s.aggregate]
    })),
    rows,
    more,
    hiddenBreaches
  };
}

function reasonsOf(row: ExceptionRow, status: 'error' | 'warn'): string[] {
  return row.reasons.filter((r) => r.status === status).map((r) => r.reason);
}

function byTime(a: ExceptionRow, b: ExceptionRow): number {
  return a.dateCreated < b.dateCreated
    ? -1
    : a.dateCreated > b.dateCreated
      ? 1
      : a.trace < b.trace
        ? -1
        : 1;
}

function computeExceptions(
  block: Extract<Block, { type: 'exceptions' }>,
  current: PeriodData,
  previous: PeriodData | null
): Extract<BlockResult, { type: 'exceptions' }> {
  const status = block.status;
  // A failed run that also warned counts as failed, matching error_count.
  const ofStatus = (data: PeriodData) =>
    filterPeriod(data, block.filters ?? []).exceptions.filter(
      (row) => row.status === status
    );
  const cur = ofStatus(current);
  const seenBefore =
    previous &&
    new Set(ofStatus(previous).flatMap((row) => reasonsOf(row, status)));
  const causes = new Map<
    string,
    { traces: Set<string>; workflows: Set<string>; rows: ExceptionRow[] }
  >();
  const affectedTraces = new Set<string>();

  for (const row of [...cur].sort(byTime)) {
    for (const reason of reasonsOf(row, status)) {
      affectedTraces.add(row.trace);
      let cause = causes.get(reason);
      if (!cause) {
        cause = { traces: new Set(), workflows: new Set(), rows: [] };
        causes.set(reason, cause);
      }
      if (!cause.traces.has(row.trace)) {
        cause.traces.add(row.trace);
        cause.rows.push(row);
      }
      cause.workflows.add(row.name);
    }
  }

  const all: ExceptionCause[] = [...causes.entries()]
    .map(([reason, c]) => ({
      reason,
      runs: c.traces.size,
      workflows: [...c.workflows].sort(),
      firstSeen: c.rows[0].dateCreated,
      lastSeen: c.rows.at(-1)!.dateCreated,
      examples: c.rows
        .slice(-2)
        .reverse()
        .map((r) => r.trace),
      isNew: seenBefore !== null && !seenBefore.has(reason)
    }))
    .sort((a, b) =>
      b.runs !== a.runs ? b.runs - a.runs : a.reason < b.reason ? -1 : 1
    );

  const limit = Math.max(block.limit ?? DEFAULT_CAUSE_LIMIT, 1);
  const rest = all.slice(limit);
  const appendix = block.appendix ?? status === 'error';

  return {
    id: block.id,
    type: 'exceptions',
    ...(block.title !== undefined && { title: block.title }),
    status,
    runs: affectedTraces.size,
    causes: all.slice(0, limit),
    more:
      rest.length === 0
        ? null
        : {
            causes: rest.length,
            runs: rest.reduce((total, c) => total + c.runs, 0)
          },
    affected: appendix
      ? [...cur].sort(byTime).map((row) => ({
          trace: row.trace,
          dateCreated: row.dateCreated,
          name: row.name,
          environment: row.environment,
          reasons: reasonsOf(row, status)
        }))
      : null
  };
}

type WorkflowActivity = { runs: number; first: string; last: string };

function activityBy(
  data: PeriodData,
  key: (row: { name: string; environment: string | null }) => string | null
): Map<string, WorkflowActivity> {
  const activity = new Map<string, WorkflowActivity>();
  for (const row of data.rollups) {
    const k = key(row);
    if (k === null || row.totalTraces === 0) {
      continue;
    }
    const a = activity.get(k);
    if (!a) {
      activity.set(k, {
        runs: row.totalTraces,
        first: row.date,
        last: row.date
      });
    } else {
      a.runs += row.totalTraces;
      if (row.date < a.first) {
        a.first = row.date;
      }
      if (row.date > a.last) {
        a.last = row.date;
      }
    }
  }
  return activity;
}

function day(date: string): string {
  return formatRange({ start: date, end: date });
}

export function computeChanges(
  current: PeriodData,
  previous: PeriodData,
  labels: ReportLabels = NO_LABELS
): ChangeItem[] {
  const items: ChangeItem[] = [];
  const diff = (
    kind: 'workflow' | 'environment',
    key: (row: { name: string; environment: string | null }) => string | null
  ) => {
    const now = activityBy(current, key);
    const before = activityBy(previous, key);
    for (const [name, a] of [...before].sort(([x], [y]) => (x < y ? -1 : 1))) {
      if (!now.has(name)) {
        items.push({
          kind,
          change: 'gone',
          name,
          detail: `${plural(a.runs, 'run')} in the previous period, none this period. Last run ${day(a.last)}.`
        });
      }
    }
    for (const [name, a] of [...now].sort(([x], [y]) => (x < y ? -1 : 1))) {
      if (!before.has(name)) {
        items.push({
          kind,
          change: 'new',
          name,
          detail: `First run ${day(a.first)}; ${plural(a.runs, 'run')} this period.`
        });
      }
    }
  };
  diff('workflow', (row) => row.name);
  diff('environment', (row) => row.environment);

  const nowReasons = errorReasons(current.exceptions);
  const beforeReasons = errorReasons(previous.exceptions);
  for (const reason of [...nowReasons].sort()) {
    if (!beforeReasons.has(reason)) {
      const rows = current.exceptions
        .filter((row) => reasonsOf(row, 'error').includes(reason))
        .sort(byTime);
      items.push({
        kind: 'error_reason',
        change: 'new',
        name: reason,
        detail: `${plural(rows.length, 'failed run')} since ${day(rows[0].date)}, in ${[...new Set(rows.map((r) => labelFor(labels, 'workflow', r.name)))].sort().join(', ')}.`
      });
    }
  }
  for (const reason of [...beforeReasons].sort()) {
    if (!nowReasons.has(reason)) {
      items.push({
        kind: 'error_reason',
        change: 'gone',
        name: reason,
        detail: 'Seen in the previous period, not this period.'
      });
    }
  }
  return items;
}

// Each kind of change as its own items, or one summary line when there are
// many or nothing ran at all.
export function summariseChanges(
  items: ChangeItem[],
  nothingRan: boolean,
  labels: ReportLabels = NO_LABELS
): ChangeItem[] {
  const groups = new Map<string, ChangeItem[]>();
  for (const item of items) {
    const key = `${item.kind}:${item.change}`;
    groups.set(key, [...(groups.get(key) ?? []), item]);
  }
  return [...groups.values()].flatMap((group) => {
    if (group.length === 1) {
      return group;
    }
    if (!nothingRan && group.length <= MAX_ITEMS_PER_KIND) {
      return group;
    }
    const { kind, change } = group[0];
    const names = listNames(group.map((i) => changeLabel(labels, i)));
    const noun = {
      workflow: 'workflows',
      environment: 'environments',
      error_reason: 'errors'
    }[kind];
    const detail =
      kind === 'error_reason'
        ? change === 'new'
          ? `${names}: first seen this period.`
          : `${names}: seen in the previous period, not this period.`
        : change === 'new'
          ? `${names}: first ran this period.`
          : `${names}: ran in the previous period, none this period.`;
    return [
      {
        kind,
        change,
        name: `${formatCount(group.length)} ${noun}`,
        detail,
        count: group.length
      }
    ];
  });
}

const SEVERITY_ORDER = { critical: 0, warn: 1, info: 2 };

function thresholdItem(
  subject: string,
  value: SeriesValue,
  threshold: Threshold
): AttentionItem {
  const level =
    value.status === 'critical' ? threshold.critical! : threshold.warn!;
  const levelName = value.status === 'critical' ? 'critical' : 'warning';
  const side = threshold.direction === 'above' ? 'above' : 'below';
  const previous =
    typeof value.previous === 'number' || typeof value.previous === 'string'
      ? ` Previous period: ${formatValue(value.aggregate, value.previous)}.`
      : '';
  return {
    kind: 'threshold',
    severity: value.status === 'critical' ? 'critical' : 'warn',
    title: `${subject}${value.label} ${formatValue(value.aggregate, value.value)}, ${side} the ${levelName} level of ${formatValue(value.aggregate, level)}`,
    detail: previous.trim()
  };
}

// Past this many of one kind, Needs attention collapses them into one item.
const MAX_ITEMS_PER_KIND = 3;

function groupNoun(groupBy: GroupBy | undefined): string {
  if (groupBy === 'name' || groupBy === undefined) {
    return 'workflow';
  }
  if (groupBy === 'environment') {
    return 'environment';
  }
  return groupBy.time;
}

function computeNeedsAttention(
  definition: TemplateDefinition,
  blocks: BlockResult[],
  current: PeriodData,
  previous: PeriodData | null,
  previousTotals: ReportTotals | null,
  labels: ReportLabels
): AttentionItem[] {
  const items: AttentionItem[] = [];
  const name = (change: ChangeItem) => changeLabel(labels, change);

  for (const [i, block] of definition.blocks.entries()) {
    const result = blocks[i];
    if (block.type === 'kpis' && result.type === 'kpis') {
      block.tiles.forEach((tile, t) => {
        const value = result.tiles[t];
        const threshold = tile.series.thresholds;
        if (value && threshold && value.status !== 'ok') {
          items.push(thresholdItem('', value, threshold));
        }
      });
    }
    if (
      block.type === 'table' &&
      result.type === 'table' &&
      result.result.grouped
    ) {
      // Includes rows the table's limit cut.
      const rows = [...result.result.rows, ...result.result.hiddenBreaches];
      block.query.series.forEach((series, s) => {
        const threshold = series.thresholds;
        if (!threshold) {
          return;
        }
        const breaches = rows.filter((row) => row.values[s].status !== 'ok');
        if (breaches.length <= MAX_ITEMS_PER_KIND) {
          for (const row of breaches) {
            items.push(
              thresholdItem(`${row.label}: `, row.values[s], threshold)
            );
          }
          return;
        }
        const isCritical = (row: GroupRow) =>
          row.values[s].status === 'critical';
        const side = threshold.direction === 'above' ? 'above' : 'below';
        items.push({
          kind: 'threshold',
          // Severity of the worst row; the title names a level every row is past.
          severity: breaches.some(isCritical) ? 'critical' : 'warn',
          title: `${series.label ?? AGGREGATE_LABELS[series.aggregate]} ${side} the ${breaches.every(isCritical) ? 'critical' : 'warning'} level for ${plural(breaches.length, groupNoun(block.query.groupBy))}`,
          detail: `${listNames(
            breaches.map(
              (row) =>
                `${row.label} ${formatValue(series.aggregate, row.values[s].value)}`
            )
          )}.`
        });
      });
    }
  }

  const runs = aggregate('count', current) as number;
  const before = previousTotals ? previousTotals.runs : 0;
  const changes = previous ? computeChanges(current, previous, labels) : [];
  const stopped = changes.filter(
    (c) => c.kind === 'workflow' && c.change === 'gone'
  );
  const newErrors = changes.filter(
    (c) => c.kind === 'error_reason' && c.change === 'new'
  );

  if (runs === 0 && before > 0) {
    // Nothing ran: one item, not one per workflow plus a 100% drop.
    items.push({
      kind: 'stopped',
      severity: 'critical',
      title: 'No runs at all this period',
      detail: `${plural(before, 'run')} in the previous period, across ${listNames(stopped.map(name))}.`
    });
  } else if (stopped.length > MAX_ITEMS_PER_KIND) {
    items.push({
      kind: 'stopped',
      severity: 'critical',
      title: `${plural(stopped.length, 'workflow')} had no runs this period`,
      detail: `${listNames(stopped.map(name))}.`
    });
  } else {
    for (const change of stopped) {
      items.push({
        kind: 'stopped',
        severity: 'critical',
        title: `${name(change)} had no runs this period`,
        detail: change.detail.replace(', none this period', '')
      });
    }
  }

  if (newErrors.length > MAX_ITEMS_PER_KIND) {
    items.push({
      kind: 'new_error',
      severity: 'info',
      title: `${plural(newErrors.length, 'new kind', 'new kinds')} of error`,
      detail: `${listNames(newErrors.map((c) => `“${name(c)}”`))}.`
    });
  } else {
    for (const change of newErrors) {
      items.push({
        kind: 'new_error',
        severity: 'info',
        title: `New error: “${name(change)}”`,
        detail: change.detail
      });
    }
  }

  if (runs > 0 && runs < before * (1 - VOLUME_DROP)) {
    items.push({
      kind: 'volume_drop',
      severity: 'warn',
      title: `Runs fell to ${formatCount(runs)}, ${describeChange(relativeChange(runs, before)!)}`,
      detail: `From ${formatCount(before)} in the previous period.`
    });
  }

  return items
    .map((item, index) => ({ item, index }))
    .sort(
      (a, b) =>
        SEVERITY_ORDER[a.item.severity] - SEVERITY_ORDER[b.item.severity] ||
        a.index - b.index
    )
    .map(({ item }) => item);
}

// Only the labels the data uses.
function usedLabels(
  labels: ReportLabels,
  current: PeriodData,
  previous: PeriodData | null
): ReportLabels {
  const used: ReportLabels = { workflow: {}, reason: {} };
  for (const data of previous ? [current, previous] : [current]) {
    for (const row of [...data.rollups, ...data.exceptions]) {
      if (Object.hasOwn(labels.workflow, row.name)) {
        used.workflow[row.name] = labels.workflow[row.name];
      }
    }
    for (const row of data.exceptions) {
      for (const { reason } of row.reasons) {
        if (Object.hasOwn(labels.reason, reason)) {
          used.reason[reason] = labels.reason[reason];
        }
      }
    }
  }
  return used;
}

// Whole clauses, so templates read well with or without a previous period.
function textVariables(
  current: ReportTotals,
  previous: ReportTotals | null,
  periods: { current: string; previous: string },
  attentionCount: number
): Record<string, string> {
  const { runs, errorRate } = current;
  const errorRateBefore = previous ? previous.errorRate : null;
  const change = previous ? relativeChange(runs, previous.runs) : null;

  let failureSentence: string;
  if (errorRate === null || errorRate === 0) {
    failureSentence = runs === 0 ? '' : 'No runs failed.';
  } else if (errorRateBefore === null) {
    failureSentence = `${formatRate(errorRate)} of runs failed.`;
  } else if (errorRateBefore === 0) {
    failureSentence = `${formatRate(errorRate)} of runs failed; none did in the previous period.`;
  } else if (errorRate === errorRateBefore) {
    failureSentence = `${formatRate(errorRate)} of runs failed, the same as the previous period.`;
  } else {
    failureSentence = `${formatRate(errorRate)} of runs failed, ${errorRate > errorRateBefore ? 'up' : 'down'} from ${formatRate(errorRateBefore)}.`;
  }

  return {
    period: periods.current,
    previousPeriod: periods.previous,
    // So one run doesn't read "1 runs".
    runs: plural(runs, 'run'),
    runsVsPrevious:
      change === null
        ? ''
        : `, ${describeChange(change)} on the previous period`,
    errorRate: errorRate === null ? '–' : formatRate(errorRate),
    failureSentence,
    attentionCount: String(attentionCount),
    attentionSentence:
      attentionCount === 0
        ? 'Nothing needs attention this period.'
        : attentionCount === 1
          ? '1 item needs attention.'
          : `${attentionCount} items need attention.`
  };
}

// Unknown variables render as nothing.
export function fillTemplate(
  template: string,
  variables: Record<string, string>
): string {
  return template.replace(
    /\{\{\s*(\w+)\s*\}\}/g,
    (_, name: string) => variables[name] ?? ''
  );
}

// Tidies spacing left by empty clauses. Not for markdown, where spaces matter.
function tidySentence(text: string): string {
  return text
    .replace(/\s{2,}/g, ' ')
    .replace(/ +([,.;:])/g, '$1')
    .trim();
}

function totalsOf(data: PeriodData): ReportTotals {
  return {
    runs: aggregate('count', data) as number,
    errorRate: aggregate('error_rate', data) as number | null
  };
}

function withPrevious<T extends SeriesValue>(
  value: T,
  sent: SeriesValue | undefined
): T {
  if (!sent || sent.aggregate !== value.aggregate || !('previous' in value)) {
    return value;
  }
  return {
    ...value,
    previous: sent.value,
    change:
      typeof value.value === 'number' && typeof sent.value === 'number'
        ? relativeChange(value.value, sent.value)
        : null
  };
}

function sentQueryResult(result: QueryResult, sent: QueryResult): QueryResult {
  if (!result.grouped || !sent.grouped) {
    return !result.grouped && !sent.grouped
      ? {
          ...result,
          values: result.values.map((v, i) => withPrevious(v, sent.values[i]))
        }
      : result;
  }
  const sentRows = new Map(
    [...sent.rows, ...sent.hiddenBreaches].map((row) => [row.key, row])
  );
  const apply = (row: GroupRow): GroupRow => {
    const before = sentRows.get(row.key);
    return before
      ? {
          ...row,
          values: row.values.map((v, i) => withPrevious(v, before.values[i]))
        }
      : row;
  };
  return {
    ...result,
    rows: result.rows.map(apply),
    hiddenBreaches: result.hiddenBreaches.map(apply)
  };
}

// Previous-period values come from the report actually sent, so "up from
// 0.4%" matches what the reader was given even if rollups changed since. Rows
// the sent report didn't show keep their recalculated value.
function useSentFigures(
  blocks: BlockResult[],
  sent: ReportSnapshot
): BlockResult[] {
  const sentBlocks = new Map(sent.blocks.map((b) => [b.id, b]));
  return blocks.map((block): BlockResult => {
    const before = sentBlocks.get(block.id);
    if (block.type === 'kpis' && before?.type === 'kpis') {
      return {
        ...block,
        tiles: block.tiles.map((tile, i) => withPrevious(tile, before.tiles[i]))
      };
    }
    if (
      (block.type === 'table' || block.type === 'chart') &&
      before?.type === block.type
    ) {
      return { ...block, result: sentQueryResult(block.result, before.result) };
    }
    return block;
  });
}

export function computeReport(input: {
  definition: TemplateDefinition;
  periods: ResolvedPeriod;
  current: PeriodData;
  // null when the previous period has no complete data.
  previous: PeriodData | null;
  labels?: ReportLabels;
  sent?: SentReport | null;
  records?: {
    records: RecordsResult[];
    blocks: Record<string, MethodologyResult | DataIntegrityResult>;
  };
  files?: ReportFileRef[];
}): ReportSnapshot {
  const { definition, periods } = input;
  const current = filterPeriod(input.current, definition.scope);
  const previous =
    input.previous && filterPeriod(input.previous, definition.scope);
  const labels = usedLabels(input.labels ?? NO_LABELS, current, previous);
  const periodLabels = {
    current: formatRange(periods.current),
    previous: formatRange(periods.previous)
  };

  // Data blocks first; derived blocks are filled once every figure is known.
  let blocks: BlockResult[] = definition.blocks.map((block): BlockResult => {
    switch (block.type) {
      case 'cover':
        return {
          id: block.id,
          type: 'cover',
          title: block.title,
          ...(block.subtitle !== undefined && { subtitle: block.subtitle })
        };
      case 'kpis':
        return {
          id: block.id,
          type: 'kpis',
          ...(block.title !== undefined && { title: block.title }),
          tiles: block.tiles.map((tile): KpiTile => {
            const result = computeQuery(
              {
                series: [tile.series],
                filters: tile.filters,
                compare: tile.compare
              },
              current,
              previous,
              periods.current,
              labels
            );
            return {
              ...(result as Extract<QueryResult, { grouped: false }>).values[0],
              compare: tile.compare ?? true
            };
          })
        };
      case 'chart':
        return {
          id: block.id,
          type: 'chart',
          title: block.title,
          kind: block.kind,
          result: computeQuery(
            block.query,
            current,
            previous,
            periods.current,
            labels
          )
        };
      case 'table':
        return {
          id: block.id,
          type: 'table',
          title: block.title,
          result: computeQuery(
            block.query,
            current,
            previous,
            periods.current,
            labels
          )
        };
      case 'exceptions':
        return computeExceptions(block, current, previous);
      case 'changes':
        return {
          id: block.id,
          type: 'changes',
          ...(block.title !== undefined && { title: block.title }),
          items: previous
            ? summariseChanges(
                computeChanges(current, previous, labels),
                aggregate('count', current) === 0,
                labels
              )
            : []
        };
      case 'needs_attention':
        return { id: block.id, type: 'needs_attention', items: [] };
      case 'summary':
        return { id: block.id, type: 'summary', text: '' };
      case 'text':
        return { id: block.id, type: 'text', markdown: '' };
      case 'methodology':
      case 'data_integrity': {
        const built = input.records?.blocks[block.id];
        if (!built || built.type !== block.type) {
          throw new Error(`Block ${block.id} wasn't built`);
        }
        return built;
      }
    }
  });

  // Before Needs attention, so its details quote the sent figures.
  const sent = previous ? (input.sent ?? null) : null;
  if (sent) {
    blocks = useSentFigures(blocks, sent.snapshot);
  }
  const totals = totalsOf(current);
  const previousTotals = !previous
    ? null
    : (sent?.snapshot.totals ?? totalsOf(previous));

  const attention = computeNeedsAttention(
    definition,
    blocks,
    current,
    previous,
    previousTotals,
    labels
  );
  const variables = textVariables(
    totals,
    previousTotals,
    periodLabels,
    attention.length
  );

  for (const [i, block] of definition.blocks.entries()) {
    if (block.type === 'needs_attention') {
      blocks[i] = { id: block.id, type: 'needs_attention', items: attention };
    } else if (block.type === 'summary') {
      blocks[i] = {
        id: block.id,
        type: 'summary',
        text: tidySentence(fillTemplate(block.text, variables))
      };
    } else if (block.type === 'text') {
      blocks[i] = {
        id: block.id,
        type: 'text',
        markdown: fillTemplate(block.markdown, variables)
      };
    }
  }

  return {
    version: 1,
    period: { ...periods.current, label: periodLabels.current },
    previousPeriod: { ...periods.previous, label: periodLabels.previous },
    hasPrevious: previous !== null,
    attentionCount: attention.length,
    blocks,
    ...(input.records &&
      input.records.records.length > 0 && {
        records: input.records.records
      }),
    labels,
    totals,
    comparedWith: sent ? { reportId: sent.reportId } : null,
    ...(input.files && input.files.length > 0 && { files: input.files })
  };
}
