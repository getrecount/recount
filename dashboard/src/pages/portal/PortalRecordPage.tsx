import { useNavigate, useParams, useSearch } from '@tanstack/react-router';

import PageHeader, { PageBody } from '@/components/PageHeader';
import RecordDetailView from '@/components/records/RecordDetailView';
import { usePortalRecordsApi, useRecord } from '@/hooks/useRecordsApi';
import { recordTitle } from '@/utils/recordFormat';
import { usePageName } from '@/contexts/SidebarNavContext';
import { useProject } from '@/hooks/useTraceData';
import { portalPath } from '@/config';
import type { PortalNavigate } from '@/hooks/usePortalAwareNav';

export function validateRecordSearch(search: Record<string, unknown>): {
  child?: number;
} {
  const child = Number(search.child);
  return Number.isInteger(child) && child >= 0 ? { child } : {};
}

export default function PortalRecordPage() {
  const { recordSetId, traceId } = useParams({ strict: false }) as {
    recordSetId: string;
    traceId: string;
  };
  const { child } = useSearch({ strict: false }) as { child?: number };
  const { api, portalSlug } = usePortalRecordsApi();
  const project = useProject();
  const navigate = useNavigate() as unknown as PortalNavigate;
  const detail = useRecord(api, recordSetId, traceId, child ?? null).data;
  const title = detail ? recordTitle(detail) : 'Record';
  usePageName(detail ? title : null);
  if (!api || !portalSlug) {
    return null;
  }
  return (
    <>
      <PageHeader
        breadcrumbs={[
          {
            label: 'Records',
            onClick: () => navigate({ to: portalPath(portalSlug, '/records') })
          },
          { label: title }
        ]}
        title={title}
      />
      <PageBody className="max-w-6xl">
        <RecordDetailView
          api={api}
          recordSetId={recordSetId}
          traceId={traceId}
          childOrder={child ?? null}
          portal
          timezone={project.data?.timezone}
          onOpenReport={(reportId) =>
            navigate({ to: portalPath(portalSlug, `/reports/${reportId}`) })
          }
        />
      </PageBody>
    </>
  );
}
