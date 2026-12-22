import { format, parseISO, subDays } from 'date-fns';

import ErrorMessage from '@/components/ErrorMessage';
import FigureBand from '@/components/portal/FigureBand';
import IssuesToday from '@/components/portal/IssuesToday';
import LatestReports from '@/components/portal/LatestReports';
import RefreshButton from '@/components/RefreshButton';
import ServiceTile from '@/components/portal/ServiceTile';
import StatusHeadline from '@/components/portal/StatusHeadline';
import { usePortalOverview, todayOf, toneOf } from '@/hooks/usePortalOverview';
import { percentThrough, plural, type StatusLine } from '@/utils/portalStatus';
import type { PortalOverviewProject } from '@/types/portalOverview';

function describeOverview(projects: PortalOverviewProject[]): StatusLine {
  const failing = projects.filter((p) => toneOf(p) === 'error');
  const warning = projects.filter((p) => toneOf(p) === 'warn');
  const active = projects.filter((p) => toneOf(p) !== 'idle');
  const troubled = [...failing, ...warning];
  if (active.length === 0) {
    return {
      lead: 'Nothing has run yet today.',
      follow: null,
      detail: 'Each service shows up here as soon as it does something.',
      tone: 'idle'
    };
  }
  if (troubled.length === 0) {
    return {
      lead: 'Everything is running normally.',
      follow: null,
      detail: `Nothing failed or warned today, across ${plural(projects.length, 'service')}.`,
      tone: 'ok'
    };
  }
  const details = troubled.map((p) => {
    const today = todayOf(p);
    return today.errorCount
      ? `${plural(today.errorCount, 'run')} failed in ${p.label}`
      : `${plural(today.warnCount, 'run')} had warnings in ${p.label}`;
  });
  return {
    lead:
      troubled.length === 1
        ? `${troubled[0].label} needs attention.`
        : `${troubled.length} of ${projects.length} services need attention.`,
    follow: null,
    detail: `${details.join('; ')} today.`,
    tone: failing.length > 0 ? 'error' : 'warn'
  };
}

// Each service's today is in its own timezone.
function totalsOf(projects: PortalOverviewProject[]) {
  return projects.reduce(
    (t, p) => {
      const today = todayOf(p);
      const yesterday = format(subDays(parseISO(p.today), 1), 'yyyy-MM-dd');
      return {
        runs: t.runs + today.total,
        errors: t.errors + today.errorCount,
        warns: t.warns + today.warnCount,
        yesterday:
          t.yesterday + (p.days.find((d) => d.date === yesterday)?.total ?? 0)
      };
    },
    { runs: 0, errors: 0, warns: 0, yesterday: 0 }
  );
}

// The landing page of a portal with more than one service.
export default function PortalOverviewPage({
  portalSlug
}: {
  portalSlug: string;
}) {
  const overview = usePortalOverview();

  if (overview.isError) {
    return (
      <ErrorMessage
        message="This couldn't be loaded. Refresh the page to try again."
        variant="banner"
      />
    );
  }
  if (!overview.data) {
    return null;
  }
  const { projects } = overview.data;
  const totals = totalsOf(projects);
  const hasReports = projects.some((p) => p.reports.length > 0);

  return (
    <div className="flex flex-col gap-4 pb-12">
      <StatusHeadline
        status={describeOverview(projects)}
        aside={<RefreshButton queries={[overview]} />}
      />
      <FigureBand
        label="Today's totals"
        figures={[
          {
            label: 'Runs today',
            value: totals.runs.toLocaleString(),
            note: `${totals.yesterday.toLocaleString()} yesterday`
          },
          {
            label: 'Went through',
            value: percentThrough(totals.runs, totals.errors),
            note: "Runs that didn't fail."
          },
          {
            label: 'Failed today',
            value: totals.errors.toLocaleString(),
            note: 'Runs where a step reported an error.',
            tone: totals.errors ? 'danger' : 'quiet'
          },
          {
            label: 'With warnings today',
            value: totals.warns.toLocaleString(),
            note: 'Runs that finished but flagged something to check.',
            tone: totals.warns ? 'warning' : 'quiet'
          }
        ]}
      />
      <div className="grid gap-4 [grid-template-columns:repeat(auto-fill,minmax(min(100%,20rem),1fr))]">
        {projects.map((project) => (
          <ServiceTile
            key={project.slug}
            portalSlug={portalSlug}
            project={project}
          />
        ))}
      </div>
      <div
        className={`grid items-start gap-4 ${hasReports ? 'xl:grid-cols-2' : ''}`}
      >
        <IssuesToday portalSlug={portalSlug} projects={projects} />
        <LatestReports portalSlug={portalSlug} projects={projects} />
      </div>
    </div>
  );
}
