import { apiFetch, projectApiPath } from './client';

// Running until dateCompleted is set, then kept as an audit record.
export type EnvironmentPurge = {
  id: string;
  environment: string;
  requestedByEmail: string;
  dateConfirmed: string;
  dateCompleted: string | null;
  tracesDeleted: number;
  recordsDeleted: number;
};

export type EnvironmentPurges = {
  environments: string[];
  purges: EnvironmentPurge[];
};

const purgesPath = (teamSlug: string, projectSlug: string) =>
  `${projectApiPath(teamSlug, projectSlug)}/environment-purges`;

export async function getEnvironmentPurges(
  token: string,
  teamSlug: string,
  projectSlug: string,
  signal?: AbortSignal
): Promise<EnvironmentPurges> {
  const { data } = await apiFetch<{ data: EnvironmentPurges }>(
    purgesPath(teamSlug, projectSlug),
    token,
    { signal }
  );
  return data;
}

// Counted up to a cap (`capped` when there are more).
export async function previewEnvironmentPurge(
  token: string,
  teamSlug: string,
  projectSlug: string,
  environment: string,
  signal?: AbortSignal
): Promise<{ traces: number; capped: boolean }> {
  const params = new URLSearchParams({ environment });
  const { data } = await apiFetch<{
    data: { traces: number; capped: boolean };
  }>(`${purgesPath(teamSlug, projectSlug)}/preview?${params}`, token, {
    signal
  });
  return data;
}

// Emails a confirmation code.
export async function requestEnvironmentPurge(
  token: string,
  teamSlug: string,
  projectSlug: string,
  environment: string
): Promise<{ id: string; email: string }> {
  const { data } = await apiFetch<{ data: { id: string; email: string } }>(
    purgesPath(teamSlug, projectSlug),
    token,
    { method: 'POST', body: JSON.stringify({ environment }) }
  );
  return data;
}

export async function confirmEnvironmentPurge(
  token: string,
  teamSlug: string,
  projectSlug: string,
  purgeId: string,
  code: string
): Promise<EnvironmentPurge> {
  const { data } = await apiFetch<{ data: EnvironmentPurge }>(
    `${purgesPath(teamSlug, projectSlug)}/${purgeId}/confirm`,
    token,
    { method: 'POST', body: JSON.stringify({ code }) }
  );
  return data;
}
