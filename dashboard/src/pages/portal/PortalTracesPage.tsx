import { useEffect, useMemo } from 'react';
import { useSearch } from '@tanstack/react-router';

import ErrorMessage from '@/components/ErrorMessage';
import SearchBar from '@/components/SearchBar';
import { formatMetaFilters, parseMetaFilters } from '@/utils/metaFilters';
import { TableSkeleton, useMinLoadingTime } from '@/components/Skeleton';
import DailyStrip from '@/components/portal/DailyStrip';
import { portalPanelClass } from '@/components/portal/panel';
import EnvironmentPicker from '@/components/EnvironmentPicker';
import PeriodPicker from '@/components/PeriodPicker';
import RefreshButton from '@/components/RefreshButton';
import PortalTraceList from '@/components/portal/PortalTraceList';
import TraceGroupNotices from '@/components/TraceGroupNotices';
import StatusHeadline from '@/components/portal/StatusHeadline';
import { usePortalAwareNav } from '@/hooks/usePortalAwareNav';
import { useTraceMemory } from '@/hooks/useTraceMemory';
import {
  useProjectDays,
  useTraceDailyStats,
  useTraceEnvironments,
  useTraceFilterKeys,
  useTraceGroups
} from '@/hooks/useTraceData';
import { describeTraces, fillDays } from '@/utils/portalStatus';
import type { TraceGroup } from '@/types/traceGroup';
import {
  periodFromSearch,
  periodToSearch,
  type TraceRangeDays
} from '@/utils/traceRange';

type TracesSearch = {
  page?: number;
  name?: string;
  env?: string;
  filter?: string[];
  // Absent means all filters must match.
  match?: 'any';
  range?: TraceRangeDays;
  from?: string;
  to?: string;
};

