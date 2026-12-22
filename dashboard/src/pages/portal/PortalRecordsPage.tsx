import { useQuery } from '@tanstack/react-query';
import { useNavigate } from '@tanstack/react-router';

import PageHeader, { PageBody } from '@/components/PageHeader';
import RecordsExplorer from '@/components/records/RecordsExplorer';
import { usePortalRecordsApi } from '@/hooks/useRecordsApi';
import { useProject } from '@/hooks/useTraceData';
import { portalPath } from '@/config';
import type { PortalNavigate } from '@/hooks/usePortalAwareNav';

export default function PortalRecordsPage() {
  const { api, portalSlug } = usePortalRecordsApi();
  const project = useProject();
  const navigate = useNavigate() as unknown as PortalNavigate;
  // Previewing team members can do what members can; an export asks first,
  // as members will see it. No export until the API says which this is.
  const access = useQuery({
    queryKey: [...(api?.scope ?? []), 'access'],
    queryFn: ({ signal }) => api!.access!(signal),
    enabled: !!api?.access
  });
  if (!api || !portalSlug) {
    return null;
  }
  return (
    <>
      <PageHeader
        title="Records"
        subtitle="A row for each run, kept long after the run's own details expire. Search, filter and export them."
      />
      <PageBody>
        <RecordsExplorer
          api={api}
          preview={
            access.isSuccess ? access.data.preview : api.access ? null : false
          }
          timezone={project.data?.timezone}
          onOpen={(recordSetId, row) =>
            navigate({
              to: portalPath(
                portalSlug,
                `/records/${recordSetId}/${row.trace}`
              ),
              search: row.childOrder === null ? {} : { child: row.childOrder }
            })
          }
          onOpenExports={() =>
            navigate({ to: portalPath(portalSlug, '/reports') })
          }
        />
      </PageBody>
    </>
  );
}
