import { useState, useMemo } from 'react';

import Button from '@/components/Button';
import EnvironmentPicker from '@/components/EnvironmentPicker';
import PageHeader, { PageBody } from '@/components/PageHeader';
import PeriodPicker from '@/components/PeriodPicker';
import RefreshButton from '@/components/RefreshButton';
import { useMinLoadingTime } from '@/components/Skeleton';
import TraceGroupTable from '@/components/TraceGroupTable';
import TraceStatusChart from '@/components/TraceStatusChart';
import { usePortalAwareNav } from '@/hooks/usePortalAwareNav';
import {
  useProjectDays,
  useTraceDailyStats,
  useTraceEnvironments,
  useTraceGroups
} from '@/hooks/useTraceData';
import EmptyState from '@/components/EmptyState';
import {
  DEFAULT_PERIOD,
  describePeriod,
  formatDay,
  periodToSearch,
  samePeriod,
  type TracePeriod
} from '@/utils/traceRange';

function StatCard({
  label,
  value,
  sub,
  color
}: {
  label: string;
  value: string | number;
  sub?: string;
  color?: string;
}) {
  return (
    <div className="card px-4 py-4">
      <p className="text-xs font-medium text-text-muted">{label}</p>
      <p
        className={`mt-1 text-2xl font-semibold ${color ?? 'text-text-primary'}`}
      >
        {value}
      </p>
      {sub && <p className="mt-0.5 text-xs text-text-muted">{sub}</p>}
    </div>
  );
}

export default function SummariesPage() {
  const { navigate, traceGroupTarget } = usePortalAwareNav();

  const [period, setPeriod] = useState<TracePeriod>(DEFAULT_PERIOD);
  const [selectedEnv, setSelectedEnv] = useState<string>('');

  const {
    project: projectQuery,
    from,
    to,
    today,
    timezone,
    ready
  } = useProjectDays(period);
  const range = { from, to, timezone, environment: selectedEnv || undefined };

  const environments = useTraceEnvironments().data ?? [];
  const dailyQuery = useTraceDailyStats(range, ready);
  const alarmGroupsQuery = useTraceGroups(range, ready);

  const showSkeleton = useMinLoadingTime(
    dailyQuery.isPending || alarmGroupsQuery.isPending
  );
  const rows = useMemo(() => dailyQuery.data ?? [], [dailyQuery.data]);

  const stats = useMemo(() => {
    let total = 0,
      spans = 0,
      errors = 0,
      warns = 0;
    for (const r of rows) {
      total += r.total;
      spans += r.totalSpans;
      errors += r.errorCount;
      warns += r.warnCount;
    }
    return { total, spans, errors, warns };
  }, [rows]);

  const chartData = useMemo(
    () =>
      rows.map((r) => ({
        date: formatDay(r.date, today, { weekday: false }),
        ok: r.total - r.errorCount - r.warnCount,
        warn: r.warnCount,
        error: r.errorCount
      })),
    [rows, today]
  );

  // One row per pattern, not per occurrence.
  const alarmGroups = useMemo(
    () =>
      (alarmGroupsQuery.data ?? [])
        .filter((g) => g.errorCount + g.warnCount > 0)
        .sort(
          (a, b) => b.errorCount + b.warnCount - (a.errorCount + a.warnCount)
        ),
    [alarmGroupsQuery.data]
  );

  const isEmpty = !showSkeleton && rows.length === 0;
  // Empty on the default period across all environments means nothing sent yet.
  const nothingSent =
    isEmpty && samePeriod(period, DEFAULT_PERIOD) && !selectedEnv;

  return (
    <>
      <PageHeader
        title="Summaries"
        subtitle="Trace activity and recurring alarm patterns."
      />
      <PageBody>
        {!showSkeleton && !projectQuery.isError && (
          // Shown even over a quiet period, so there's a way to another.
          <div className="flex flex-wrap items-center justify-between gap-3">
            <EnvironmentPicker
              environments={environments}
              value={selectedEnv}
              onChange={setSelectedEnv}
              align="left"
            />
            <div className="ml-auto flex items-center gap-2">
              <PeriodPicker value={period} onChange={setPeriod} today={today} />
              <RefreshButton queries={[dailyQuery, alarmGroupsQuery]} />
            </div>
          </div>
        )}

        {projectQuery.isError ? (
          <EmptyState
            ghost="none"
            title="Couldn't load this project"
            description="Summaries need the project's report timezone to load."
            action={
              <Button
                variant="secondary"
                onClick={() => projectQuery.refetch()}
              >
                Retry
              </Button>
            }
          />
        ) : nothingSent ? (
          <EmptyState
            title="No summaries yet"
            description="Send some traces to see activity here."
          />
        ) : isEmpty ? (
          <EmptyState
            ghost="none"
            title="No traces in this period"
            description={`Nothing ran ${describePeriod(period, today)}. Choose other days to look elsewhere.`}
          />
        ) : showSkeleton ? (
          <div className="flex flex-col gap-6">
            <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
              {[...Array(4)].map((_, i) => (
                <div key={i} className="h-20 animate-pulse card" />
              ))}
            </div>
            <div className="h-52 animate-pulse card" />
          </div>
        ) : (
          <>
            <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
              <StatCard
                label="Total traces"
                value={stats.total.toLocaleString()}
              />
              <StatCard
                label="Total spans"
                value={stats.spans.toLocaleString()}
              />
              <StatCard
                label="Error traces"
                value={stats.errors.toLocaleString()}
                sub={
                  stats.total > 0
                    ? `${Math.round((stats.errors / stats.total) * 100)}%`
                    : undefined
                }
                color={stats.errors > 0 ? 'text-danger' : undefined}
              />
              <StatCard
                label="Warn traces"
                value={stats.warns.toLocaleString()}
                sub={
                  stats.total > 0
                    ? `${Math.round((stats.warns / stats.total) * 100)}%`
                    : undefined
                }
                color={stats.warns > 0 ? 'text-warning' : undefined}
              />
            </div>

            {chartData.length > 0 && (
              <div className="card p-4">
                <p className="mb-4 text-sm font-medium text-text-secondary">
                  Traces per day
                </p>
                <TraceStatusChart data={chartData} />
              </div>
            )}

            {alarmGroups.length > 0 && (
              <div>
                <p className="mb-2 text-sm font-medium text-text-secondary">
                  In alarm ({alarmGroups.length})
                </p>
                <TraceGroupTable
                  groups={alarmGroups}
                  showIssues
                  onRowClick={(g) =>
                    navigate(
                      traceGroupTarget(
                        g.name,
                        g.environment,
                        periodToSearch(period)
                      )
                    )
                  }
                />
              </div>
            )}
            <p className="text-xs text-text-muted">
              Data shown for {timezone}.
            </p>
          </>
        )}
      </PageBody>
    </>
  );
}
