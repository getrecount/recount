import { useMutation, useQueryClient } from '@tanstack/react-query';

import { useAuth } from '@/auth';
import { updateIssues } from '@/api/issues';
import { queryKeys } from '@/api/queryKeys';
import type { IssueStatus } from '@/types/issue';

export function useUpdateIssues(teamId: string, projectSlug: string) {
  const { getToken } = useAuth();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (change: {
      ids: string[];
      status: IssueStatus;
      note?: string;
    }) => {
      const token = await getToken();
      if (!token) {
        throw new Error('Not authenticated');
      }
      await updateIssues(token, teamId, projectSlug, change);
    },
    onSettled: () =>
      queryClient.invalidateQueries({
        queryKey: queryKeys.projectIssues(teamId, projectSlug)
      })
  });
}
