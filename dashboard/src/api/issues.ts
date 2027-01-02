import { apiFetch, projectApiPath } from './client';
import type { PaginatedResponse } from './traces';
import type { Issue, IssueDetail, IssueStatus } from '@/types/issue';

const issuesPath = (teamSlug: string, projectSlug: string) =>
  `${projectApiPath(teamSlug, projectSlug)}/issues`;

export async function getIssues(
  token: string,
  teamSlug: string,
  projectSlug: string,
  {
    status,
    page,
    signal
  }: { status: IssueStatus; page: number; signal?: AbortSignal }
): Promise<PaginatedResponse<Issue>> {
  const params = new URLSearchParams({ status, page: String(page) });
  return apiFetch<PaginatedResponse<Issue>>(
    `${issuesPath(teamSlug, projectSlug)}?${params}`,
    token,
    { signal }
  );
}

export async function getIssue(
  token: string,
  teamSlug: string,
  projectSlug: string,
  issueId: string,
  signal?: AbortSignal
): Promise<IssueDetail> {
  const { data } = await apiFetch<{ data: IssueDetail }>(
    `${issuesPath(teamSlug, projectSlug)}/${issueId}`,
    token,
    { signal }
  );
  return data;
}

export async function updateIssues(
  token: string,
  teamSlug: string,
  projectSlug: string,
  change: { ids: string[]; status: IssueStatus; note?: string }
): Promise<void> {
  await apiFetch(issuesPath(teamSlug, projectSlug), token, {
    method: 'PATCH',
    body: JSON.stringify(change)
  });
}
