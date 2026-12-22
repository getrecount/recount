import { useMemo, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { Plus } from 'lucide-react';

import PageHeader, { PageBody } from '@/components/PageHeader';
import Skeleton, { useMinLoadingTime } from '@/components/Skeleton';
import EmptyState from '@/components/EmptyState';
import Button from '@/components/Button';
import CreateProjectModal from '@/components/CreateProjectModal';
import ProjectsTable from '@/components/ProjectsTable';
import { useTeam } from '@/contexts/TeamContext';
import { useProjectActivity, useProjects } from '@/hooks/useTeamQueries';
import { queryKeys } from '@/api/queryKeys';
import type { Project } from '@/types/project';

export default function TeamPage() {
  const { activeTeam, myRole, myRoleLoading } = useTeam();
  const queryClient = useQueryClient();
  const [modalOpen, setModalOpen] = useState(false);

  const projectsQuery = useProjects(activeTeam?.slug);
  const activityQuery = useProjectActivity(activeTeam?.slug);
  const activityByProject = useMemo(
    () => new Map((activityQuery.data ?? []).map((a) => [a.projectId, a])),
    [activityQuery.data]
  );

  const showSkeleton = useMinLoadingTime(
    projectsQuery.isPending || myRoleLoading
  );
  const loading = showSkeleton || !activeTeam;
  const projects = projectsQuery.data ?? [];
  const canManage = myRole === 'owner' || myRole === 'admin';

  return (
    <>
      <PageHeader
        title="Projects"
        // Projects are found by name from the top bar's search.
        toolbar={
          !loading && projects.length > 0 && canManage ? (
            <div className="flex justify-end">
              <Button onClick={() => setModalOpen(true)}>
                <Plus size={14} /> New project
              </Button>
            </div>
          ) : undefined
        }
      />
      <PageBody>
        {loading ? (
          <div className="flex flex-col gap-3">
            {[0, 1, 2].map((i) => (
              <Skeleton key={i} className="h-14 w-full" />
            ))}
          </div>
        ) : projects.length === 0 ? (
          <EmptyState
            ghost="cards"
            title="No projects yet"
            description="Create your first project to start tracking traces."
            action={
              canManage ? (
                <Button onClick={() => setModalOpen(true)}>
                  <Plus size={14} /> New project
                </Button>
              ) : undefined
            }
          />
        ) : (
          <ProjectsTable
            teamSlug={activeTeam.slug}
            projects={projects}
            activityOf={(project) =>
              activityQuery.isPending
                ? undefined
                : (activityByProject.get(project.id) ?? null)
            }
            showSettings={canManage || myRole === 'developer'}
          />
        )}
      </PageBody>

      {activeTeam && (
        <CreateProjectModal
          open={modalOpen}
          onClose={() => setModalOpen(false)}
          onCreated={(project) => {
            queryClient.setQueryData(
              queryKeys.projects(activeTeam.slug),
              (prev: Project[] | undefined) => [...(prev ?? []), project]
            );
            queryClient.invalidateQueries({
              queryKey: queryKeys.projectActivity(activeTeam.slug)
            });
            setModalOpen(false);
          }}
        />
      )}
    </>
  );
}
