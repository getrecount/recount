import EmptyState from '@/components/EmptyState';
import ErrorMessage from '@/components/ErrorMessage';
import PageHeader, { PageBody } from '@/components/PageHeader';
import UnavailableLink from '@/components/UnavailableLink';
import { useTeam } from '@/contexts/TeamContext';
import { useReportsFeature } from '@/hooks/useReportsFeature';

// Reports already generated are kept, and come back with the feature.
export default function RequireReports({
  children
}: {
  children: React.ReactNode;
}) {
  const feature = useReportsFeature();
  const { activeTeam, myRole } = useTeam();
  if (feature.loading) {
    return null;
  }
  if (feature.error) {
    return (
      <>
        <PageHeader title="Reports" />
        <PageBody>
          <ErrorMessage
            message="Couldn't check what your team has. Please refresh the page."
            variant="banner"
          />
        </PageBody>
      </>
    );
  }
  if (!feature.enabled) {
    return (
      <>
        <PageHeader title="Reports" />
        <PageBody>
          <EmptyState
            status="Not available"
            ghost="cards"
            title="Your team doesn't have reports"
            description="Reports are verifiable summaries of how a project ran, made from templates and shared in portals. Reports you've already generated are kept, and come back with them."
            action={
              activeTeam &&
              (myRole === 'owner' || myRole === 'admin') && (
                <UnavailableLink teamSlug={activeTeam.slug} />
              )
            }
          />
        </PageBody>
      </>
    );
  }
  return <>{children}</>;
}
