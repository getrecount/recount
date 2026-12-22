import { Check, ChevronRight } from 'lucide-react';
import { format, parseISO, subDays } from 'date-fns';

import DailyStrip from '@/components/portal/DailyStrip';
import PortalLink from '@/components/portal/PortalLink';
import { StatusPill } from '@/components/portal/StatusHeadline';
import { portalPanelBaseClass } from '@/components/portal/panel';
import { todayOf, toneOf } from '@/hooks/usePortalOverview';
import { portalPath } from '@/config';
import { formatDuration } from '@/utils/format';
import { fillDays, percentThrough, plural } from '@/utils/portalStatus';
import type { PortalOverviewProject } from '@/types/portalOverview';

// As many days as the overview has for each.
const DAYS = 14;

const toneBorder = {
  error: 'border-danger/35 hover:border-danger/60',
  warn: 'border-warning/35 hover:border-warning/60',
  ok: 'border-border hover:border-border-strong',
  idle: 'border-border hover:border-border-strong'
} as const;

function statusText(project: PortalOverviewProject): string {
  const today = todayOf(project);
  switch (toneOf(project)) {
    case 'error':
      return `${today.errorCount.toLocaleString()} failed today`;
    case 'warn':
      return `${plural(today.warnCount, 'warning')} today`;
    case 'ok':
      return 'Running normally';
    default:
      return 'Nothing run today';
  }
}

function Figure({ label, value }: { label: string; value: string }) {
  return (
    <div className="min-w-0">
      <div className="text-xs text-text-muted">{label}</div>
      <div className="mt-0.5 truncate text-lg font-semibold leading-tight tracking-[-0.02em] text-text-primary">
        {value}
      </div>
    </div>
  );
}

function TopIssue({ project }: { project: PortalOverviewProject }) {
  const [top, ...rest] = project.issues;
  if (!top) {
    const ok = toneOf(project) === 'ok';
    return (
      <span className="flex min-w-0 flex-1 items-center gap-1.5 truncate text-text-secondary">
        {ok && (
          <Check
            size={14}
            strokeWidth={2.4}
            aria-hidden
            className="shrink-0 text-success"
          />
        )}
        {ok ? 'Nothing failed or warned today' : 'Nothing has run today'}
      </span>
    );
  }
  return (
    <span className="min-w-0 flex-1 truncate">
      <span
        className={`font-medium ${top.errorCount ? 'text-danger' : 'text-warning'}`}
      >
        {top.topReason ?? top.name}
      </span>
      <span className="text-text-muted">
        {' · '}
        {top.errorCount
          ? `${top.errorCount.toLocaleString()} failed`
          : plural(top.warnCount, 'warning')}
        {rest.length > 0 && `, and ${plural(rest.length, 'other issue')}`}
      </span>
    </span>
  );
}

export default function ServiceTile({
  portalSlug,
  project
}: {
  portalSlug: string;
  project: PortalOverviewProject;
}) {
  const today = todayOf(project);
  const tone = toneOf(project);
  const days = fillDays(
    project.days,
    format(subDays(parseISO(project.today), DAYS - 1), 'yyyy-MM-dd'),
    project.today
  );

  return (
    <PortalLink
      to={portalPath(`${portalSlug}/${project.slug}`, '/summaries')}
      className={`${portalPanelBaseClass} ${toneBorder[tone]} group flex flex-col gap-4 p-4 transition-colors focus-visible:outline-2 focus-visible:outline-accent sm:p-5`}
    >
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <h2 className="truncate text-[15px] font-semibold tracking-[-0.01em] text-text-primary">
            {project.label}
          </h2>
          {project.description && (
            <p className="mt-0.5 truncate text-[13px] text-text-secondary">
              {project.description}
            </p>
          )}
        </div>
        <StatusPill tone={tone}>{statusText(project)}</StatusPill>
      </div>

      <div className="grid grid-cols-3 gap-3">
        <Figure label="Runs today" value={today.total.toLocaleString()} />
        <Figure
          label="Went through"
          value={percentThrough(today.total, today.errorCount)}
        />
        <Figure
          label="Typical time"
          value={
            today.p50DurationMs === null
              ? '–'
              : formatDuration(today.p50DurationMs)
          }
        />
      </div>

      <DailyStrip days={days} today={project.today} compact />

      <div className="mt-auto flex items-center gap-2 border-t border-border pt-3 text-[13px]">
        <TopIssue project={project} />
        <ChevronRight
          size={15}
          aria-hidden
          className="shrink-0 text-text-muted transition-colors group-hover:text-text-primary"
        />
      </div>
    </PortalLink>
  );
}