// Clients see workflows first; individual runs are one click further in.
export default function PortalTracesPage() {
  const { navigate, tracesTarget, traceGroupTarget } = usePortalAwareNav();
  const search = useSearch({ strict: false }) as TracesSearch;
  const memory = useTraceMemory();
  const environmentsQuery = useTraceEnvironments();
  const environments = environmentsQuery.data ?? [];
  const nameSearch = search.name ?? '';
  // The URL's, else the last picked, unless it no longer exists.
  const environment =
    search.env ??
    (environmentsQuery.data && !environments.includes(memory.environment)
      ? ''
      : memory.environment);
  const filterStrings = search.filter ?? [];
  const period = periodFromSearch(search);
  const metaFilters = parseMetaFilters(filterStrings);
  const filter = formatMetaFilters(metaFilters);
  const match = search.match;

  function setSearch(updates: Partial<TracesSearch>) {
    navigate({
      ...tracesTarget(false),
      search: (prev: unknown) => ({
        ...(prev as TracesSearch),
        ...updates,
        page: 1
      }),
      replace: true
    });
  }

  const { setEnvironment } = memory;
  useEffect(() => {
    if (search.env !== undefined) {
      setEnvironment(search.env);
    }
  }, [search.env, setEnvironment]);

  const { saveListSearch } = memory;
  useEffect(() => {
    saveListSearch({
      name: search.name,
      filter: search.filter,
      match: search.match,
      range: search.range,
      from: search.from,
      to: search.to
    });
  }, [
    search.name,
    search.filter,
    search.match,
    search.range,
    search.from,
    search.to,
    saveListSearch
  ]);

  // Shared by everything here and the group page, so the numbers agree.
  const { project, from, to, today, dayCount, timezone, ready } =
    useProjectDays(period);
  const range = { from, to, timezone, environment: environment || undefined };
  const groupsQuery = useTraceGroups(
    {
      ...range,
      filter,
      match
    },
    ready
  );
  const dailyQuery = useTraceDailyStats(range, ready);
  const filterKeys = (useTraceFilterKeys().data ?? []).filter(
    (k) => k !== 'environment'
  );

  const showSkeleton = useMinLoadingTime(groupsQuery.isPending);
  const allGroups = groupsQuery.data ?? [];
  const groups = nameSearch
    ? allGroups.filter((g) =>
        g.name.toLowerCase().includes(nameSearch.toLowerCase())
      )
    : allGroups;
  const status = describeTraces(groups, period, today);
  const days = useMemo(
    () => fillDays(dailyQuery.data ?? [], from, to),
    [dailyQuery.data, from, to]
  );
  // Daily counts can't take metadata filters or a name search, so hide the
  // strip rather than disagree with the list.
  const showStrip =
    !!dailyQuery.data && metaFilters.length === 0 && !nameSearch;
  const hasSearch = !!nameSearch || metaFilters.length > 0 || !!environment;
  const quietPeriod = allGroups.length === 0 && !hasSearch;

  const openGroup = (g: TraceGroup) =>
    navigate(
      traceGroupTarget(g.name, g.environment, {
        ...periodToSearch(period),
        filter,
        match
      })
    );

  const stale = groupsQuery.isPlaceholderData || dailyQuery.isPlaceholderData;

  // Nothing loads without the project's timezone.
  if (groupsQuery.isError || project.isError) {
    return (
      <ErrorMessage
        message="Traces couldn't be loaded. Refresh the page to try again."
        variant="banner"
      />
    );
  }

  if (showSkeleton) {
    return (
      <div className="flex flex-col gap-4">
        <div className="h-16 animate-pulse rounded-surface bg-text-primary/[0.05]" />
        <div className="h-28 animate-pulse rounded-surface bg-text-primary/[0.04]" />
        <TableSkeleton columns={4} />
      </div>
    );
  }

  return (
    <div className="pb-12">
      <div className={`transition-opacity ${stale ? 'opacity-60' : ''}`}>
        <StatusHeadline status={status} />
        {showStrip && (
          <div className={`${portalPanelClass} mt-4 px-4 pb-3 pt-4 sm:px-5`}>
            <DailyStrip days={days} today={today} />
          </div>
        )}
      </div>

      <div className="mt-4 flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0 flex-1">
          <SearchBar
            nameSearch={nameSearch}
            onNameChange={(v) => setSearch({ name: v || undefined })}
            metaFilters={metaFilters}
            onMetaFiltersChange={(f) =>
              setSearch({
                filter: f.length ? formatMetaFilters(f) : undefined
              })
            }
            match={match ?? 'all'}
            onMatchChange={(m) =>
              setSearch({ match: m === 'any' ? 'any' : undefined })
            }
            metaKeys={filterKeys}
            placeholder="Search traces"
            envSelect={
              <EnvironmentPicker
                environments={environments}
                value={environment}
                onChange={(env) => {
                  setEnvironment(env);
                  setSearch({ env: env || undefined });
                }}
                align="left"
              />
            }
          />
        </div>
        <div className="flex items-center gap-2">
          <PeriodPicker
            value={period}
            onChange={(p) => setSearch(periodToSearch(p))}
            today={today}
          />
          <RefreshButton queries={[groupsQuery, dailyQuery]} />
        </div>
      </div>

      <div className={`transition-opacity ${stale ? 'opacity-60' : ''}`}>
        {groups.length === 0 ? (
          <p
            className={`${portalPanelClass} mt-4 px-5 py-8 text-sm text-text-secondary`}
          >
            {quietPeriod
              ? 'days' in period && period.days < 30
                ? 'Nothing ran in this period. Choose a longer one to look further back.'
                : 'Nothing ran in this period.'
              : 'No traces match your search. Try a shorter name, or clear the filters.'}
          </p>
        ) : (
          <>
            <div className="mt-4">
              <TraceGroupNotices groups={groups} onOpen={openGroup} />
            </div>
            <PortalTraceList
              groups={groups}
              dayCount={dayCount}
              onOpen={openGroup}
            />
          </>
        )}
      </div>
    </div>
  );
}
