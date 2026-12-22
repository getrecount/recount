import { Link } from '@tanstack/react-router';
import { Plus } from 'lucide-react';

import TrailStep, {
  TrailMenuMark,
  trailLink,
  trailMenuAction,
  trailMenuChoice
} from './TrailStep';
import { useTeam } from '@/contexts/TeamContext';

export default function TeamSwitcher() {
  const { teams, activeTeam, setActiveTeam, openCreateTeam } = useTeam();

  if (!activeTeam) {
    return (
      <button
        onClick={openCreateTeam}
        className={`${trailLink} flex items-center gap-1.5`}
      >
        <Plus size={14} className="shrink-0" />
        Create team
      </button>
    );
  }

  return (
    <TrailStep
      link={
        <Link
          to="/$teamId"
          params={{ teamId: activeTeam.slug }}
          className={trailLink}
        >
          {activeTeam.name}
        </Link>
      }
      switchLabel="Switch team"
      menuTitle="Teams"
      menu={(close) => (
        <>
          {teams.map((team) => (
            <button
              key={team.id}
              onClick={() => {
                setActiveTeam(team);
                close();
              }}
              aria-current={team.id === activeTeam.id || undefined}
              className={trailMenuChoice}
            >
              <TrailMenuMark current={team.id === activeTeam.id} />
              <span className="truncate">{team.name}</span>
            </button>
          ))}
          <div className="mt-1 border-t border-border pt-1">
            <button
              onClick={() => {
                openCreateTeam();
                close();
              }}
              className={trailMenuAction}
            >
              <TrailMenuMark icon={<Plus size={14} className="shrink-0" />} />
              Create new team
            </button>
          </div>
        </>
      )}
    />
  );
}
