import { useAuth } from '@/auth';
import { keepPreviousData, useQuery } from '@tanstack/react-query';

import { getProject } from '@/api/projects';
import { getTraceEnvironments, getTraceFilterKeys } from '@/api/traces';
import {
  getTraceDailyStats,
  getTraceGroups,
  type MetaFilterOptions
} from '@/api/traceGroups';
import { queryKeys } from '@/api/queryKeys';
import { useResolvedTeamId } from '@/contexts/TeamContext';
import { useRouteSlugs } from '@/contexts/PortalBrandingContext';
import {
  daysInclusive,
  periodDates,
  todayIn,
  type TracePeriod
} from '@/utils/traceRange';

// Ranged queries keep the previous data while a new range loads, so the page
// doesn't blank out under its own controls.

async function requireToken(getToken: () => Promise<string | null>) {
  const token = await getToken();
  if (!token) {
    throw new Error('Not authenticated');
  }
  return token;
}

export function useProject() {
  const { getToken } = useAuth();
  const teamId = useResolvedTeamId();
  const { projectSlug, portalSlug } = useRouteSlugs();
  return useQuery({
    queryKey: queryKeys.project(teamId!, projectSlug!, portalSlug),
    queryFn: async ({ signal }) =>
      getProject(
        await requireToken(getToken),
        teamId!,
        projectSlug!,
        signal,
        portalSlug
      ),
    enabled: !!teamId && !!projectSlug
  });
}

// Every trace count uses this, so lists, groups and charts agree. `ready` is
// false until the project's timezone has loaded.
export function useProjectDays(period: TracePeriod) {
  const project = useProject();
  const timezone = project.data?.timezone ?? 'UTC';
  const today = todayIn(timezone);
  const { from, to } = periodDates(period, today);
  return {
    project,
    timezone,
    today,
    from,
    to,
    dayCount: daysInclusive(from, to),
    ready: !!project.data
  };
}

export function useTraceEnvironments(sandbox = false) {
  const { getToken } = useAuth();
  const teamId = useResolvedTeamId();
  const { projectSlug, portalSlug } = useRouteSlugs();
  return useQuery({
    queryKey: queryKeys.traceEnvironments(
      teamId!,
      projectSlug!,
      portalSlug,
      sandbox
    ),
    queryFn: async ({ signal }) =>
      getTraceEnvironments(
        await requireToken(getToken),
        teamId!,
        projectSlug!,
        sandbox,
        portalSlug,
        signal
      ),
    enabled: !!teamId && !!projectSlug
  });
}

export function useTraceFilterKeys(sandbox = false) {
  const { getToken } = useAuth();
  const teamId = useResolvedTeamId();
  const { projectSlug, portalSlug } = useRouteSlugs();
  return useQuery({
    queryKey: queryKeys.traceFilterKeys(
      teamId!,
      projectSlug!,
      portalSlug,
      sandbox
    ),
    queryFn: async ({ signal }) =>
      getTraceFilterKeys(
        await requireToken(getToken),
        teamId!,
        projectSlug!,
        sandbox,
        portalSlug,
        signal
      ),
    enabled: !!teamId && !!projectSlug
  });
}

type RangeParams = {
  from: string;
  to: string;
  environment?: string;
};

export function useTraceGroups(
  params: RangeParams & MetaFilterOptions & { timezone?: string },
  enabled = true
) {
  const { getToken } = useAuth();
  const teamId = useResolvedTeamId();
  const { projectSlug, portalSlug } = useRouteSlugs();
  return useQuery({
    queryKey: queryKeys.traceGroups(teamId!, projectSlug!, portalSlug, params),
    queryFn: async ({ signal }) =>
      getTraceGroups(await requireToken(getToken), teamId!, projectSlug!, {
        ...params,
        portalSlug,
        signal
      }),
    enabled: enabled && !!teamId && !!projectSlug,
    placeholderData: keepPreviousData
  });
}

// Days in the project's timezone, so they mean the same to every viewer.
export function useTraceDailyStats(
  params: RangeParams & { timezone: string },
  enabled = true
) {
  const { getToken } = useAuth();
  const teamId = useResolvedTeamId();
  const { projectSlug, portalSlug } = useRouteSlugs();
  return useQuery({
    queryKey: queryKeys.traceDailyStats(
      teamId!,
      projectSlug!,
      portalSlug,
      params
    ),
    queryFn: async ({ signal }) =>
      getTraceDailyStats(await requireToken(getToken), teamId!, projectSlug!, {
        ...params,
        portalSlug,
        signal
      }),
    enabled: enabled && !!teamId && !!projectSlug,
    placeholderData: keepPreviousData
  });
}
