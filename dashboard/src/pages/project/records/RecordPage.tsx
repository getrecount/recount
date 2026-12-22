import { useNavigate, useParams, useSearch } from '@tanstack/react-router';

import PageHeader, { PageBody } from '@/components/PageHeader';
import RecordDetailView from '@/components/records/RecordDetailView';
import { useRecord, useTeamRecordsApi } from '@/hooks/useRecordsApi';
import { recordTitle } from '@/utils/recordFormat';
import { useProject } from '@/hooks/useTraceData';

export default function RecordPage() {
  const { teamId, projectSlug, recordSetId, traceId } = useParams({
    strict: false
  }) as {
    teamId: string;
    projectSlug: string;
    recordSetId: string;
    traceId: string;
  };
  const { child } = useSearch({ strict: false }) as { child?: number };
  const navigate = useNavigate();
  const api = useTeamRecordsApi(teamId, projectSlug);
  const project = useProject();
  const detail = useRecord(api, recordSetId, traceId, child ?? null).data;
  const title = detail ? recordTitle(detail) : 'Record';
  return (
    <>
      <PageHeader
        breadcrumbs={[
          {
            label: 'Records',
            onClick: () =>
              navigate({
                to: '/$teamId/$projectSlug/records',
                params: { teamId, projectSlug },
                search: { set: recordSetId }
              })
          },
          ...(detail
            ? [
                {
                  label: detail.recordSet.name,
                  onClick: () =>
                    navigate({
                      to: '/$teamId/$projectSlug/records',
                      params: { teamId, projectSlug },
                      search: { set: recordSetId }
                    })
                }
              ]
            : []),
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
          portal={false}
          timezone={project.data?.timezone}
          onOpenReport={(reportId) =>
            navigate({
              to: '/$teamId/$projectSlug/reports/$reportId',
              params: { teamId, projectSlug, reportId }
            })
          }
        />
      </PageBody>
    </>
  );
}
