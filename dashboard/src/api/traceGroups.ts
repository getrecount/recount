import { apiFetch } from './client';
import { tracesBasePath, type PaginatedResponse } from './traces';
import type {
  TraceGroup,
  DailyTraceStat,
  TraceGroupRunStatus,
  TraceGroupRun,
  TraceGroupSummary
} from '@/types/traceGroup';
import { appendMetaFilters, type MetaMatch } from '@/utils/metaFilters';

export type MetaFilterOptions = { filter?: string[]; match?: MetaMatch };

type RangeOptions = {
  from: string;
  to: string;
  environment?: string;
  portalSlug?: string;
  signal?: AbortSignal;
};

export async function getTraceGroups(
  token: string,
  teamSlug: string,
  projectSlug: string,
  // Days are UTC unless `timezone` is given.
  options: RangeOptions & MetaFilterOptions & { timezone?: string }
): Promise<TraceGroup[]> {
  const { from, to, environment, filter, match, timezone, portalSlug, signal } =
    options;
  const params = new URLSearchParams({ from, to });
  if (environment) {
    params.set('environment', environment);
  }
  if (timezone) {
    params.set('timezone', timezone);
  }
  appendMetaFilters(params, filter, match);
  const { data } = await apiFetch<{ data: TraceGroup[] }>(
    `${tracesBasePath(teamSlug, projectSlug, portalSlug)}/groups?${params}`,
    token,
    { signal }
  );
  return data;
}

export async function getTraceDailyStats(
  token: string,
  teamSlug: string,
  projectSlug: string,
  options: RangeOptions & { timezone: string }
): Promise<DailyTraceStat[]> {
  const { from, to, environment, timezone, portalSlug, signal } = options;
  const params = new URLSearchParams({ from, to, timezone });
  if (environment) {
    params.set('environment', environment);
  }
  const { data } = await apiFetch<{ data: DailyTraceStat[] }>(
    `${tracesBasePath(teamSlug, projectSlug, portalSlug)}/daily?${params}`,
    token,
    { signal }
  );
  return data;
}

type TraceGroupOptions = MetaFilterOptions & {
  from: string;
  to: string;
  name: string;
  // null: traces sent without an environment.
  environment: string | null;
  // Days are UTC unless given.
  timezone?: string;
  portalSlug?: string;
  signal?: AbortSignal;
};

function traceGroupParams({
  from,
  to,
  name,
  environment,
  filter,
  match,
  timezone
}: TraceGroupOptions): URLSearchParams {
  const params = new URLSearchParams({ from, to, name });
  if (environment !== null) {
    params.set('environment', environment);
  }
  if (timezone) {
    params.set('timezone', timezone);
  }
  appendMetaFilters(params, filter, match);
  return params;
}

export async function getTraceGroupSummary(
  token: string,
  teamSlug: string,
  projectSlug: string,
  options: TraceGroupOptions
): Promise<TraceGroupSummary> {
  const { data } = await apiFetch<{ data: TraceGroupSummary }>(
    `${tracesBasePath(teamSlug, projectSlug, options.portalSlug)}/groups/summary?${traceGroupParams(options)}`,
    token,
    { signal: options.signal }
  );
  return data;
}

export async function getTraceGroupRuns(
  token: string,
  teamSlug: string,
  projectSlug: string,
  options: TraceGroupOptions & { status?: TraceGroupRunStatus; page: number }
): Promise<PaginatedResponse<TraceGroupRun>> {
  const params = traceGroupParams(options);
  if (options.status) {
    params.set('status', options.status);
  }
  params.set('page', String(options.page));
  return apiFetch<PaginatedResponse<TraceGroupRun>>(
    `${tracesBasePath(teamSlug, projectSlug, options.portalSlug)}/groups/runs?${params}`,
    token,
    { signal: options.signal }
  );
}
