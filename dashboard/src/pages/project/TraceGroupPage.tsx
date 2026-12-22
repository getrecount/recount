import { useEffect, useId, useMemo, useState } from 'react';
import { format, formatDistanceToNowStrict, parseISO } from 'date-fns';
import { useAuth } from '@/auth';
import { useSearch } from '@tanstack/react-router';
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import {
  CartesianGrid,
  Legend,
  Line,
  LineChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis
} from 'recharts';
import { BarChart3, ChevronDown, GitCompareArrows } from 'lucide-react';

import Button from '@/components/Button';
import EmptyState from '@/components/EmptyState';
import EnvironmentBadge from '@/components/EnvironmentBadge';
import EnvironmentPicker from '@/components/EnvironmentPicker';
import PeriodPicker from '@/components/PeriodPicker';
import RefreshButton from '@/components/RefreshButton';
import ExpiryLabel from '@/components/ExpiryLabel';
import PageHeader, { PageBody, usePageChrome } from '@/components/PageHeader';
import { usePageName } from '@/contexts/SidebarNavContext';
import ErrorMessage from '@/components/ErrorMessage';
import Pagination from '@/components/Pagination';
import SearchBar from '@/components/SearchBar';
import SegmentedControl from '@/components/SegmentedControl';
import Skeleton, { TableSkeleton } from '@/components/Skeleton';
import Table, { type Column } from '@/components/Table';
import TraceStatusChart from '@/components/TraceStatusChart';
import { getTraceGroupRuns, getTraceGroupSummary } from '@/api/traceGroups';
import { useTraceWord } from '@/hooks/useTraceWord';
import { queryKeys } from '@/api/queryKeys';
import { useResolvedTeamId } from '@/contexts/TeamContext';
import { useRouteSlugs } from '@/contexts/PortalBrandingContext';
import { usePortalAwareNav } from '@/hooks/usePortalAwareNav';
import {
  useProjectDays,
  useTraceEnvironments,
  useTraceFilterKeys
} from '@/hooks/useTraceData';
import { useTraceMemory } from '@/hooks/useTraceMemory';
import { useStoredToggle } from '@/hooks/useStoredToggle';
import {
  countMetaFilters,
  formatMetaFilters,
  MAX_META_FILTERS,
  META_FILTER_LIMIT_NOTE,
  parseMetaFilters
} from '@/utils/metaFilters';
import { varyingMetadataKeys } from '@/utils/varyingMetadata';
import { formatRate } from '@/utils/traceGroupStats';
import { formatDuration, formatRelativeTime } from '@/utils/format';
import {
  describePeriod,
  formatDay,
  parsePeriodSearch,
  periodFromSearch,
  periodToSearch,
  datesBetween,
  type TraceRangeDays
} from '@/utils/traceRange';
import type {
  TraceGroup,
  TraceGroupRun,
  TraceGroupRunStatus,
  TraceGroupSummary,
  TraceGroupTag
} from '@/types/traceGroup';

export type TraceGroupSearch = {
  name?: string;
  // Absent is the group of traces sent without an environment.
  env?: string;
  range?: TraceRangeDays;
  from?: string;
  to?: string;
  filter?: string[];
  // Absent means all filters must match.
  match?: 'any';
  status?: TraceGroupRunStatus;
  page?: number;
  // A run to preselect for comparison.
  compare?: string;
};

export function validateTraceGroupSearch(
  search: Record<string, unknown>
): TraceGroupSearch {
  const page = Number(search.page);
  const nonEmpty = (v: unknown) => (typeof v === 'string' && v ? v : undefined);
  const filter = [search.filter]
    .flat()
    .filter((f): f is string => typeof f === 'string' && !!f);
  return {
    name: nonEmpty(search.name),
    env: nonEmpty(search.env),
    ...parsePeriodSearch(search),
    filter: filter.length ? filter : undefined,
    match: search.match === 'any' ? 'any' : undefined,
    status:
      search.status === 'error' || search.status === 'warn'
        ? search.status
        : undefined,
    page: Number.isInteger(page) && page > 1 ? page : undefined,
    compare: nonEmpty(search.compare)
  };
}

