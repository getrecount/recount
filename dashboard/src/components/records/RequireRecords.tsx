import EmptyState from '@/components/EmptyState';
import ErrorMessage from '@/components/ErrorMessage';
import PageHeader, { PageBody } from '@/components/PageHeader';
import UnavailableLink from '@/components/UnavailableLink';
import { useTeam } from '@/contexts/TeamContext';
import { useRecordsFeature } from '@/hooks/useRecordsFeature';

// Records already kept stay until their retention runs out.
export default function RequireRecords({
  children
}: {
  children: React.ReactNode;
}) {
  const feature = useRecordsFeature();
  const { activeTeam, myRole } = useTeam();
  if (feature.loading) {
    return null;
  }
  if (feature.error) {
    return (
      <>
        <PageHeader title="Records" />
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
        <PageHeader title="Records" />
        <PageBody>
          <EmptyState
            status="Not available"
            title="Your team doesn't have records"
            description="Records keep a searchable record of every trace of your workflows, to share in portals and export as CSV."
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
