import { useQuery } from '@tanstack/react-query';

import { useAuth } from '@/auth';
import { getIngestFailures } from '@/api/ingestFailures';
import { queryKeys } from '@/api/queryKeys';
import { useProjectActivity, useProjects } from './useTeamQueries';

// Sidebar counts: traces over 30 days and, with `failures`, kept ingest
// failures. Shares queries with the Projects and Ingest failures pages.
export function useProjectCounts(
  teamId: string,
  projectSlug: string,
  { failures }: { failures: boolean }
): { traces?: number; failures?: number } {
  const { getToken } = useAuth();
  const projects = useProjects(teamId);
  const activity = useProjectActivity(teamId);
  const ingest = useQuery({
    queryKey: queryKeys.ingestFailures(teamId, projectSlug, 1),
    queryFn: async ({ signal }) => {
      const token = await getToken();
      if (!token) {
        throw new Error('Not authenticated');
      }
      return getIngestFailures(token, teamId, projectSlug, {
        page: 1,
        signal
      });
    },
    enabled: failures,
    refetchInterval: 60_000
  });

  const projectId = projects.data?.find((p) => p.slug === projectSlug)?.id;
  const days = activity.data?.find((a) => a.projectId === projectId)?.days;
  return {
    traces: days?.reduce((sum, d) => sum + d.count, 0),
    failures: failures ? ingest.data?.meta.total : undefined
  };
}