function Delta({
  value,
  previous,
  days
}: {
  value: number;
  previous: number;
  days: number;
}) {
  const delta = value - previous;
  if (delta === 0) {
    return <>Same as the previous {days}d</>;
  }
  return (
    <>
      {delta > 0 ? '+' : '−'}
      {Math.abs(delta).toLocaleString()} vs previous {days}d
    </>
  );
}

type ActivityMetric = 'runs' | 'duration';

function useCardClass(): string {
  return usePageChrome() === 'portal' ? '' : 'card p-5';
}

// Given onClick, it also switches which series the chart plots.
function StatTile({
  label,
  value,
  note,
  active,
  onClick
}: {
  label: string;
  value: React.ReactNode;
  note: React.ReactNode;
  active?: boolean;
  onClick?: () => void;
}) {
  const body = (
    <>
      <span
        className={`flex items-center gap-1.5 text-[13px] transition-colors ${
          active ? 'text-text-primary' : 'text-text-secondary'
        }`}
      >
        {onClick && (
          <span
            className={`h-1.5 w-1.5 rounded-full transition-colors ${
              active ? 'bg-accent' : 'bg-text-muted/40'
            }`}
          />
        )}
        {label}
      </span>
      <span className="text-[28px] font-semibold leading-none tracking-[-0.04em] tabular-nums text-text-primary">
        {value}
      </span>
      <span className="font-mono text-[11px] text-text-muted">{note}</span>
    </>
  );
  const className =
    'flex flex-col items-start gap-2 border-border text-left sm:border-l sm:pl-6 sm:first:border-0 sm:first:pl-0';
  return onClick ? (
    <button onClick={onClick} aria-pressed={active} className={className}>
      {body}
    </button>
  ) : (
    <div className={className}>{body}</div>
  );
}

const tooltipStyle = {
  background: 'var(--color-bg-overlay)',
  border: '1px solid var(--color-border)',
  borderRadius: 6,
  fontSize: 12
};

function DurationChart({
  data
}: {
  data: { date: string; p50: number | null; p95: number | null }[];
}) {
  return (
    <ResponsiveContainer width="100%" height={200}>
      <LineChart data={data}>
        <CartesianGrid vertical={false} stroke="var(--color-border)" />
        <XAxis
          dataKey="date"
          tick={{ fontSize: 11, fill: 'var(--color-text-muted)' }}
          axisLine={false}
          tickLine={false}
        />
        <YAxis
          tick={{ fontSize: 11, fill: 'var(--color-text-muted)' }}
          axisLine={false}
          tickLine={false}
          width={48}
          tickFormatter={(v: number) => formatDuration(v)}
        />
        <Tooltip
          contentStyle={tooltipStyle}
          formatter={(v) => formatDuration(v as number)}
        />
        <Legend
          iconType="plainline"
          wrapperStyle={{ fontSize: 12, paddingTop: 8 }}
        />
        {/* Days without runs are gaps, not zero-duration dips. */}
        <Line
          dataKey="p95"
          name="P95"
          stroke="var(--color-accent)"
          strokeWidth={2}
          dot={false}
          activeDot={{ r: 4 }}
          connectNulls={false}
        />
        <Line
          dataKey="p50"
          name="P50"
          stroke="var(--color-text-muted)"
          strokeWidth={2}
          strokeDasharray="4 3"
          dot={false}
          activeDot={{ r: 4 }}
          connectNulls={false}
        />
      </LineChart>
    </ResponsiveContainer>
  );
}

