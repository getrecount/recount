import { apiFetch, projectApiPath } from './client';
import type { ApiKey, CreatedApiKey } from '@/types/apiKey';

export async function getApiKeys(
  token: string,
  teamSlug: string,
  projectSlug: string,
  signal?: AbortSignal
): Promise<ApiKey[]> {
  const { data } = await apiFetch<{ data: ApiKey[] }>(
    `${projectApiPath(teamSlug, projectSlug)}/keys`,
    token,
    { signal }
  );
  return data;
}

export async function createApiKey(
  token: string,
  teamSlug: string,
  projectSlug: string,
  name: string,
  sandbox: boolean
): Promise<CreatedApiKey> {
  const { data } = await apiFetch<{ data: CreatedApiKey }>(
    `${projectApiPath(teamSlug, projectSlug)}/keys`,
    token,
    { method: 'POST', body: JSON.stringify({ name, sandbox }) }
  );
  return data;
}

export async function revokeApiKey(
  token: string,
  teamSlug: string,
  projectSlug: string,
  id: string
): Promise<void> {
  await apiFetch(`${projectApiPath(teamSlug, projectSlug)}/keys/${id}`, token, {
    method: 'DELETE'
  });
}
