import { useMemo, useState } from 'react';
import { Check, ChevronRight } from 'lucide-react';

import ErrorMessage from '@/components/ErrorMessage';
import { useMinLoadingTime } from '@/components/Skeleton';
import DailyChart, { DailyChartLegend } from '@/components/portal/DailyChart';
import EnvironmentPicker from '@/components/EnvironmentPicker';
import FigureBand from '@/components/portal/FigureBand';
import PortalPanel from '@/components/portal/PortalPanel';
import PeriodPicker from '@/components/PeriodPicker';
import RefreshButton from '@/components/RefreshButton';
import StatusHeadline, { StatusPill } from '@/components/portal/StatusHeadline';
import { usePortalAwareNav } from '@/hooks/usePortalAwareNav';
import {
  useProjectDays,
  useTraceDailyStats,
  useTraceEnvironments,
  useTraceGroups
} from '@/hooks/useTraceData';
import { describeDays, fillDays, plural } from '@/utils/portalStatus';
import {
  DEFAULT_PERIOD,
  periodToSearch,
  type TracePeriod
} from '@/utils/traceRange';

export default function PortalSummariesPage() {
  const { navigate, traceGroupTarget } = usePortalAwareNav();
  const [period, setPeriod] = useState<TracePeriod>(DEFAULT_PERIOD);
  const [environment, setEnvironment] = useState('');

  const { project, from, to, today, timezone, ready } = useProjectDays(period);
  const range = { from, to, timezone, environment: environment || undefined };

  const dailyQuery = useTraceDailyStats(range, ready);
  const groupsQuery = useTraceGroups(range, ready);
  const environments = useTraceEnvironments().data ?? [];

  const showSkeleton = useMinLoadingTime(
    project.isPending || dailyQuery.isPending || groupsQuery.isPending
  );
  const days = useMemo(
    () => fillDays(dailyQuery.data ?? [], from, to),
    [dailyQuery.data, from, to]
  );
  const totals = days.reduce(
    (t, d) => ({
      runs: t.runs + d.total,
      errors: t.errors + d.errorCount,
      warns: t.warns + d.warnCount
    }),
    { runs: 0, errors: 0, warns: 0 }
  );
  const spans = (dailyQuery.data ?? []).reduce((n, d) => n + d.totalSpans, 0);
  const share = (n: number) =>
    totals.runs ? `, ${Math.round((n / totals.runs) * 100)}% of runs` : '';

  // One line per failing workflow, not per run, worst first.
  const issues = useMemo(
    () =>
      (groupsQuery.data ?? [])
        .filter((g) => g.errorCount + g.warnCount > 0)
        .sort(
          (a, b) => b.errorCount - a.errorCount || b.warnCount - a.warnCount
        ),
    [groupsQuery.data]
  );

  const stale = dailyQuery.isPlaceholderData || groupsQuery.isPlaceholderData;

  if (project.isError || dailyQuery.isError) {
    return (
      <ErrorMessage
        message="Summaries couldn't be loaded. Refresh the page to try again."
        variant="banner"
      />
    );
  }

  if (showSkeleton) {
    return (
      <div className="flex flex-col gap-4">
        <div className="h-16 animate-pulse rounded-surface bg-text-primary/[0.05]" />
        <div className="h-28 animate-pulse rounded-surface bg-text-primary/[0.04]" />
        <div className="grid gap-4 xl:grid-cols-[minmax(0,3fr)_minmax(0,2fr)]">
          <div className="h-72 animate-pulse rounded-surface bg-text-primary/[0.04]" />
          <div className="h-72 animate-pulse rounded-surface bg-text-primary/[0.04]" />
        </div>
      </div>
    );
  }

  return (
    <div className="flex flex-col gap-4 pb-12">
      <StatusHeadline
        status={describeDays(days, period, today)}
        showPill={false}
        aside={
          <div className="flex flex-wrap items-center gap-2">
            <EnvironmentPicker
              environments={environments}
              value={environment}
              onChange={setEnvironment}
            />
            <PeriodPicker value={period} onChange={setPeriod} today={today} />
            <RefreshButton queries={[dailyQuery, groupsQuery]} />
          </div>
        }
      />

      <div
        className={`flex flex-col gap-4 transition-opacity ${stale ? 'opacity-60' : ''}`}
      >
        <FigureBand
          label="Totals for the period"
          figures={[
            {
              label: 'Runs',
              value: totals.runs.toLocaleString(),
              note: 'Each time a workflow ran in this period.'
            },
            {
              label: 'Steps recorded',
              value: spans.toLocaleString(),
              note: 'The individual steps those runs took on the way to a result.'
            },
            {
              label: `Failed${totals.errors ? share(totals.errors) : ''}`,
              value: totals.errors.toLocaleString(),
              note: 'Runs where a step reported an error.',
              tone: totals.errors ? 'danger' : 'quiet'
            },
            // A run that also failed is counted as failed, not here.
            {
              label: `With warnings${totals.warns ? share(totals.warns) : ''}`,
              value: totals.warns.toLocaleString(),
              note: 'Runs that finished but flagged something to check.',
              tone: totals.warns ? 'warning' : 'quiet'
            }
          ]}
        />
        <div className="grid items-start gap-4 xl:grid-cols-[minmax(0,3fr)_minmax(0,2fr)]">
          <PortalPanel
            title="Runs per day"
            aside={<DailyChartLegend days={days} />}
          >
            <DailyChart days={days} today={today} />
          </PortalPanel>

          <PortalPanel
            title="Failures and warnings"
            aside={
              issues.length > 0 && (
                <p className="text-[13px] text-text-muted">
                  Most failures first
                </p>
              )
            }
          >
            {groupsQuery.isError ? (
              <div className="mt-3">
                <ErrorMessage
                  message="Failures and warnings couldn't be loaded. Refresh the page to try again."
                  variant="banner"
                />
              </div>
            ) : issues.length === 0 ? (
              <p className="mt-3 flex items-center gap-2.5 border-t border-border pt-4 text-sm text-text-secondary">
                <Check
                  size={17}
                  strokeWidth={2.4}
                  className="shrink-0 text-success"
                />
                Nothing failed or warned in this period.
              </p>
            ) : (
              <ul className="mt-3">
                {issues.map((g) => (
                  <li
                    key={`${g.name} ${g.environment ?? ''}`}
                    className="border-t border-border"
                  >
                    <button
                      type="button"
                      onClick={() =>
                        navigate(
                          traceGroupTarget(
                            g.name,
                            g.environment,
                            periodToSearch(period)
                          )
                        )
                      }
                      className="-mx-2 grid w-[calc(100%+1rem)] grid-cols-[minmax(0,1fr)_auto_auto] items-center gap-4 rounded-control px-2 py-3 text-left transition-colors hover:bg-text-primary/[0.035] focus-visible:outline-2 focus-visible:outline-accent"
                    >
                      <div className="min-w-0">
                        <p className="truncate text-[15px] font-semibold text-text-primary">
                          {g.topReason ?? g.name}
                        </p>
                        <p className="mt-1 truncate text-[13px] text-text-secondary">
                          {g.topReason ? g.name : 'No reason was given'}
                          {g.environment ? `, ${g.environment}` : ''}
                        </p>
                      </div>
                      <div className="flex flex-wrap justify-end gap-1.5">
                        {g.errorCount > 0 && (
                          <StatusPill tone="error">
                            {g.errorCount.toLocaleString()} failed
                          </StatusPill>
                        )}
                        {g.warnCount > 0 && (
                          <StatusPill tone="warn">
                            {plural(g.warnCount, 'warning')}
                          </StatusPill>
                        )}
                      </div>
                      <ChevronRight
                        aria-hidden
                        size={16}
                        className="text-text-muted"
                      />
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </PortalPanel>
        </div>
      </div>

      <p className="text-xs text-text-muted">
        Days run midnight to midnight, {timezone.replace(/_/g, ' ')} time.
      </p>
    </div>
  );
}
