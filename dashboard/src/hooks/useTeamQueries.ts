import { useQuery } from '@tanstack/react-query';

import { useAuth } from '@/auth';
import { getEntitlements } from '@/api/entitlements';
import { getProjectActivity, getProjects } from '@/api/projects';
import { queryKeys } from '@/api/queryKeys';
import { useTeam } from '@/contexts/TeamContext';

// Shared query keys, so the shell and pages make one request between them.

function useRequireToken() {
  const { getToken } = useAuth();
  return async () => {
    const token = await getToken();
    if (!token) {
      throw new Error('Not authenticated');
    }
    return token;
  };
}

export function useEntitlements() {
  const token = useRequireToken();
  const { activeTeam } = useTeam();
  const teamSlug = activeTeam?.slug ?? '';
  return useQuery({
    queryKey: queryKeys.entitlements(teamSlug),
    queryFn: async ({ signal }) =>
      getEntitlements(await token(), teamSlug, signal),
    enabled: !!activeTeam
  });
}

// Undefined until loaded; callers treat features as on until then, so they
// never flash locked.
export function useTeamFeatures() {
  return useEntitlements().data?.features;
}

export function useProjects(teamSlug: string | undefined) {
  const token = useRequireToken();
  return useQuery({
    queryKey: queryKeys.projects(teamSlug ?? ''),
    queryFn: async ({ signal }) =>
      getProjects(await token(), teamSlug!, signal),
    enabled: !!teamSlug
  });
}

// Daily trace counts over 30 days, refetched every minute.
export function useProjectActivity(teamSlug: string | undefined) {
  const token = useRequireToken();
  return useQuery({
    queryKey: queryKeys.projectActivity(teamSlug ?? ''),
    queryFn: async ({ signal }) =>
      getProjectActivity(await token(), teamSlug!, signal),
    enabled: !!teamSlug,
    refetchInterval: 60_000
  });
}
