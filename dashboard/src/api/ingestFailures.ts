import { apiFetch, projectApiPath } from './client';
import type { IngestFailure } from '@/types/ingestFailure';

type PaginatedMeta = {
  total: number;
  page: number;
  pageSize: number;
  totalPages: number;
};

type PaginatedResponse<T> = {
  data: T[];
  meta: PaginatedMeta;
};

export async function getIngestFailures(
  token: string,
  teamSlug: string,
  projectSlug: string,
  options: { page?: number; signal?: AbortSignal } = {}
): Promise<PaginatedResponse<IngestFailure>> {
  const { page = 1, signal } = options;
  const params = new URLSearchParams({ page: String(page) });
  return apiFetch<PaginatedResponse<IngestFailure>>(
    `${projectApiPath(teamSlug, projectSlug)}/ingest-failures?${params}`,
    token,
    { signal }
  );
}
