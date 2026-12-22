import { apiFetch } from './client';

// Keys for the Portal API (/v1/portal).

export type PortalApiKey = {
  id: string;
  name: string;
  dateCreated: string;
  lastUsed: string | null;
  createdByName: string | null;
};

// `raw` is only returned on creation.
export type CreatedPortalApiKey = PortalApiKey & { raw: string };

const keysPath = (teamSlug: string, portalId: string) =>
  `/teams/${teamSlug}/portals/${portalId}/api-keys`;

export async function getPortalApiKeys(
  token: string,
  teamSlug: string,
  portalId: string,
  signal?: AbortSignal
): Promise<PortalApiKey[]> {
  const { data } = await apiFetch<{ data: PortalApiKey[] }>(
    keysPath(teamSlug, portalId),
    token,
    { signal }
  );
  return data;
}

export async function createPortalApiKey(
  token: string,
  teamSlug: string,
  portalId: string,
  name: string
): Promise<CreatedPortalApiKey> {
  const { data } = await apiFetch<{ data: CreatedPortalApiKey }>(
    keysPath(teamSlug, portalId),
    token,
    { method: 'POST', body: JSON.stringify({ name }) }
  );
  return data;
}

export async function revokePortalApiKey(
  token: string,
  teamSlug: string,
  portalId: string,
  keyId: string
): Promise<void> {
  await apiFetch(`${keysPath(teamSlug, portalId)}/${keyId}`, token, {
    method: 'DELETE'
  });
}
