import { useAuth } from '@/auth';
import { useQuery } from '@tanstack/react-query';

import { ApiError } from '@/api/client';
import { getPortalReports } from '@/api/reports';
import { queryKeys } from '@/api/queryKeys';
import { useResolvedTeamId } from '@/contexts/TeamContext';
import { useRouteSlugs } from '@/contexts/PortalBrandingContext';

// Shared by the Reports tab and its link, which stays hidden until there's
// something to show.
export function usePortalReports() {
  const { getToken } = useAuth();
  const teamSlug = useResolvedTeamId();
  const { portalSlug } = useRouteSlugs();
  return useQuery({
    queryKey: queryKeys.portalReports(teamSlug!, portalSlug!),
    queryFn: async ({ signal }) => {
      const token = await getToken();
      if (!token) {
        throw new Error('Not authenticated');
      }
      return getPortalReports(token, teamSlug!, portalSlug!, signal);
    },
    enabled: !!teamSlug && !!portalSlug,
    // Read on every portal page; new reports are rare.
    staleTime: 60_000,
    // Poll while an export is pending.
    refetchInterval: (query) =>
      query.state.data?.reports.some(
        (r) => r.status === 'queued' || r.status === 'generating'
      )
        ? 4000
        : false,
    // Don't retry when the team doesn't have reports.
    retry: (failures, err) =>
      !(err instanceof ApiError && err.status === 403) && failures < 3
  });
}
