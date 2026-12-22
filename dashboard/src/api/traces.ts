import { apiFetch, portalApiPath, projectApiPath } from './client';
import type { Trace, TraceDetail } from '@/types/trace';
import { appendMetaFilters, type MetaMatch } from '@/utils/metaFilters';

type PaginatedMeta = {
  total: number;
  page: number;
  pageSize: number;
  totalPages: number;
};

export type PaginatedResponse<T> = {
  data: T[];
  meta: PaginatedMeta;
};

type GetTracesOptions = {
  page?: number;
  search?: string;
  sandbox: boolean;
  // `key:value` pairs, including `environment:…`.
  filter?: string[];
  match?: MetaMatch;
  signal?: AbortSignal;
};

// With portalSlug, uses the portal's routes, which scope a previewing team
// member as a portal member. Without it, the team's full-access routes.
export function tracesBasePath(
  teamSlug: string,
  projectSlug: string,
  portalSlug?: string
): string {
  return portalSlug
    ? `${portalApiPath(teamSlug, portalSlug)}/traces`
    : `${projectApiPath(teamSlug, projectSlug)}/traces`;
}

export async function getTraces(
  token: string,
  teamSlug: string,
  projectSlug: string,
  options: GetTracesOptions & { portalSlug?: string }
): Promise<PaginatedResponse<Trace>> {
  const {
    page = 1,
    search,
    sandbox,
    filter,
    match,
    signal,
    portalSlug
  } = options;
  const params = new URLSearchParams({ page: String(page) });
  if (search) {
    params.set('name', search);
  }
  params.set('sandbox', sandbox ? '1' : '0');
  appendMetaFilters(params, filter, match);
  return apiFetch<PaginatedResponse<Trace>>(
    `${tracesBasePath(teamSlug, projectSlug, portalSlug)}?${params}`,
    token,
    { signal }
  );
}

export async function getTraceFilterKeys(
  token: string,
  teamSlug: string,
  projectSlug: string,
  sandbox: boolean,
  portalSlug?: string,
  signal?: AbortSignal
): Promise<string[]> {
  const params = new URLSearchParams({ sandbox: sandbox ? '1' : '0' });
  const { data } = await apiFetch<{ data: string[] }>(
    `${tracesBasePath(teamSlug, projectSlug, portalSlug)}/filters?${params}`,
    token,
    { signal }
  );
  return data;
}

export async function getTraceEnvironments(
  token: string,
  teamSlug: string,
  projectSlug: string,
  sandbox: boolean,
  portalSlug?: string,
  signal?: AbortSignal
): Promise<string[]> {
  const params = new URLSearchParams({ sandbox: sandbox ? '1' : '0' });
  const { data } = await apiFetch<{ data: string[] }>(
    `${tracesBasePath(teamSlug, projectSlug, portalSlug)}/environments?${params}`,
    token,
    { signal }
  );
  return data;
}

export async function getTrace(
  token: string,
  teamSlug: string,
  projectSlug: string,
  traceId: string,
  sandbox: boolean,
  portalSlug?: string,
  signal?: AbortSignal
): Promise<TraceDetail> {
  const params = new URLSearchParams({ sandbox: sandbox ? '1' : '0' });
  const { data } = await apiFetch<{ data: TraceDetail }>(
    `${tracesBasePath(teamSlug, projectSlug, portalSlug)}/${traceId}?${params}`,
    token,
    { signal }
  );
  return data;
}

export async function deleteTrace(
  token: string,
  teamSlug: string,
  projectSlug: string,
  traceId: string,
  sandbox: boolean,
  portalSlug?: string
): Promise<void> {
  const params = new URLSearchParams({ sandbox: sandbox ? '1' : '0' });
  await apiFetch<void>(
    `${tracesBasePath(teamSlug, projectSlug, portalSlug)}/${traceId}?${params}`,
    token,
    { method: 'DELETE' }
  );
}