// Runs (stacked by status) or duration over the range, switched by the tiles.
function ActivityCard({
  group,
  summary,
  from,
  to,
  today
}: {
  group: TraceGroup;
  summary: TraceGroupSummary;
  from: string;
  to: string;
  // In the project's timezone - a day from another year says which.
  today: string;
}) {
  const [metric, setMetric] = useState<ActivityMetric>('runs');
  const cardClass = useCardClass();
  const w = useTraceWord();

  const days = useMemo(() => {
    const byDate = new Map(summary.daily.map((d) => [d.date, d]));
    return datesBetween(from, to).map((date) => ({
      label: formatDay(date, today, { weekday: false }),
      day: byDate.get(date)
    }));
  }, [summary.daily, from, to, today]);

  return (
    <div
      className={`flex flex-col gap-6 ${cardClass && `${cardClass} card-lit`}`}
    >
      <div className="grid grid-cols-2 gap-5 sm:flex sm:gap-6">
        <StatTile
          label={w.Many}
          value={group.total.toLocaleString()}
          note={
            <Delta
              value={group.total}
              previous={group.trend.total}
              days={days.length}
            />
          }
          active={metric === 'runs'}
          onClick={() => setMetric('runs')}
        />
        <StatTile
          label="Error rate"
          value={formatRate(group.errorCount, group.total)}
          note={
            <>
              <span className={group.errorCount > 0 ? 'text-danger' : ''}>
                {group.errorCount.toLocaleString()} errors
              </span>
              {' · '}
              <span className={group.warnCount > 0 ? 'text-warning' : ''}>
                {group.warnCount.toLocaleString()} warnings
              </span>
            </>
          }
        />
        <StatTile
          label="Duration p95"
          value={formatDuration(group.p95DurationMs)}
          note={<>p50 {formatDuration(group.p50DurationMs)}</>}
          active={metric === 'duration'}
          onClick={() => setMetric('duration')}
        />
      </div>
      <div className="min-w-0">
        {metric === 'runs' ? (
          <TraceStatusChart
            data={days.map(({ label, day }) => ({
              date: label,
              ok: day ? day.total - day.errorCount - day.warnCount : 0,
              warn: day?.warnCount ?? 0,
              error: day?.errorCount ?? 0
            }))}
          />
        ) : (
          <DurationChart
            data={days.map(({ label, day }) => ({
              date: label,
              p50: day?.p50DurationMs ?? null,
              p95: day?.p95DurationMs ?? null
            }))}
          />
        )}
      </div>
    </div>
  );
}

const STATUSES: {
  value: TraceGroupRunStatus | undefined;
  label: string;
  countClass: string;
}[] = [
  { value: undefined, label: 'All', countClass: 'text-text-muted' },
  { value: 'error', label: 'Errors', countClass: 'text-danger' },
  { value: 'warn', label: 'Warnings', countClass: 'text-warning' }
];

function statusCount(
  group: TraceGroup | null,
  status: TraceGroupRunStatus | undefined
): number | undefined {
  if (!group) {
    return undefined;
  }
  return status === 'error'
    ? group.errorCount
    : status === 'warn'
      ? group.warnCount
      : group.total;
}

function StatusFilter({
  group,
  value,
  onChange
}: {
  group: TraceGroup | null;
  value: TraceGroupRunStatus | undefined;
  onChange: (status: TraceGroupRunStatus | undefined) => void;
}) {
  const w = useTraceWord();
  return (
    <SegmentedControl
      label={`Show ${w.many}`}
      segments={STATUSES.map((s) => {
        const count = statusCount(group, s.value);
        return {
          value: s.value,
          label: (
            <>
              {s.label}
              {count !== undefined && (
                <span
                  className={`ml-1.5 text-xs tabular-nums ${count > 0 ? s.countClass : 'text-text-muted'}`}
                >
                  {count.toLocaleString()}
                </span>
              )}
            </>
          )
        };
      })}
      value={value}
      onChange={onChange}
    />
  );
}

function GroupStats({ group }: { group: TraceGroup }) {
  const sep = (
    <span aria-hidden className="text-text-muted/50">
      &middot;
    </span>
  );
  return (
    <span className="flex flex-wrap items-center gap-x-2 gap-y-1 text-[13px] text-text-muted">
      <span>
        <span
          className={`font-medium tabular-nums ${group.errorCount > 0 ? 'text-danger' : 'text-text-secondary'}`}
        >
          {formatRate(group.errorCount, group.total)}
        </span>{' '}
        errors
      </span>
      {sep}
      <span>
        p95{' '}
        <span className="font-medium tabular-nums text-text-secondary">
          {formatDuration(group.p95DurationMs)}
        </span>
      </span>
      {sep}
      <span>Last seen {formatRelativeTime(group.lastSeen)}</span>
    </span>
  );
}

// Closed by default: most visitors come for the runs.
const SUMMARY_OPEN_KEY = 'recount_group_summary_open';

