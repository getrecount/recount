import { Fragment } from 'react';
import {
  Lock,
  Monitor,
  Moon,
  PanelLeftClose,
  PanelLeftOpen,
  Sun
} from 'lucide-react';
import { Link, useParams } from '@tanstack/react-router';

import { focusRingInset } from './focusRing';
import { useMinLoadingTime } from './Skeleton';
import { Tooltip } from './Tooltip';
import { useSidebar } from '@/contexts/SidebarContext';
import { useTeam } from '@/contexts/TeamContext';
import { useTheme } from '@/contexts/ThemeContext';
import {
  useProjectPages,
  useTeamPages,
  type NavPage
} from '@/hooks/useNavPages';
import { useProjectCounts } from '@/hooks/useProjectCounts';
import { getOperator } from '@/plugins';

// Collapsed, the aside carries data-collapsed and items read it through
// group/sidebar.
const item = `relative flex items-center gap-2.5 rounded-control px-3 py-2 text-sm text-text-secondary transition-colors hover:bg-text-primary/[0.05] hover:text-text-primary ${focusRingInset} [&_svg]:text-text-muted group-data-[collapsed=true]/sidebar:justify-center group-data-[collapsed=true]/sidebar:px-0`;
const itemActive =
  '!bg-accent-muted !text-accent-hover font-medium [&_svg]:!text-accent light:!bg-bg-surface light:!text-text-primary light:shadow-[0_0_0_1px_var(--color-card-ring),0_1px_2px_rgb(60_40_20/0.06)]';
const itemName = 'truncate group-data-[collapsed=true]/sidebar:sr-only';
const itemCount = 'ml-auto shrink-0 group-data-[collapsed=true]/sidebar:hidden';
const groupLabel =
  'px-3 pb-1.5 pt-4 text-[11px] font-medium uppercase tracking-[0.06em] text-text-muted group-data-[collapsed=true]/sidebar:sr-only';
const groupRule =
  'mx-2 my-2 hidden h-px bg-border group-data-[collapsed=true]/sidebar:block';

const footerLink =
  'rounded-control px-1.5 py-1 text-xs text-text-muted transition-colors hover:text-text-primary';
const footerButton = `flex size-7 items-center justify-center rounded-control text-text-muted transition-colors hover:bg-text-primary/[0.06] hover:text-text-primary ${focusRingInset}`;

const compact = new Intl.NumberFormat('en', {
  notation: 'compact',
  maximumFractionDigits: 1
});

function ItemTip({
  name,
  tip,
  children
}: {
  name: string;
  tip?: string;
  children: React.ReactNode;
}) {
  const { collapsed } = useSidebar();
  if (collapsed) {
    return (
      <Tooltip label={name} description={tip}>
        {children}
      </Tooltip>
    );
  }
  return tip ? <Tooltip label={tip}>{children}</Tooltip> : <>{children}</>;
}

// Pages the team doesn't have show dimmed with a lock.
function NavItem({ page, count }: { page: NavPage; count?: React.ReactNode }) {
  const Icon = page.icon;
  if (page.unavailableTip) {
    return (
      <ItemTip name={page.name} tip={page.unavailableTip}>
        <div className={`${item} cursor-default opacity-50`}>
          <Icon size={16} className="shrink-0" />
          <span className={itemName}>{page.name}</span>
          <Lock
            aria-hidden
            size={12}
            className={`${itemCount} !text-text-muted/70`}
          />
          <span className="sr-only">(not available)</span>
        </div>
      </ItemTip>
    );
  }
  return (
    <ItemTip name={page.name} tip={page.tip}>
      <Link
        {...page.link}
        className={item}
        activeProps={{ className: itemActive }}
      >
        <Icon size={16} className="shrink-0" />
        <span className={itemName}>{page.name}</span>
        {count}
      </Link>
    </ItemTip>
  );
}

function NavSkeleton() {
  return (
    <div className="flex items-center gap-2.5 rounded-control px-3 py-2.5">
      <div className="size-4 shrink-0 animate-pulse rounded bg-text-muted/20" />
      <div className="h-3 w-20 animate-pulse rounded bg-text-muted/20 group-data-[collapsed=true]/sidebar:hidden" />
    </div>
  );
}

function TeamNav({ teamId }: { teamId: string }) {
  return useTeamPages(teamId).map((page) => (
    <NavItem key={page.key} page={page} />
  ));
}

// Hidden from screen readers; the link reads as just "Traces".
function TraceCount({ count }: { count: number }) {
  return (
    <span
      aria-hidden
      title={`${count.toLocaleString()} in the last 30 days`}
      className={`${itemCount} font-mono text-[11px] text-text-muted`}
    >
      {compact.format(count)}
    </span>
  );
}

