import { useState } from 'react';
import { useAuth } from '@/auth';
import { useNavigate, useParams, useSearch } from '@tanstack/react-router';
import { useQueryClient } from '@tanstack/react-query';
import { Plus, Settings2 } from 'lucide-react';

import PageHeader, {
  PageBody,
  PageHeaderButton
} from '@/components/PageHeader';
import RecordsExplorer from '@/components/records/RecordsExplorer';
import RecordsIntro from '@/components/records/RecordsIntro';
import ShareViewModal from '@/components/records/ShareViewModal';
import { createReportTemplate } from '@/api/reports';
import { queryKeys } from '@/api/queryKeys';
import { useTeam } from '@/contexts/TeamContext';
import { useTeamRecordsApi } from '@/hooks/useRecordsApi';
import { useProject } from '@/hooks/useTraceData';
import type { View } from '@/types/record';

// A tab per record set, unfiltered by portal: the same explorer portals get.
export default function RecordsPage() {
  const { teamId, projectSlug } = useParams({ strict: false }) as {
    teamId: string;
    projectSlug: string;
  };
  const { set: activeSetId } = useSearch({ strict: false }) as {
    set?: string;
  };
  const navigate = useNavigate();
  const { getToken } = useAuth();
  const queryClient = useQueryClient();
  const { myRole } = useTeam();
  const canManage = myRole === 'owner' || myRole === 'admin';
  const api = useTeamRecordsApi(teamId, projectSlug);
  const project = useProject();
  const [sharing, setSharing] = useState<View | null>(null);
  const [shared, setShared] = useState<string | null>(null);

  function openSet(recordSetId: string) {
    navigate({
      to: '/$teamId/$projectSlug/records/sets/$recordSetId',
      params: { teamId, projectSlug, recordSetId }
    });
  }

  async function addToReport(view: View, name: string) {
    const token = await getToken();
    if (!token) {
      return;
    }
    const template = await createReportTemplate(token, teamId, projectSlug, {
      name,
      view
    });
    await queryClient.invalidateQueries({
      queryKey: queryKeys.reportTemplates(teamId, projectSlug)
    });
    navigate({
      to: '/$teamId/$projectSlug/reports/templates/$templateId',
      params: { teamId, projectSlug, templateId: template.id }
    });
  }

  return (
    <>
      <PageHeader
        title="Records"
        subtitle="A row for each trace of your workflows, with the values you chose to keep. Search and export them long after the traces expire."
        actions={
          canManage && (
            <PageHeaderButton onClick={() => openSet('new')}>
              <Plus size={13} />
              New record set
            </PageHeaderButton>
          )
        }
      />
      <PageBody>
        {shared && (
          <p className="rounded-control bg-success-muted px-3.5 py-2.5 text-sm text-success">
            {shared}
          </p>
        )}
        <RecordsExplorer
          api={api}
          timezone={project.data?.timezone}
          activeSetId={activeSetId ?? null}
          onActiveSetChange={(set) =>
            navigate({
              to: '/$teamId/$projectSlug/records',
              params: { teamId, projectSlug },
              search: { set },
              replace: true
            })
          }
          setActions={(set) => (
            <button
              type="button"
              onClick={() => openSet(set.id)}
              className="inline-flex items-center gap-1.5 rounded-control px-2 py-1 text-sm text-text-muted transition-colors hover:bg-bg-elevated hover:text-text-primary"
            >
              <Settings2 size={14} />
              {canManage ? 'Edit columns' : 'How it’s kept'}
            </button>
          )}
          empty={
            <RecordsIntro
              onCreate={canManage ? () => openSet('new') : undefined}
            />
          }
          onOpen={(recordSetId, row) =>
            navigate({
              to: '/$teamId/$projectSlug/records/$recordSetId/$traceId',
              params: {
                teamId,
                projectSlug,
                recordSetId,
                traceId: row.trace
              },
              search: row.childOrder === null ? {} : { child: row.childOrder }
            })
          }
          onOpenExports={() =>
            navigate({
              to: '/$teamId/$projectSlug/reports',
              params: { teamId, projectSlug }
            })
          }
          onShareView={setSharing}
          onAddToReport={addToReport}
        />
      </PageBody>
      {sharing && (
        <ShareViewModal
          teamSlug={teamId}
          projectSlug={projectSlug}
          view={sharing}
          onClose={() => setSharing(null)}
          onShared={(portal, name) =>
            setShared(
              `Shared "${name}" with ${portal}. To send it to them as a regular report, schedule it from the portal's settings.`
            )
          }
        />
      )}
    </>
  );
}
