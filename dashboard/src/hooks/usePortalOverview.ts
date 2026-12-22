import { useAuth } from '@/auth';
import { useQuery } from '@tanstack/react-query';
import { useParams } from '@tanstack/react-router';

import { getPortalOverview, getPortalStatus } from '@/api/projects';
import { queryKeys } from '@/api/queryKeys';
import { useResolvedTeamId } from '@/contexts/TeamContext';
import type { PortalOverviewProject } from '@/types/portalOverview';
import type { StatusTone } from '@/utils/portalStatus';

// The landing page for a multi-project portal.
export function usePortalOverview() {
  const { getToken } = useAuth();
  const teamSlug = useResolvedTeamId();
  // The portal itself, not one of its projects.
  const { portalSlug } = useParams({ strict: false }) as {
    portalSlug?: string;
  };
  return useQuery({
    queryKey: queryKeys.portalOverview(teamSlug!, portalSlug!),
    queryFn: async ({ signal }) => {
      const token = await getToken();
      if (!token) {
        throw new Error('Not authenticated');
      }
      return getPortalOverview(token, teamSlug!, portalSlug!, signal);
    },
    enabled: !!teamSlug && !!portalSlug,
    staleTime: 60_000,
    refetchInterval: 120_000
  });
}

// Today's counts for the sidebar; much lighter than the overview.
export function usePortalStatus() {
  const { getToken } = useAuth();
  const teamSlug = useResolvedTeamId();
  const { portalSlug } = useParams({ strict: false }) as {
    portalSlug?: string;
  };
  return useQuery({
    queryKey: queryKeys.portalStatus(teamSlug!, portalSlug!),
    queryFn: async ({ signal }) => {
      const token = await getToken();
      if (!token) {
        throw new Error('Not authenticated');
      }
      return getPortalStatus(token, teamSlug!, portalSlug!, signal);
    },
    enabled: !!teamSlug && !!portalSlug,
    staleTime: 60_000,
    refetchInterval: 120_000
  });
}

type TodayCounts = { total: number; errorCount: number; warnCount: number };

export function toneOfToday(today: TodayCounts): StatusTone {
  return today.errorCount
    ? 'error'
    : today.warnCount
      ? 'warn'
      : today.total
        ? 'ok'
        : 'idle';
}

export function todayOf(project: PortalOverviewProject) {
  const day = project.days.find((d) => d.date === project.today);
  return {
    total: day?.total ?? 0,
    errorCount: day?.errorCount ?? 0,
    warnCount: day?.warnCount ?? 0,
    p50DurationMs: day?.p50DurationMs ?? null
  };
}

export function toneOf(project: PortalOverviewProject): StatusTone {
  return toneOfToday(todayOf(project));
}
