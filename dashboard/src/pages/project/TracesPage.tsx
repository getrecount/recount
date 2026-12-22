import { useEffect } from 'react';
import { useAuth } from '@/auth';
import { useSearch, Link } from '@tanstack/react-router';
import { AlertTriangle, FlaskConical, Info } from 'lucide-react';
import { useQuery } from '@tanstack/react-query';

import EmptyState from '@/components/EmptyState';
import { DOCS_URL } from '@/config';
import EnvironmentBadge from '@/components/EnvironmentBadge';
import EnvironmentPicker from '@/components/EnvironmentPicker';
import ErrorMessage from '@/components/ErrorMessage';
import { buttonClassName } from '@/components/Button';
import RefreshButton from '@/components/RefreshButton';
import ExpiryLabel from '@/components/ExpiryLabel';
import PageHeader, { PageBody } from '@/components/PageHeader';
import Pagination from '@/components/Pagination';
import { TableSkeleton, useMinLoadingTime } from '@/components/Skeleton';
import Table, { type Column } from '@/components/Table';
import TraceGroupNotices from '@/components/TraceGroupNotices';
import TraceGroupTable from '@/components/TraceGroupTable';
import PeriodPicker from '@/components/PeriodPicker';
import SearchBar from '@/components/SearchBar';
import SegmentedControl from '@/components/SegmentedControl';
import { formatMetaFilters, parseMetaFilters } from '@/utils/metaFilters';
import { getTraces } from '@/api/traces';
import { queryKeys } from '@/api/queryKeys';
import { useResolvedTeamId } from '@/contexts/TeamContext';
import { useRouteSlugs } from '@/contexts/PortalBrandingContext';
import { usePortalAwareNav } from '@/hooks/usePortalAwareNav';
import {
  useProjectDays,
  useTraceEnvironments,
  useTraceFilterKeys,
  useTraceGroups
} from '@/hooks/useTraceData';
import { useTraceMemory } from '@/hooks/useTraceMemory';
import { formatDuration, formatRelativeTime } from '@/utils/format';
import SandboxOnboarding from '@/components/SandboxOnboarding';
import Badge from '@/components/Badge';
import type { Trace } from '@/types/trace';
import {
  DEFAULT_PERIOD,
  describePeriod,
  periodFromSearch,
  periodToSearch,
  samePeriod,
  type TraceRangeDays
} from '@/utils/traceRange';
import { useTraceWord } from '@/hooks/useTraceWord';

type TracesSearch = {
  page?: number;
  name?: string;
  env?: string;
  filter?: string[];
  // Absent means all filters must match.
  match?: 'any';
  view?: 'grouped' | 'all';
  range?: TraceRangeDays;
  from?: string;
  to?: string;
};

const columns: Column<Trace>[] = [
  {
    key: 'name',
    header: 'Name',
    render: (t) => (
      <span className="flex items-center gap-2">
        <span className="font-medium">{t.name}</span>
        {t.environment && <EnvironmentBadge environment={t.environment} />}
        {t.alertStatus && (
          <AlertTriangle
            size={12}
            className={
              t.alertStatus === 'error' ? 'text-danger' : 'text-warning'
            }
          />
        )}
      </span>
    )
  },
  {
    key: 'duration',
    header: 'Duration',
    render: (t) => (
      <span className="text-text-secondary">
        {formatDuration(t.durationMs)}
      </span>
    )
  },
  {
    key: 'dateCreated',
    header: 'Created',
    render: (t) => formatRelativeTime(t.dateCreated)
  },
  {
    key: 'dateExpires',
    header: 'Expires',
    render: (t) => (
      <ExpiryLabel date={t.dateExpires} className="text-text-muted" />
    )
  }
];

