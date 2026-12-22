import { apiFetch, SESSION_COOKIE_TOKEN } from './client';

// MCP OAuth clients (api/src/services/oauth.ts).

export type ConsentRequest = {
  // Self-declared: anyone can register any name.
  clientName: string | null;
  // The trustworthy identity of who's asking.
  redirectHost: string;
};

export async function getConsentRequest(
  requestId: string,
  signal?: AbortSignal
): Promise<ConsentRequest> {
  const { data } = await apiFetch<{ data: ConsentRequest }>(
    `/oauth/requests/${encodeURIComponent(requestId)}`,
    SESSION_COOKIE_TOKEN,
    { signal }
  );
  return data;
}

// Returns the redirect URL back to the app.
export async function answerConsentRequest(
  requestId: string,
  answer: 'approve' | 'deny'
): Promise<{ redirectTo: string }> {
  const { data } = await apiFetch<{ data: { redirectTo: string } }>(
    `/oauth/requests/${encodeURIComponent(requestId)}/${answer}`,
    SESSION_COOKIE_TOKEN,
    { method: 'POST' }
  );
  return data;
}

export type Connection = {
  id: string;
  clientName: string | null;
  dateCreated: string;
  dateLastUsed: string | null;
};

export async function getConnections(
  signal?: AbortSignal
): Promise<Connection[]> {
  const { data } = await apiFetch<{ data: Connection[] }>(
    '/oauth/connections',
    SESSION_COOKIE_TOKEN,
    { signal }
  );
  return data;
}

export async function removeConnection(connectionId: string): Promise<void> {
  await apiFetch(
    `/oauth/connections/${encodeURIComponent(connectionId)}`,
    SESSION_COOKIE_TOKEN,
    { method: 'DELETE' }
  );
}
