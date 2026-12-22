import { apiFetch, portalApiPath, projectApiPath } from './client';
import { queryKeys } from './queryKeys';
import type { ReportTemplate } from '@/types/report';
import type {
  BrowsableRecordSet,
  RecordDetail,
  RecordPage,
  RecordSet,
  RecordSetDefinition,
  RecordSetDetail,
  RecordSetPreview,
  CalculationCatalog,
  SavedView,
  View
} from '@/types/record';
import type { DateRange } from '@/types/report';
import type { TraceDetail } from '@/types/trace';

// Team and portal audiences share RecordsApi, so explorer components don't
// care which they're showing.

export type RecordsQuery = {
  view?: View;
  range: DateRange | null;
  after?: string | null;
  // Team only (RecordsApi.canSample): also read the newest unrolled runs live.
  sample?: boolean;
};

export type ExportRequest = { view: View; range: DateRange; name?: string };

export type RecordsApi = {
  // queryKeys.recordsScope.
  scope: readonly unknown[];
  // True for the team: lists rolled-up records and offers a sample of the
  // rest. Portals read everything live.
  canSample?: boolean;
  recordSets(signal?: AbortSignal): Promise<BrowsableRecordSet[]>;
  query(
    recordSetId: string,
    query: RecordsQuery,
    signal?: AbortSignal
  ): Promise<RecordPage>;
  record(
    recordSetId: string,
    traceId: string,
    childOrder: number | null,
    signal?: AbortSignal
  ): Promise<RecordDetail>;
  requestExport(input: ExportRequest): Promise<{ id: string }>;
  // Portal only. preview: a team member viewing the portal.
  access?(signal?: AbortSignal): Promise<{ preview: boolean }>;
  // Portal only.
  views?: {
    list(signal?: AbortSignal): Promise<SavedView[]>;
    create(name: string, view: View): Promise<SavedView>;
    remove(viewId: string): Promise<void>;
  };
};

type Token = () => Promise<string>;

async function post<T>(path: string, token: string, body: unknown): Promise<T> {
  const { data } = await apiFetch<{ data: T }>(path, token, {
    method: 'POST',
    body: JSON.stringify(body)
  });
  return data;
}

async function get<T>(
  path: string,
  token: string,
  signal?: AbortSignal
): Promise<T> {
  const { data } = await apiFetch<{ data: T }>(path, token, { signal });
  return data;
}

function recordPath(
  base: string,
  recordSetId: string,
  traceId: string,
  childOrder: number | null
) {
  return `${base}/${recordSetId}/${traceId}${childOrder === null ? '' : `?child=${childOrder}`}`;
}

export function teamRecordsApi(
  token: Token,
  teamSlug: string,
  projectSlug: string
): RecordsApi {
  const base = `${projectApiPath(teamSlug, projectSlug)}/records`;
  return {
    scope: queryKeys.recordsScope(teamSlug, 'project', projectSlug),
    canSample: true,
    recordSets: async (signal) => get(base, await token(), signal),
    query: async (recordSetId, query, signal) =>
      apiFetch<{ data: RecordPage }>(
        `${base}/${recordSetId}/query`,
        await token(),
        {
          method: 'POST',
          body: JSON.stringify(query),
          signal
        }
      ).then((r) => r.data),
    record: async (recordSetId, traceId, childOrder, signal) =>
      get(
        recordPath(base, recordSetId, traceId, childOrder),
        await token(),
        signal
      ),
    requestExport: async (input) =>
      post(`${base}/exports`, await token(), input)
  };
}

export function portalRecordsApi(
  token: Token,
  teamSlug: string,
  portalSlug: string
): RecordsApi {
  const base = `${portalApiPath(teamSlug, portalSlug)}/records`;
  return {
    scope: queryKeys.recordsScope(teamSlug, 'portal', portalSlug),
    recordSets: async (signal) => get(base, await token(), signal),
    query: async (recordSetId, query, signal) =>
      apiFetch<{ data: RecordPage }>(
        `${base}/${recordSetId}/query`,
        await token(),
        {
          method: 'POST',
          body: JSON.stringify(query),
          signal
        }
      ).then((r) => r.data),
    record: async (recordSetId, traceId, childOrder, signal) =>
      get(
        recordPath(base, recordSetId, traceId, childOrder),
        await token(),
        signal
      ),
    requestExport: async (input) =>
      post(`${base}/exports`, await token(), input),
    access: async (signal) => get(`${base}/access`, await token(), signal),
    views: {
      list: async (signal) => get(`${base}/views`, await token(), signal),
      create: async (name, view) =>
        post(`${base}/views`, await token(), { name, view }),
      remove: async (viewId) => {
        await apiFetch(`${base}/views/${viewId}`, await token(), {
          method: 'DELETE'
        });
      }
    }
  };
}

