import { FileText } from 'lucide-react';
import { format, parseISO } from 'date-fns';

import PortalLink from '@/components/portal/PortalLink';
import PortalPanel from '@/components/portal/PortalPanel';
import { portalPath } from '@/config';
import type { PortalOverviewProject } from '@/types/portalOverview';

const MAX_SHOWN = 5;

// Renders nothing when there are none; most portals never use reports.
export default function LatestReports({
  portalSlug,
  projects
}: {
  portalSlug: string;
  projects: PortalOverviewProject[];
}) {
  const reports = projects
    .flatMap((project) =>
      project.reports.map((report) => ({ project, report }))
    )
    .sort((a, b) => b.report.dateCreated.localeCompare(a.report.dateCreated))
    .slice(0, MAX_SHOWN);
  if (reports.length === 0) {
    return null;
  }
  return (
    <PortalPanel title="Latest reports">
      <ul className="mt-2">
        {reports.map(({ project, report }) => (
          <li key={report.id} className="border-t border-border">
            <PortalLink
              to={portalPath(
                `${portalSlug}/${project.slug}`,
                `/reports/${report.id}`
              )}
              className="-mx-2 flex items-center gap-3 rounded-control px-2 py-2.5 transition-colors hover:bg-text-primary/[0.035] focus-visible:outline-2 focus-visible:outline-accent"
            >
              <FileText
                size={15}
                aria-hidden
                className="shrink-0 text-text-muted"
              />
              <span className="min-w-0 flex-1 truncate text-sm font-medium text-text-primary">
                {report.templateName}
                {!report.final && (
                  <span className="ml-2 text-[13px] font-normal text-warning">
                    Provisional
                  </span>
                )}
              </span>
              <span className="hidden shrink-0 rounded-control bg-text-primary/[0.05] px-2.5 py-0.5 text-xs font-medium text-text-secondary sm:inline">
                {project.label}
              </span>
              <span className="w-14 shrink-0 text-right text-[13px] text-text-muted">
                {format(parseISO(report.dateCreated), 'd MMM')}
              </span>
            </PortalLink>
          </li>
        ))}
      </ul>
    </PortalPanel>
  );
}
