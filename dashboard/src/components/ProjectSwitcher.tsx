import { Link } from '@tanstack/react-router';
import { LayoutGrid } from 'lucide-react';

import TrailStep, {
  TrailMenuMark,
  trailLink,
  trailMenuAction,
  trailMenuChoice
} from './TrailStep';
import { useProjectName } from '@/contexts/SidebarNavContext';
import { useProjects } from '@/hooks/useTeamQueries';

// Named from the page while the team's project list loads.
export default function ProjectSwitcher({
  teamId,
  projectSlug
}: {
  teamId: string;
  projectSlug: string;
}) {
  const projects = useProjects(teamId).data ?? [];
  const pageName = useProjectName();
  const name =
    projects.find((p) => p.slug === projectSlug)?.name ?? pageName ?? 'Project';

  return (
    <TrailStep
      link={
        <Link
          to="/$teamId/$projectSlug/traces"
          params={{ teamId, projectSlug }}
          search={{ page: 1 }}
          className={trailLink}
        >
          {name}
        </Link>
      }
      switchLabel="Switch project"
      menuTitle="Projects"
      menu={(close) => (
        <>
          {projects.map((p) => (
            <Link
              key={p.id}
              to="/$teamId/$projectSlug/traces"
              params={{ teamId, projectSlug: p.slug }}
              search={{ page: 1 }}
              onClick={close}
              aria-current={p.slug === projectSlug || undefined}
              className={trailMenuChoice}
            >
              <TrailMenuMark current={p.slug === projectSlug} />
              <span className="truncate">{p.name}</span>
            </Link>
          ))}
          <div className="mt-1 border-t border-border pt-1">
            <Link
              to="/$teamId"
              params={{ teamId }}
              onClick={close}
              className={trailMenuAction}
            >
              <TrailMenuMark
                icon={<LayoutGrid size={14} className="shrink-0" />}
              />
              All projects
            </Link>
          </div>
        </>
      )}
    />
  );
}
