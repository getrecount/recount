import { Link, useParams } from '@tanstack/react-router';

import AccountMenu from './AccountMenu';
import AssistantButton from './AssistantButton';
import GlobalSearch from './GlobalSearch';
import { Mark, Wordmark } from './Logo';
import ProjectSwitcher from './ProjectSwitcher';
import TeamSwitcher from './TeamSwitcher';
import { TrailSlash } from './TrailStep';
import { focusRing } from './focusRing';
import { useMinLoadingTime } from './Skeleton';
import { usePageTitleSlot } from '@/contexts/PageTitleSlotContext';
import { useTeam } from '@/contexts/TeamContext';
import { DOCS_URL } from '@/config';

// Just the mark on narrower windows.
function BarLogo() {
  return (
    <span role="img" aria-label="Recount" className="block">
      <Wordmark height={24} className="hidden lg:block" decorative />
      <Mark height={24} className="block lg:hidden" decorative />
    </span>
  );
}

// The trail (recount / team / project / page, the last from PageHeader), then
// search, docs, assistant and account.
export default function TopBar() {
  const { activeTeam, loading } = useTeam();
  const { projectSlug } = useParams({ strict: false });
  const showTeamSkeleton = useMinLoadingTime(loading);
  const teamId = activeTeam?.slug;
  const titleSlot = usePageTitleSlot();

  return (
    <header className="fixed inset-x-0 top-0 z-30 flex h-14 items-center gap-1.5 border-b border-border px-4 light:border-transparent text-text-primary surface-frame">
      {/* Home is the team's projects. */}
      <div className="mr-1 shrink-0 p-1">
        {teamId ? (
          <Link
            to="/$teamId"
            params={{ teamId }}
            className={`block rounded ${focusRing}`}
          >
            <BarLogo />
          </Link>
        ) : (
          <BarLogo />
        )}
      </div>

      <TrailSlash />
      {showTeamSkeleton ? (
        <div className="mx-2 h-3 w-24 animate-pulse rounded bg-text-muted/20" />
      ) : (
        <TeamSwitcher />
      )}
      {teamId && projectSlug && (
        <>
          <TrailSlash />
          <ProjectSwitcher teamId={teamId} projectSlug={projectSlug} />
        </>
      )}
      <div
        ref={titleSlot?.setSlot}
        className="flex min-w-0 items-center gap-1.5 empty:hidden"
      />

      <div className="flex-1" />

      {teamId && <GlobalSearch key={teamId} teamId={teamId} />}
      <a
        href={DOCS_URL}
        target="_blank"
        className={`hidden rounded-control px-2.5 py-1.5 text-[13px] text-text-secondary transition-colors lg:block hover:text-text-primary ${focusRing}`}
      >
        Docs
      </a>
      {teamId && <AssistantButton teamId={teamId} />}
      <div className="ml-1.5">
        <AccountMenu />
      </div>
    </header>
  );
}
