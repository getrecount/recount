import { Link, useNavigate } from '@tanstack/react-router';
import { Settings } from 'lucide-react';

import { buttonClassName, iconButtonClassName } from './Button';
import { ActivityBars, LastTrace } from './ProjectActivity';
import Table, { type Column } from './Table';
import { formatRelativeTime } from '@/utils/format';
import type { Project, ProjectActivity } from '@/types/project';

export default function ProjectsTable({
  teamSlug,
  projects,
  activityOf,
  showSettings
}: {
  teamSlug: string;
  projects: Project[];
  // Undefined while loading, null when it couldn't be loaded.
  activityOf: (project: Project) => ProjectActivity | null | undefined;
  showSettings: boolean;
}) {
  const navigate = useNavigate();

  const columns: Column<Project>[] = [
    {
      key: 'name',
      header: 'Project',
      render: (project) => (
        <div className="min-w-0">
          <p className="truncate font-medium">{project.name}</p>
          <p className="mt-0.5 text-xs text-text-muted">
            Created {formatRelativeTime(project.dateCreated)}
          </p>
        </div>
      )
    },
    {
      key: 'activity',
      header: 'Traces · 30 days',
      render: (project) => {
        const activity = activityOf(project);
        return activity === null ? (
          <span className="text-text-muted">-</span>
        ) : (
          <ActivityBars activity={activity} />
        );
      }
    },
    {
      key: 'last',
      header: 'Last trace',
      render: (project) => {
        const activity = activityOf(project);
        return (
          <span className="whitespace-nowrap text-text-secondary">
            {activity ? <LastTrace lastTraceAt={activity.lastTraceAt} /> : '-'}
          </span>
        );
      }
    },
    {
      key: 'actions',
      header: '',
      shrink: true,
      render: (project) => {
        const params = { teamId: teamSlug, projectSlug: project.slug };
        return (
          <div
            className="flex items-center justify-end gap-1.5"
            onClick={(e) => e.stopPropagation()}
          >
            <Link
              to="/$teamId/$projectSlug/traces"
              params={params}
              search={{ page: 1 }}
              className={buttonClassName('secondary', '', 'xs')}
            >
              Traces
            </Link>
            {showSettings && (
              <Link
                to="/$teamId/$projectSlug/settings"
                params={params}
                aria-label={`${project.name} settings`}
                className={iconButtonClassName('secondary', '', 'xs')}
              >
                <Settings size={14} />
              </Link>
            )}
          </div>
        );
      }
    }
  ];

  return (
    <Table
      columns={columns}
      rows={projects}
      rowKey={(p) => p.id}
      onRowClick={(project) =>
        navigate({
          to: '/$teamId/$projectSlug/traces',
          params: { teamId: teamSlug, projectSlug: project.slug },
          search: { page: 1 }
        })
      }
    />
  );
}