function ChartsToggle({
  open,
  onToggle
}: {
  open: boolean;
  onToggle: () => void;
}) {
  return (
    <button
      type="button"
      onClick={onToggle}
      aria-expanded={open}
      className={`inline-flex items-center gap-1.5 rounded-control border px-2.5 py-0.5 text-[13px] transition-colors ${
        open
          ? 'border-border-strong bg-bg-elevated text-text-primary'
          : 'border-border text-text-secondary hover:border-border-strong hover:text-text-primary'
      }`}
    >
      <BarChart3 size={13} aria-hidden />
      {open ? 'Hide charts' : 'Show charts'}
      <ChevronDown
        size={13}
        aria-hidden
        className={`transition-transform ${open ? 'rotate-180' : ''}`}
      />
    </button>
  );
}

// Top value in the accent, the rest fading with rank. No status colours: a
// value isn't good or bad.
const TAG_SHADES = [1, 0.32, 0.16];

// One bar per metadata key, split by its most common values. Clicking a value
// filters the page, unless `canSelect` says it would pass the filter limit.
function TagsCard({
  tags,
  runs,
  onSelect,
  canSelect
}: {
  tags: TraceGroupTag[];
  runs: number;
  onSelect: (key: string, value: string) => void;
  canSelect: (key: string) => boolean;
}) {
  const portal = usePageChrome() === 'portal';
  const cardClass = useCardClass();
  const limitNoteId = useId();
  const blocked = tags.some((tag) => !canSelect(tag.key));
  const w = useTraceWord();
  return (
    <div
      className={`flex flex-col gap-3 ${portal ? 'border-border max-lg:border-t max-lg:pt-6 lg:border-l lg:pl-8' : cardClass}`}
    >
      <h2 className="text-sm font-medium text-text-primary">Metadata</h2>
      {blocked && (
        <p id={limitNoteId} className="-mt-1 text-xs text-text-muted">
          {META_FILTER_LIMIT_NOTE} Remove one to narrow by another key.
        </p>
      )}
      {tags.length === 0 ? (
        <p className="text-xs text-text-muted">
          These {w.many} share no metadata worth breaking down.
        </p>
      ) : (
        <ul className="flex flex-col gap-4">
          {tags.map((tag) => {
            const top = tag.values[0];
            const pct = (n: number) => (runs > 0 ? (n / runs) * 100 : 0);
            const rest =
              tag.total - tag.values.reduce((sum, v) => sum + v.count, 0);
            // Not `disabled`, so it stays hoverable and focusable to explain why.
            const selectable = canSelect(tag.key);
            const choose = (value: string) => {
              if (selectable) {
                onSelect(tag.key, value);
              }
            };
            const limitProps = selectable
              ? {}
              : {
                  'aria-disabled': true,
                  'aria-describedby': limitNoteId
                };
            const selectTop = (
              <button
                onClick={() => choose(top.value)}
                title={
                  selectable
                    ? `Only ${w.many} where ${tag.key} is ${top.value}`
                    : META_FILTER_LIMIT_NOTE
                }
                {...limitProps}
                className={`min-w-0 truncate text-text-primary transition-colors ${selectable ? 'hover:text-accent' : 'cursor-default'}`}
              >
                <span className="tabular-nums text-text-muted">
                  {Math.round(pct(top.count))}%
                </span>{' '}
                <span className="font-mono">{top.value}</span>
              </button>
            );
            return (
              <li key={tag.key} className="flex flex-col gap-1.5">
                <div className="flex items-baseline justify-between gap-3 text-[13px]">
                  <span className="truncate text-text-secondary">
                    {tag.key}
                  </span>
                  {selectTop}
                </div>
                <div className="flex h-1.5 gap-0.5 overflow-hidden rounded-full bg-text-primary/[0.06]">
                  {tag.values.map((v, i) => (
                    <button
                      key={v.value}
                      onClick={() => choose(v.value)}
                      title={`${v.value} · ${v.count.toLocaleString()} ${w.many} (${Math.round(pct(v.count))}%)`}
                      aria-label={`${tag.key}: ${v.value}`}
                      {...limitProps}
                      className={`h-full transition-opacity ${selectable ? 'hover:!opacity-100' : 'cursor-default'} ${i === 0 ? 'bg-accent' : 'bg-text-primary'}`}
                      style={{
                        width: `${pct(v.count)}%`,
                        opacity: TAG_SHADES[i]
                      }}
                    />
                  ))}
                  {rest > 0 && (
                    <span
                      title={`${(tag.distinct - tag.values.length).toLocaleString()} other values · ${rest.toLocaleString()} ${w.many}`}
                      className="h-full bg-text-primary/10"
                      style={{ width: `${pct(rest)}%` }}
                    />
                  )}
                </div>
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}

const outcome = {
  error: { label: 'Failed', text: 'text-danger', dot: 'bg-danger' },
  warn: { label: 'Warning', text: 'text-warning', dot: 'bg-warning' },
  ok: { label: 'Completed', text: 'text-text-primary', dot: 'bg-success' }
} as const;

function OutcomePill({ status }: { status: TraceGroupRunStatus | null }) {
  const { label, text, dot } = outcome[status ?? 'ok'];
  return (
    <span
      className={`inline-flex shrink-0 items-center gap-2 text-[13px] font-medium ${text}`}
    >
      <span className={`h-1.5 w-1.5 rounded-full ${dot}`} />
      {label}
    </span>
  );
}

// A run's duration against the group's p95; accented past the p95.
function DurationBar({
  durationMs,
  p95DurationMs
}: {
  durationMs: number | null;
  p95DurationMs: number | null;
}) {
  if (durationMs == null || !p95DurationMs) {
    return null;
  }
  const slow = durationMs > p95DurationMs;
  return (
    <span
      aria-hidden
      data-duration-bar={slow ? 'slow' : 'ok'}
      className="relative hidden h-1 w-14 overflow-hidden rounded-full bg-text-primary/[0.07] sm:block"
    >
      <span
        className={`absolute inset-y-0 left-0 rounded-full ${slow ? 'bg-accent' : 'bg-text-primary/35'}`}
        style={{
          width: `${Math.min(100, (durationMs / p95DurationMs) * 100)}%`
        }}
      />
    </span>
  );
}

function metadataValue(value: unknown): string {
  return typeof value === 'string' ? value : JSON.stringify(value);
}

// Metadata shows only keys that differ between runs; shared ones say nothing.
function runColumns(
  runs: TraceGroupRun[],
  p95DurationMs: number | null,
  word: string
): Column<TraceGroupRun>[] {
  const metadataKeys = varyingMetadataKeys(runs).slice(0, 3);
  return [
    {
      key: 'dateCreated',
      header: word,
      render: (r) => {
        const created = parseISO(r.dateCreated);
        return (
          <div className="whitespace-nowrap">
            <div className="font-medium">
              {format(created, 'EEE d MMM, HH:mm:ss')}
            </div>
            <div className="mt-0.5 flex items-center gap-2 text-xs text-text-muted">
              {formatDistanceToNowStrict(created, { addSuffix: true })}
              {/* Only worth a mention when it's about to go. */}
              <ExpiryLabel date={r.dateExpires} soonOnly />
            </div>
          </div>
        );
      }
    },
    {
      key: 'outcome',
      header: 'Outcome',
      render: (r) => (
        <div className="flex min-w-0 items-center gap-2.5">
          <OutcomePill status={r.alertStatus} />
          {r.reason && (
            <span className="truncate text-text-secondary">{r.reason}</span>
          )}
        </div>
      )
    },
    ...(metadataKeys.length > 0
      ? [
          {
            key: 'metadata',
            header: 'Metadata',
            render: (r: TraceGroupRun) => (
              <span className="flex flex-wrap gap-1.5">
                {metadataKeys
                  .filter((k) => r.metadata && k in r.metadata)
                  .map((k) => (
                    <span
                      key={k}
                      className="max-w-[14rem] truncate rounded-control bg-text-primary/[0.05] px-2 py-0.5 text-xs"
                    >
                      <span className="text-text-muted">{k}</span>{' '}
                      <span className="font-mono text-[11px] text-text-primary">
                        {metadataValue(r.metadata![k])}
                      </span>
                    </span>
                  ))}
              </span>
            )
          }
        ]
      : []),
    {
      key: 'duration',
      header: 'Duration',
      align: 'right',
      render: (r) => (
        <span className="inline-flex items-center gap-3">
          <DurationBar
            durationMs={r.durationMs}
            p95DurationMs={p95DurationMs}
          />
          <span className="font-mono text-xs text-text-secondary">
            {formatDuration(r.durationMs)}
          </span>
        </span>
      )
    }
  ];
}

// The pattern's behaviour up top, every run underneath.
export default function TraceGroupPage() {
  const { projectSlug, portalSlug } = useRouteSlugs();
  const portal = usePageChrome() === 'portal';
  const w = useTraceWord();
  const teamId = useResolvedTeamId();
  const { getToken } = useAuth();
  const {
    navigate,
    tracesTarget,
    traceDetailTarget,
    traceGroupTarget,
    traceCompareTarget
  } = usePortalAwareNav();

  const search = useSearch({ strict: false }) as TraceGroupSearch;
  const name = search.name ?? '';
  usePageName(name || null);
  const environment = search.env ?? null;
  const period = periodFromSearch(search);
  // Carried on as-is, so a period left unset stays unset.
  const periodSearch = parsePeriodSearch(search);
  const page = search.page ?? 1;
  const filter = useMemo(
    () => formatMetaFilters(parseMetaFilters(search.filter ?? [])),
    [search.filter]
  );
  const metaFilters = useMemo(() => parseMetaFilters(filter), [filter]);
  const match = search.match;
  // Project timezone, so totals match the list row that linked here.
  const { project, from, to, today, timezone, ready } = useProjectDays(period);
  const memory = useTraceMemory();
  const [summaryOpen, toggleSummary] = useStoredToggle(SUMMARY_OPEN_KEY);
  const environments = useTraceEnvironments().data ?? [];
  const filterKeys = (useTraceFilterKeys().data ?? []).filter(
    (k) => k !== 'environment'
  );

  const { saveGroupSearch } = memory;
  useEffect(() => {
    if (name) {
      saveGroupSearch(name, environment, {
        range: search.range,
        from: search.from,
        to: search.to,
        filter: search.filter,
        match: search.match,
        status: search.status
      });
    }
  }, [
    name,
    environment,
    search.range,
    search.from,
    search.to,
    search.filter,
    search.match,
    search.status,
    saveGroupSearch
  ]);

  // In pick order. Each keeps its date so the comparison can sort
  // oldest-first; a ?compare= preselection gets its date from the runs list.
  const [picked, setPicked] = useState<{ id: string; dateCreated?: string }[]>(
    () => (search.compare ? [{ id: search.compare }] : [])
  );

  function togglePicked(run: TraceGroupRun) {
    setPicked((prev) =>
      prev.some((p) => p.id === run.id)
        ? prev.filter((p) => p.id !== run.id)
        : prev.length < 2
          ? [...prev, { id: run.id, dateCreated: run.dateCreated }]
          : prev
    );
  }

  function comparePicked() {
    const dateOf = (p: (typeof picked)[number]) =>
      p.dateCreated ??
      runsQuery.data?.data.find((r) => r.id === p.id)?.dateCreated;
    const [x, y] = picked;
    const [dx, dy] = [dateOf(x), dateOf(y)];
    // Falls back to pick order when a preselected run isn't on this page.
    const [a, b] = dx && dy && dx > dy ? [y, x] : [x, y];
    navigate(traceCompareTarget(a.id, b.id));
  }

  const columnsFor = (rows: TraceGroupRun[]): Column<TraceGroupRun>[] => [
    {
      key: 'pick',
      header: '',
      shrink: true,
      render: (r) => {
        const checked = picked.some((p) => p.id === r.id);
        return (
          // Own click target so ticking a run doesn't also open it.
          <label
            onClick={(e) => e.stopPropagation()}
            className="-m-2 flex cursor-pointer p-2"
          >
            <input
              type="checkbox"
              checked={checked}
              disabled={!checked && picked.length >= 2}
              onChange={() => togglePicked(r)}
              aria-label={`Select ${w.one} to compare`}
            />
          </label>
        );
      }
    },
    ...runColumns(rows, summaryQuery.data?.group?.p95DurationMs ?? null, w.One)
  ];

  const enabled = !!teamId && !!projectSlug && !!name && ready;
  const groupParams = {
    from,
    to,
    timezone,
    name,
    environment,
    filter,
    match,
    portalSlug
  };

  const summaryQuery = useQuery({
    queryKey: queryKeys.traceGroupSummary(teamId!, projectSlug!, portalSlug, {
      from,
      to,
      timezone,
      name,
      environment,
      filter,
      match
    }),
    queryFn: async ({ signal }) => {
      const token = await getToken();
      if (!token) {
        throw new Error('Not authenticated');
      }
      return getTraceGroupSummary(token, teamId!, projectSlug!, {
        ...groupParams,
        signal
      });
    },
    enabled
  });

  const runsQuery = useQuery({
    queryKey: queryKeys.traceGroupRuns(teamId!, projectSlug!, portalSlug, {
      from,
      to,
      timezone,
      name,
      environment,
      filter,
      match,
      status: search.status,
      page
    }),
    queryFn: async ({ signal }) => {
      const token = await getToken();
      if (!token) {
        throw new Error('Not authenticated');
      }
      return getTraceGroupRuns(token, teamId!, projectSlug!, {
        ...groupParams,
        status: search.status,
        page,
        signal
      });
    },
    enabled,
    // Keeps the current page on screen while the next one loads.
    placeholderData: keepPreviousData
  });

  // Back to the list with this page's window and filters.
  const toTraces = () =>
    navigate({
      ...tracesTarget(false),
      search: memory.backToListSearch({
        ...periodSearch,
        filter: filter.length ? filter : undefined,
        match: filter.length ? match : undefined
      })
    });

  // The same workflow in another environment, keeping window and filters.
  function switchEnvironment(env: string) {
    memory.setEnvironment(env);
    navigate(traceGroupTarget(name, env, { ...periodSearch, filter, match }));
  }
  const canSwitchEnvironment =
    !!environment &&
    environments.includes(environment) &&
    environments.length > 1;

  // Resets to page 1. Replaces, so Back leaves the group.
  function setSearch(updates: Partial<TraceGroupSearch>) {
    navigate({
      ...traceGroupTarget(name, environment),
      search: (prev: unknown) => ({
        ...(prev as TraceGroupSearch),
        page: undefined,
        ...updates
      }),
      replace: true
    });
  }

  function setFilter(next: string[]) {
    setSearch({ filter: next.length ? next : undefined });
  }

  useEffect(() => {
    if (!name) {
      navigate({ ...tracesTarget(false), search: { page: 1 }, replace: true });
    }
    // Only a missing name should bounce - tracesTarget is rebuilt each render.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [name]);

  if (!name) {
    return null;
  }

  const summary = summaryQuery.data;
  const group = summary?.group ?? null;
  const runs = runsQuery.data;

  // Counts come from roll-ups, which outlive the runs, so the list can be
  // shorter than its count. A placeholder list is stale, so it isn't compared.
  const counted = statusCount(group, search.status);
  const expired =
    runs && !runsQuery.isPlaceholderData && counted !== undefined
      ? Math.max(0, counted - runs.meta.total)
      : 0;
  const expiredNote =
    expired === 1
      ? `1 older ${w.one} has expired and isn't listed.`
      : `${expired.toLocaleString()} older ${w.many} have expired and aren't listed.`;

  return (
    <>
      <PageHeader
        breadcrumbs={[{ label: 'Traces', onClick: toTraces }, { label: name }]}
        title={name}
        badges={
          environment &&
          !canSwitchEnvironment && (
            <EnvironmentBadge environment={environment} />
          )
        }
        toolbar={
          <div className="flex flex-wrap items-center gap-3">
            {(filterKeys.length > 0 ||
              filter.length > 0 ||
              canSwitchEnvironment) && (
              <SearchBar
                showName={false}
                metaFilters={metaFilters}
                onMetaFiltersChange={(f) => setFilter(formatMetaFilters(f))}
                match={match ?? 'all'}
                onMatchChange={(m) =>
                  setSearch({ match: m === 'any' ? 'any' : undefined })
                }
                metaKeys={filterKeys}
                envSelect={
                  canSwitchEnvironment && (
                    <EnvironmentPicker
                      environments={environments}
                      value={environment!}
                      onChange={switchEnvironment}
                      includeAll={false}
                      align="left"
                    />
                  )
                }
              />
            )}
            <div className="ml-auto flex flex-wrap items-center gap-2">
              <StatusFilter
                group={group}
                value={search.status}
                onChange={(status) => setSearch({ status })}
              />
              <PeriodPicker
                value={period}
                onChange={(p) => setSearch(periodToSearch(p))}
                today={today}
              />
              <RefreshButton queries={[summaryQuery, runsQuery]} />
            </div>
          </div>
        }
      />

      <PageBody className="gap-5">
        {/* Nothing loads without the project's timezone. */}
        {summaryQuery.isError || project.isError ? (
          <ErrorMessage message="Couldn't load this group." variant="banner" />
        ) : summaryQuery.isPending ? (
          <Skeleton className="h-5 w-96 max-w-full" />
        ) : !group || !summary ? (
          <EmptyState
            title={`No ${w.many} in this range`}
            description={`Nothing matching this group ran ${describePeriod(period, today)}, or its ${w.many} have expired.`}
          />
        ) : (
          <>
            <div className="flex flex-col gap-4">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
                  <h2
                    className={
                      portal
                        ? 'text-lg font-semibold tracking-[-0.01em] text-text-primary'
                        : 'text-base font-semibold tracking-[-0.01em] text-text-primary'
                    }
                  >
                    {w.Many}
                  </h2>
                  {picked.length === 0 && <GroupStats group={group} />}
                  <ChartsToggle open={summaryOpen} onToggle={toggleSummary} />
                  {picked.length === 1 && (
                    <span className="text-xs text-text-muted">
                      Select one more {w.one} to compare
                    </span>
                  )}
                  {picked.length === 2 && (
                    <Button onClick={comparePicked} size="sm">
                      <GitCompareArrows size={14} />
                      Compare 2 {w.many}
                    </Button>
                  )}
                  {picked.length > 0 && (
                    <button
                      onClick={() => setPicked([])}
                      className="text-xs text-text-muted transition-colors hover:text-text-primary"
                    >
                      Clear selection
                    </button>
                  )}
                </div>
              </div>

              {summaryOpen && (
                <div
                  className={`grid lg:grid-cols-[minmax(0,2fr)_minmax(0,1fr)] ${portal ? 'gap-x-8 gap-y-6' : 'gap-4'}`}
                >
                  <ActivityCard
                    group={group}
                    summary={summary}
                    from={from}
                    to={to}
                    today={today}
                  />
                  <TagsCard
                    tags={summary.tags}
                    runs={group.total}
                    // Only a new key adds a filter, so only it can pass the limit.
                    canSelect={(key) =>
                      metaFilters.some((f) => f.key === key) ||
                      countMetaFilters(metaFilters) < MAX_META_FILTERS
                    }
                    onSelect={(key, value) =>
                      setFilter([
                        ...filter.filter((f) => !f.startsWith(`${key}:`)),
                        `${key}:${value}`
                      ])
                    }
                  />
                </div>
              )}

              {runsQuery.isError ? (
                <ErrorMessage
                  message={`Couldn't load ${w.many}.`}
                  variant="banner"
                />
              ) : !runs ? (
                <TableSkeleton columns={6} />
              ) : runs.data.length === 0 ? (
                <p className="py-8 text-center text-sm text-text-muted">
                  {expired > 0 ? (
                    expiredNote
                  ) : (
                    <>
                      No{' '}
                      {search.status === 'error'
                        ? 'errored '
                        : search.status === 'warn'
                          ? 'warning '
                          : ''}
                      {w.many} in this range.
                    </>
                  )}
                </p>
              ) : (
                <div
                  className={`transition-opacity ${runsQuery.isPlaceholderData ? 'opacity-60' : ''}`}
                >
                  <Table
                    columns={columnsFor(runs.data)}
                    rows={runs.data}
                    rowKey={(r) => r.id}
                    onRowClick={(r) => navigate(traceDetailTarget(r.id, false))}
                  />
                  {runs.meta.totalPages > 1 && (
                    <Pagination
                      page={page}
                      totalPages={runs.meta.totalPages}
                      total={runs.meta.total}
                      pageSize={runs.meta.pageSize}
                      onPageChange={(p) =>
                        setSearch({ page: p > 1 ? p : undefined })
                      }
                    />
                  )}
                  {expired > 0 && (
                    <p className="mt-3 text-xs text-text-muted">
                      {expiredNote}
                    </p>
                  )}
                </div>
              )}
            </div>
          </>
        )}
      </PageBody>
    </>
  );
}
