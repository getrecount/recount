import { useMemo } from 'react';
import { useAuth } from '@/auth';
import { useQuery } from '@tanstack/react-query';

import { ApiError } from '@/api/client';
import { queryKeys } from '@/api/queryKeys';
import {
  portalRecordsApi,
  teamRecordsApi,
  type RecordsApi
} from '@/api/records';
import { useResolvedTeamId } from '@/contexts/TeamContext';
import { useRouteSlugs } from '@/contexts/PortalBrandingContext';

function tokenFrom(getToken: () => Promise<string | null>) {
  return async () => {
    const token = await getToken();
    if (!token) {
      throw new Error('Not authenticated');
    }
    return token;
  };
}

export function useTeamRecordsApi(
  teamSlug: string,
  projectSlug: string
): RecordsApi {
  const { getToken } = useAuth();
  return useMemo(
    () => teamRecordsApi(tokenFrom(getToken), teamSlug, projectSlug),
    [getToken, teamSlug, projectSlug]
  );
}

export function usePortalRecordsApi(): {
  api: RecordsApi | null;
  portalSlug: string | undefined;
} {
  const { getToken } = useAuth();
  const teamSlug = useResolvedTeamId() ?? undefined;
  const { portalSlug } = useRouteSlugs();
  const api = useMemo(
    () =>
      teamSlug && portalSlug
        ? portalRecordsApi(tokenFrom(getToken), teamSlug, portalSlug)
        : null,
    [getToken, teamSlug, portalSlug]
  );
  return { api, portalSlug };
}

// For the Records tab link, hidden until the portal has records.
export function usePortalRecordSets() {
  const { api } = usePortalRecordsApi();
  return useQuery({
    queryKey: queryKeys.browsableRecordSets(api?.scope ?? []),
    queryFn: ({ signal }) => api!.recordSets(signal),
    enabled: !!api,
    staleTime: 60_000,
    retry: (failures, err) =>
      !(err instanceof ApiError && err.status === 403) && failures < 3
  });
}

// The page title and detail share this query.
export function useRecord(
  api: RecordsApi | null,
  recordSetId: string,
  traceId: string,
  childOrder: number | null
) {
  return useQuery({
    queryKey: queryKeys.record(
      api?.scope ?? [],
      recordSetId,
      traceId,
      childOrder
    ),
    queryFn: ({ signal }) =>
      api!.record(recordSetId, traceId, childOrder, signal),
    enabled: !!api
  });
}
