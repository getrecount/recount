import { apiFetch, projectApiPath } from './client';
import { sendLookup } from './sendLookup';
import { tracesBasePath } from './traces';

// Lookups fetch a metadata value's full record from the team's own system.
// `fetch` calls their endpoint from the viewer's browser with a token Recount
// signs; `link` opens a page. Environments can override the URL.

export type LookupKind = 'fetch' | 'link';

export type EnvironmentUrl = {
  id: string;
  environment: string;
  url: string;
  audience: string | null;
};

export type Lookup = {
  id: string;
  kind: LookupKind;
  label: string;
  metadataKey: string;
  // Sent too, so the endpoint can check they match the record.
  otherKeys: string[];
  url: string;
  portalVisible: boolean;
  // Token audience the endpoint checks; null for a link.
  audience: string | null;
  environmentUrls: EnvironmentUrl[];
  dateCreated: string;
  dateUpdated: string;
};

export type LookupInput = Pick<
  Lookup,
  'kind' | 'label' | 'metadataKey' | 'otherKeys' | 'url' | 'portalVisible'
> & {
  // Replaces the whole list.
  environmentUrls: Pick<EnvironmentUrl, 'environment' | 'url'>[];
};

export type TraceLookup = {
  id: string;
  kind: LookupKind;
  label: string;
  metadataKey: string;
  href: string | null;
};

export type LookupField = {
  label: string;
  value: string | number | boolean | null;
};

export type LookupSection = { label: string | null; fields: LookupField[] };

export type LookupRequest = { url: string; token: string };

export type LookupErrorKind =
  | 'timeout'
  // Network failure or CORS; the browser can't tell which.
  | 'unreachable'
  | 'redirect'
  | 'rejected'
  | 'http'
  | 'too_large'
  | 'not_json'
  | 'invalid';

export type LookupResult =
  | {
      status: 'ok';
      title: string | null;
      url: string | null;
      sections: LookupSection[];
      raw: unknown;
      durationMs: number;
    }
  | { status: 'not_found'; durationMs: number }
  | {
      status: 'error';
      error: LookupErrorKind;
      // Null for opaque responses such as redirects.
      httpStatus: number | null;
      raw?: unknown;
      durationMs: number;
    };

export type LookupTest = {
  trace: { id: string; name: string; dateCreated: string } | null;
  result: LookupResult | null;
};

const lookupsPath = (teamSlug: string, projectSlug: string) =>
  `${projectApiPath(teamSlug, projectSlug)}/lookups`;

export async function getLookups(
  token: string,
  teamSlug: string,
  projectSlug: string,
  signal?: AbortSignal
): Promise<Lookup[]> {
  const { data } = await apiFetch<{ data: Lookup[] }>(
    lookupsPath(teamSlug, projectSlug),
    token,
    { signal }
  );
  return data;
}

export async function createLookup(
  token: string,
  teamSlug: string,
  projectSlug: string,
  input: LookupInput
): Promise<Lookup> {
  const { data } = await apiFetch<{ data: Lookup }>(
    lookupsPath(teamSlug, projectSlug),
    token,
    { method: 'POST', body: JSON.stringify(input) }
  );
  return data;
}

export async function updateLookup(
  token: string,
  teamSlug: string,
  projectSlug: string,
  lookupId: string,
  changes: Partial<LookupInput>
): Promise<Lookup> {
  const { data } = await apiFetch<{ data: Lookup }>(
    `${lookupsPath(teamSlug, projectSlug)}/${lookupId}`,
    token,
    { method: 'PATCH', body: JSON.stringify(changes) }
  );
  return data;
}

export async function deleteLookup(
  token: string,
  teamSlug: string,
  projectSlug: string,
  lookupId: string
): Promise<void> {
  await apiFetch<void>(
    `${lookupsPath(teamSlug, projectSlug)}/${lookupId}`,
    token,
    { method: 'DELETE' }
  );
}

// Tests against the project's latest trace with the lookup's keys.
export async function testLookup(
  token: string,
  teamSlug: string,
  projectSlug: string,
  lookupId: string,
  environment?: string
): Promise<LookupTest> {
  const { data } = await apiFetch<{
    data: { trace: LookupTest['trace']; request: LookupRequest | null };
  }>(`${lookupsPath(teamSlug, projectSlug)}/${lookupId}/test`, token, {
    method: 'POST',
    body: JSON.stringify({ environment })
  });
  return {
    trace: data.trace,
    result: data.request ? await sendLookup(data.request) : null
  };
}

type TraceTarget = {
  teamSlug: string;
  projectSlug: string;
  traceId: string;
  sandbox: boolean;
  portalSlug?: string;
};

const traceLookupsPath = (t: TraceTarget) =>
  `${tracesBasePath(t.teamSlug, t.projectSlug, t.portalSlug)}/${t.traceId}/lookups`;

const sandboxParam = (sandbox: boolean) =>
  new URLSearchParams({ sandbox: sandbox ? '1' : '0' });

export async function getTraceLookups(
  token: string,
  target: TraceTarget,
  signal?: AbortSignal
): Promise<TraceLookup[]> {
  const { data } = await apiFetch<{ data: TraceLookup[] }>(
    `${traceLookupsPath(target)}?${sandboxParam(target.sandbox)}`,
    token,
    { signal }
  );
  return data;
}

// The browser sends the signed request, so the record never passes through
// Recount.
export async function runTraceLookup(
  token: string,
  target: TraceTarget,
  lookupId: string,
  signal?: AbortSignal
): Promise<LookupResult> {
  const { data } = await apiFetch<{ data: LookupRequest }>(
    `${traceLookupsPath(target)}/${lookupId}?${sandboxParam(target.sandbox)}`,
    token,
    { signal }
  );
  return sendLookup(data, { signal });
}