// --- Record sets (team) ---

function setsBase(teamSlug: string, projectSlug: string) {
  return `${projectApiPath(teamSlug, projectSlug)}/record-sets`;
}

export async function getRecordSets(
  token: string,
  teamSlug: string,
  projectSlug: string,
  signal?: AbortSignal
): Promise<RecordSet[]> {
  return get(setsBase(teamSlug, projectSlug), token, signal);
}

export async function getRecordSet(
  token: string,
  teamSlug: string,
  projectSlug: string,
  recordSetId: string,
  signal?: AbortSignal
): Promise<RecordSetDetail> {
  return get(
    `${setsBase(teamSlug, projectSlug)}/${recordSetId}`,
    token,
    signal
  );
}

export async function createRecordSet(
  token: string,
  teamSlug: string,
  projectSlug: string,
  input: { name: string; definition: RecordSetDefinition }
): Promise<RecordSetDetail> {
  return post(setsBase(teamSlug, projectSlug), token, input);
}

export async function updateRecordSet(
  token: string,
  teamSlug: string,
  projectSlug: string,
  recordSetId: string,
  input: { name?: string; definition?: RecordSetDefinition }
): Promise<RecordSetDetail> {
  const { data } = await apiFetch<{ data: RecordSetDetail }>(
    `${setsBase(teamSlug, projectSlug)}/${recordSetId}`,
    token,
    { method: 'PATCH', body: JSON.stringify(input) }
  );
  return data;
}

export async function deleteRecordSet(
  token: string,
  teamSlug: string,
  projectSlug: string,
  recordSetId: string
): Promise<void> {
  await apiFetch(`${setsBase(teamSlug, projectSlug)}/${recordSetId}`, token, {
    method: 'DELETE'
  });
}

export async function previewRecordSet(
  token: string,
  teamSlug: string,
  projectSlug: string,
  definition: RecordSetDefinition,
  signal?: AbortSignal
): Promise<RecordSetPreview> {
  const { data } = await apiFetch<{ data: RecordSetPreview }>(
    `${setsBase(teamSlug, projectSlug)}/preview`,
    token,
    { method: 'POST', body: JSON.stringify({ definition }), signal }
  );
  return data;
}

// The given run if still kept and in scope, else the latest.
export async function sampleTrace(
  token: string,
  teamSlug: string,
  projectSlug: string,
  scope: RecordSetDefinition['scope'],
  signal?: AbortSignal,
  trace?: string
): Promise<TraceDetail | null> {
  const { data } = await apiFetch<{ data: TraceDetail | null }>(
    `${setsBase(teamSlug, projectSlug)}/sample`,
    token,
    {
      method: 'POST',
      body: JSON.stringify({ scope, ...(trace && { trace }) }),
      signal
    }
  );
  return data;
}

export async function calculationCatalog(
  token: string,
  teamSlug: string,
  projectSlug: string,
  input: Pick<RecordSetDefinition, 'scope' | 'grain'>,
  signal?: AbortSignal
): Promise<CalculationCatalog> {
  const { data } = await apiFetch<{ data: CalculationCatalog }>(
    `${setsBase(teamSlug, projectSlug)}/calculations`,
    token,
    {
      method: 'POST',
      body: JSON.stringify({ scope: input.scope, grain: input.grain }),
      signal
    }
  );
  return data;
}

// --- A portal's shared views (team) ---

function sharedBase(teamSlug: string, projectSlug: string, portalId: string) {
  return `${projectApiPath(teamSlug, projectSlug)}/portals/${portalId}/views`;
}

export async function getSharedViews(
  token: string,
  teamSlug: string,
  projectSlug: string,
  portalId: string,
  signal?: AbortSignal
): Promise<SavedView[]> {
  return get(sharedBase(teamSlug, projectSlug, portalId), token, signal);
}

export async function createSharedView(
  token: string,
  teamSlug: string,
  projectSlug: string,
  portalId: string,
  input: { name: string; view: View }
): Promise<SavedView> {
  return post(sharedBase(teamSlug, projectSlug, portalId), token, input);
}

export async function deleteSharedView(
  token: string,
  teamSlug: string,
  projectSlug: string,
  portalId: string,
  viewId: string
): Promise<void> {
  await apiFetch(
    `${sharedBase(teamSlug, projectSlug, portalId)}/${viewId}`,
    token,
    {
      method: 'DELETE'
    }
  );
}

export async function scheduleSharedView(
  token: string,
  teamSlug: string,
  projectSlug: string,
  portalId: string,
  viewId: string,
  cadence: 'weekly' | 'monthly'
): Promise<ReportTemplate> {
  return post(
    `${sharedBase(teamSlug, projectSlug, portalId)}/${viewId}/schedule`,
    token,
    { cadence }
  );
}
