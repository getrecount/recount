import { useTeam } from '@/contexts/TeamContext';
import { useEntitlements } from './useTeamQueries';

// `error` means the check failed, not that the team lacks records.
export function useRecordsFeature(): {
  enabled: boolean;
  loading: boolean;
  error: boolean;
} {
  const { activeTeam, loading: teamLoading } = useTeam();
  const query = useEntitlements();
  return {
    enabled: !!query.data?.features.auditRecords,
    // Without a team the query never runs, so isPending would never end.
    loading: activeTeam ? query.isPending : teamLoading,
    error: query.isError
  };
}
