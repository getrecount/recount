import { useAuth } from '@/auth';
import { useQuery } from '@tanstack/react-query';

import { getRetainedReports } from '@/api/reports';
import { queryKeys } from '@/api/queryKeys';

function formatDate(iso: string): string {
  return new Intl.DateTimeFormat('en-GB', {
    day: 'numeric',
    month: 'long',
    year: 'numeric'
  }).format(new Date(iso));
}

// For delete dialogs: a report is often the only lasting record of its period.
export default function RetainedReportsNotice({
  teamSlug,
  projectSlug,
  portalId
}: {
  teamSlug: string;
  projectSlug: string;
  // The whole project's when omitted.
  portalId?: string;
}) {
  const { getToken } = useAuth();
  const query = useQuery({
    queryKey: queryKeys.retainedReports(teamSlug, projectSlug, portalId),
    queryFn: async ({ signal }) => {
      const token = await getToken();
      if (!token) {
        throw new Error('Not authenticated');
      }
      return getRetainedReports(token, teamSlug, projectSlug, {
        portalId,
        signal
      });
    }
  });
  const retained = query.data;
  if (!retained || retained.count === 0) {
    return null;
  }

  const reports =
    retained.count === 1 ? '1 report' : `${retained.count} reports`;
  const until = retained.keptForever
    ? 'at least one is kept forever'
    : retained.latestExpiry
      ? `the last is kept until ${formatDate(retained.latestExpiry)}`
      : null;
  return (
    <p className="mt-3 rounded-control border border-danger/40 bg-danger/5 px-3 py-2 text-sm text-text-secondary">
      {portalId ? 'This portal has ' : 'This project has '}
      <span className="font-medium text-text-primary">{reports}</span> still
      within retention{until && ` (${until})`}. They'll be deleted too, and can
      no longer be verified.
    </p>
  );
}