// `meaning` is for screen readers, after the number.
function ProblemCount({ count, meaning }: { count: number; meaning: string }) {
  return (
    <>
      <span
        className={`${itemCount} rounded-control bg-danger-muted px-1.5 text-[11px] font-medium text-danger`}
      >
        {compact.format(count)}
        <span className="sr-only"> {meaning}</span>
      </span>
      <span
        aria-hidden
        className="absolute right-2.5 top-1.5 hidden size-1.5 rounded-full bg-danger group-data-[collapsed=true]/sidebar:block"
      />
    </>
  );
}

function ProjectNav({
  teamId,
  projectSlug
}: {
  teamId: string;
  projectSlug: string;
}) {
  const { pages, pending } = useProjectPages(teamId, projectSlug);
  const showPending = useMinLoadingTime(pending);
  const counts = useProjectCounts(teamId, projectSlug, {
    failures: pages.some((p) => p.key === 'ingest-failures')
  });
  const firstAdmin = pages.find((p) => p.admin);
  return (
    <>
      {pages.map((page) => (
        <Fragment key={page.key}>
          {page === firstAdmin && (
            <>
              <div className={groupLabel}>Admin</div>
              <div aria-hidden className={groupRule} />
            </>
          )}
          <NavItem
            page={page}
            count={
              page.key === 'traces' && counts.traces !== undefined ? (
                <TraceCount count={counts.traces} />
              ) : page.key === 'issues' && counts.issues ? (
                <ProblemCount count={counts.issues} meaning="open" />
              ) : page.key === 'ingest-failures' && counts.failures ? (
                <ProblemCount
                  count={counts.failures}
                  meaning="in the last 7 days"
                />
              ) : undefined
            }
          />
        </Fragment>
      ))}
      {showPending && (
        <>
          <NavSkeleton />
          <NavSkeleton />
          <NavSkeleton />
        </>
      )}
    </>
  );
}

// A project's pages inside a project, the team's everywhere else.
export default function Sidebar() {
  const { activeTeam, loading } = useTeam();
  const { projectSlug } = useParams({ strict: false });
  const { theme, themePreference, cycleThemePreference } = useTheme();
  const { collapsed, toggle } = useSidebar();
  const showTeamSkeleton = useMinLoadingTime(loading);
  const teamId = activeTeam?.slug;
  const themeLabel =
    themePreference === 'system'
      ? 'System theme'
      : theme === 'dark'
        ? 'Dark theme'
        : 'Light theme';
  const toggleLabel = collapsed ? 'Expand sidebar' : 'Collapse sidebar';

  return (
    <aside
      data-collapsed={collapsed}
      className={`group/sidebar fixed bottom-0 left-0 top-14 z-20 flex flex-col border-r border-border light:border-r-transparent text-text-primary surface-frame ${collapsed ? 'w-14' : 'w-56'}`}
    >
      <nav
        aria-label={projectSlug ? 'Project' : 'Team'}
        className="flex min-h-0 flex-1 flex-col gap-0.5 overflow-y-auto overflow-x-hidden px-2 py-3"
      >
        {showTeamSkeleton ? (
          <>
            <NavSkeleton />
            <NavSkeleton />
            <NavSkeleton />
          </>
        ) : teamId && projectSlug ? (
          <ProjectNav teamId={teamId} projectSlug={projectSlug} />
        ) : teamId ? (
          <TeamNav teamId={teamId} />
        ) : null}
      </nav>

      <div
        className={`flex items-center gap-0.5 border-t border-border py-2 ${collapsed ? 'flex-col px-2' : 'px-3'}`}
      >
        {!collapsed &&
          getOperator()?.supportLinks?.map(({ label, href }) => (
            <a
              key={href}
              href={href}
              target={href.startsWith('mailto:') ? undefined : '_blank'}
              className={footerLink}
            >
              {label}
            </a>
          ))}
        <Tooltip
          label={`${themeLabel} - click to switch`}
          className={collapsed ? '' : 'ml-auto'}
        >
          <button
            onClick={cycleThemePreference}
            aria-label={themeLabel}
            className={footerButton}
          >
            {themePreference === 'system' ? (
              <Monitor size={14} />
            ) : theme === 'dark' ? (
              <Moon size={14} />
            ) : (
              <Sun size={14} />
            )}
          </button>
        </Tooltip>
        <Tooltip label={toggleLabel}>
          <button
            onClick={toggle}
            aria-label={toggleLabel}
            aria-expanded={!collapsed}
            className={footerButton}
          >
            {collapsed ? (
              <PanelLeftOpen size={14} />
            ) : (
              <PanelLeftClose size={14} />
            )}
          </button>
        </Tooltip>
      </div>
    </aside>
  );
}