export default function TracesPage({ sandbox = false }: { sandbox?: boolean }) {
  const { projectSlug, portalSlug } = useRouteSlugs();
  const w = useTraceWord();
  const teamId = useResolvedTeamId();
  const { getToken } = useAuth();
  const { navigate, tracesTarget, traceDetailTarget, traceGroupTarget } =
    usePortalAwareNav();

  const rawSearch = useSearch({ strict: false }) as TracesSearch;
  const memory = useTraceMemory(sandbox);
  const filterKeysQuery = useTraceFilterKeys(sandbox);
  const environmentsQuery = useTraceEnvironments(sandbox);
  const page = rawSearch.page ?? 1;
  const nameSearch = rawSearch.name ?? '';
  // The URL's, else the last picked, unless it no longer exists.
  const environment =
    rawSearch.env ??
    (environmentsQuery.data &&
    !environmentsQuery.data.includes(memory.environment)
      ? ''
      : memory.environment);
  const filterStrings = rawSearch.filter ?? [];
  const period = periodFromSearch(rawSearch);
  // Sandbox runs are short-lived debug runs, so never grouped.
  const view = sandbox ? 'all' : (rawSearch.view ?? 'grouped');
  const metaFilters = parseMetaFilters(filterStrings);
  const filter = formatMetaFilters(metaFilters);
  const match = rawSearch.match;
  const hasSearch = !!nameSearch || metaFilters.length > 0 || !!environment;

  function setSearch(updates: Partial<TracesSearch>, replace = true) {
    const target = tracesTarget(sandbox);
    navigate({
      ...target,
      search: (prev: unknown) => {
        const next = { ...(prev as TracesSearch), ...updates };
        return { ...next, page: next.page ?? 1 };
      },
      replace
    });
  }

  const { setEnvironment } = memory;
  useEffect(() => {
    if (rawSearch.env !== undefined) {
      setEnvironment(rawSearch.env);
    }
  }, [rawSearch.env, setEnvironment]);

  const { saveListSearch } = memory;
  useEffect(() => {
    saveListSearch({
      name: rawSearch.name,
      filter: rawSearch.filter,
      match: rawSearch.match,
      range: rawSearch.range,
      from: rawSearch.from,
      to: rawSearch.to,
      view: rawSearch.view
    });
  }, [
    rawSearch.name,
    rawSearch.filter,
    rawSearch.match,
    rawSearch.range,
    rawSearch.from,
    rawSearch.to,
    rawSearch.view,
    saveListSearch
  ]);

  // The environment is sent as a filter, so it's also subject to `match`.
  const listFilter = environment
    ? [...filter, `environment:${environment}`]
    : filter;

  const tracesQuery = useQuery({
    queryKey: queryKeys.traces(teamId!, projectSlug!, portalSlug, {
      page,
      search: nameSearch || undefined,
      sandbox,
      filter: listFilter,
      match
    }),
    queryFn: async ({ signal }) => {
      const token = await getToken();
      if (!token) {
        throw new Error('Not authenticated');
      }
      return getTraces(token, teamId!, projectSlug!, {
        page,
        search: nameSearch || undefined,
        sandbox,
        filter: listFilter,
        match,
        portalSlug,
        signal
      });
    },
    enabled: !!teamId && !!projectSlug && view === 'all',
    // An empty sandbox polls until a first trace arrives.
    refetchInterval: (query) =>
      sandbox && !hasSearch && page === 1 && query.state.data?.data.length === 0
        ? 5000
        : false
  });

  // Project timezone, matching the group page each row opens.
  const { project, from, to, today, timezone, ready } = useProjectDays(period);

  const groupsQuery = useTraceGroups(
    {
      from,
      to,
      timezone,
      environment: environment || undefined,
      filter,
      match
    },
    view === 'grouped' && ready
  );

  // Grouped needs the project's timezone; fail visibly rather than load forever.
  const groupsFailed =
    view === 'grouped' && (groupsQuery.isError || project.isError);
  const showSkeleton = useMinLoadingTime(
    view === 'all'
      ? tracesQuery.isPending
      : groupsQuery.isPending && !groupsFailed
  );
  const traces = tracesQuery.data?.data ?? [];
  const paginationMeta = tracesQuery.data?.meta;
  const allGroups = groupsQuery.data ?? [];
  const groups = nameSearch
    ? allGroups.filter((g) =>
        g.name.toLowerCase().includes(nameSearch.toLowerCase())
      )
    : allGroups;
  // Grouped, judged on the default period only, so a quiet picked period
  // keeps its controls.
  const isEmpty =
    !showSkeleton &&
    !groupsFailed &&
    (view === 'all'
      ? traces.length === 0
      : groups.length === 0 && samePeriod(period, DEFAULT_PERIOD)) &&
    page === 1 &&
    !hasSearch;

  function openGroup(name: string, groupEnvironment: string | null) {
    navigate(
      traceGroupTarget(name, groupEnvironment, {
        ...periodToSearch(period),
        filter,
        match
      })
    );
  }

  const activeQuery = view === 'all' ? tracesQuery : groupsQuery;

  return (
    <>
      <PageHeader
        title="Traces"
        badges={sandbox && <Badge label="Sandbox" variant="warning" />}
        subtitle={
          sandbox &&
          'Kept apart from live data and your quota · the latest 100 are kept, each for 24 hours'
        }
      />
      <PageBody className="gap-4">
        {isEmpty && !sandbox ? (
          <EmptyState
            status="Waiting for the first trace"
            title="Your traces will land here"
            description="Start a trace from the Node.js or Python SDK and each one shows up here, with every step that led to its outcome."
            action={
              <>
                <Link
                  to="/$teamId/$projectSlug/traces/sandbox"
                  params={{ teamId: teamId!, projectSlug: projectSlug! }}
                  search={{ page: 1 }}
                  className={buttonClassName('primary')}
                >
                  <FlaskConical size={14} />
                  Try Sandbox first
                </Link>
                <a
                  href={DOCS_URL}
                  target="_blank"
                  rel="noreferrer"
                  className={buttonClassName('secondary')}
                >
                  Read the docs
                </a>
              </>
            }
          />
        ) : isEmpty && sandbox ? (
          <SandboxOnboarding teamId={teamId!} projectSlug={projectSlug!} />
        ) : (
          <>
            <div className="flex flex-wrap items-center justify-between gap-3">
              {/* The name comes from the top bar's search. */}
              <SearchBar
                showName={false}
                nameSearch={nameSearch}
                onNameChange={(v) =>
                  setSearch({ name: v || undefined, page: 1 })
                }
                metaFilters={metaFilters}
                onMetaFiltersChange={(f) =>
                  setSearch({
                    filter: f.length ? formatMetaFilters(f) : undefined,
                    page: 1
                  })
                }
                match={match ?? 'all'}
                onMatchChange={(m) =>
                  setSearch({ match: m === 'any' ? 'any' : undefined, page: 1 })
                }
                metaKeys={(filterKeysQuery.data ?? []).filter(
                  (k) => k !== 'environment'
                )}
                envSelect={
                  <EnvironmentPicker
                    environments={environmentsQuery.data ?? []}
                    value={environment}
                    onChange={(env) => {
                      setEnvironment(env);
                      setSearch({ env: env || undefined, page: 1 });
                    }}
                    align="left"
                  />
                }
              />

              <div className="flex items-center gap-2">
                {!sandbox && (
                  <>
                    {view === 'grouped' && (
                      <PeriodPicker
                        value={period}
                        onChange={(p) => setSearch(periodToSearch(p))}
                        today={today}
                      />
                    )}
                    <SegmentedControl
                      label="View"
                      segments={[
                        { value: 'grouped', label: 'Grouped' },
                        { value: 'all', label: `All ${w.many}` }
                      ]}
                      value={view}
                      onChange={(v) => setSearch({ view: v, page: 1 })}
                    />
                  </>
                )}
                <RefreshButton queries={[activeQuery]} />
              </div>
            </div>
            {!sandbox && (
              <div className="rounded-surface border border-border bg-bg-surface/60 px-4 py-2.5">
                <div className="flex items-center gap-2.5">
                  <Info size={14} className="shrink-0 text-text-muted" />
                  <p className="text-[13px] text-text-muted">
                    <span className="font-medium text-text-secondary">
                      Testing your integration?
                    </span>{' '}
                    Use{' '}
                    <Link
                      to="/$teamId/$projectSlug/traces/sandbox"
                      params={{ teamId: teamId!, projectSlug: projectSlug! }}
                      search={{ page: 1 }}
                      className="font-medium text-text-primary underline underline-offset-2 hover:opacity-70"
                    >
                      Sandbox mode
                    </Link>{' '}
                    to keep test traces separate and avoid consuming quota.
                  </p>
                </div>
              </div>
            )}

            {groupsFailed ? (
              <ErrorMessage
                message="Traces couldn't be loaded. Refresh the page to try again."
                variant="banner"
              />
            ) : showSkeleton ? (
              <TableSkeleton columns={5} />
            ) : view === 'grouped' ? (
              groups.length === 0 ? (
                <p className="text-sm text-text-muted">
                  {hasSearch
                    ? 'No traces match your search.'
                    : `Nothing ran ${describePeriod(period, today)}.`}
                </p>
              ) : (
                <div className="flex flex-col gap-4">
                  <TraceGroupNotices
                    groups={groups}
                    onOpen={(g) => openGroup(g.name, g.environment)}
                  />
                  <TraceGroupTable
                    groups={groups}
                    onRowClick={(g) => openGroup(g.name, g.environment)}
                  />
                </div>
              )
            ) : traces.length === 0 ? (
              <p className="text-sm text-text-muted">
                No traces match your search.
              </p>
            ) : (
              <>
                <Table
                  columns={columns}
                  rows={traces}
                  rowKey={(t) => t.id}
                  onRowClick={(t) => navigate(traceDetailTarget(t.id, sandbox))}
                />
                {paginationMeta && (
                  <Pagination
                    page={page}
                    totalPages={paginationMeta.totalPages}
                    total={paginationMeta.total}
                    pageSize={paginationMeta.pageSize}
                    onPageChange={(p) => setSearch({ page: p }, false)}
                  />
                )}
              </>
            )}
          </>
        )}
      </PageBody>
    </>
  );
}
