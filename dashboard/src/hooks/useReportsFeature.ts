import { useEntitlements } from './useTeamQueries';
import type { Retention } from '@/types/report';

// `error` means the check failed, not that the team lacks reports.
export function useReportsFeature(): {
  enabled: boolean;
  scheduling: boolean;
  retention: Retention[];
  loading: boolean;
  error: boolean;
} {
  const query = useEntitlements();
  return {
    enabled: !!query.data?.features.reports,
    scheduling: !!query.data?.features.reportScheduling,
    retention: query.data?.reportRetention ?? [],
    loading: query.isPending,
    error: query.isError
  };
}
