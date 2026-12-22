import { useParams } from '@tanstack/react-router';
import { useQuery } from '@tanstack/react-query';

import { useAuth } from '@/auth';
import { ApiError } from '@/api/client';
import { getReportTemplateVersion } from '@/api/reports';
import { queryKeys } from '@/api/queryKeys';

export function isNotFound(err: unknown): boolean {
  return err instanceof ApiError && err.status === 404;
}

// Doesn't retry a missing version.
export function useTemplateVersion(templateId: string, version: number | null) {
  const { teamId, projectSlug } = useParams({ strict: false }) as {
    teamId: string;
    projectSlug: string;
  };
  const { getToken } = useAuth();
  return useQuery({
    queryKey: queryKeys.reportTemplateVersion(
      teamId,
      projectSlug,
      templateId,
      version ?? 0
    ),
    queryFn: async ({ signal }) => {
      const token = await getToken();
      if (!token) {
        throw new Error('Not authenticated');
      }
      return getReportTemplateVersion(
        token,
        teamId,
        projectSlug,
        templateId,
        version!,
        signal
      );
    },
    enabled: version !== null,
    retry: (failures, err) => !isNotFound(err) && failures < 1
  });
}
