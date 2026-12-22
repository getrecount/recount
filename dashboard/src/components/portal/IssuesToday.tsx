import { Check, ChevronRight } from 'lucide-react';

import PortalLink from '@/components/portal/PortalLink';
import PortalPanel from '@/components/portal/PortalPanel';
import { portalPath } from '@/config';
import { plural } from '@/utils/portalStatus';
import type { PortalOverviewProject } from '@/types/portalOverview';

const MAX_SHOWN = 6;

export default function IssuesToday({
  portalSlug,
  projects
}: {
  portalSlug: string;
  projects: PortalOverviewProject[];
}) {
  const issues = projects
    .flatMap((project) => project.issues.map((issue) => ({ project, issue })))
    .sort(
      (a, b) =>
        b.issue.errorCount - a.issue.errorCount ||
        b.issue.warnCount - a.issue.warnCount
    );
  const more = issues.length - MAX_SHOWN;

  return (
    <PortalPanel title="Needs attention">
      {issues.length === 0 ? (
        <p className="mt-2 flex items-center gap-2 border-t border-border pt-3 text-sm text-text-secondary">
          <Check
            size={16}
            strokeWidth={2.4}
            aria-hidden
            className="shrink-0 text-success"
          />
          Nothing failed or warned today.
        </p>
      ) : (
        <ul className="mt-2">
          {issues.slice(0, MAX_SHOWN).map(({ project, issue }) => (
            <li
              key={`${project.slug} ${issue.name} ${issue.environment ?? ''}`}
              className="border-t border-border"
            >
              <PortalLink
                to={portalPath(
                  `${portalSlug}/${project.slug}`,
                  '/traces/group'
                )}
                search={{
                  name: issue.name,
                  env: issue.environment ?? undefined,
                  from: project.today,
                  to: project.today
                }}
                className="-mx-2 grid grid-cols-[minmax(0,1fr)_auto_auto] items-center gap-3 rounded-control px-2 py-2.5 transition-colors hover:bg-text-primary/[0.035] focus-visible:outline-2 focus-visible:outline-accent"
              >
                <span className="min-w-0">
                  <span className="block truncate text-sm font-medium text-text-primary">
                    {issue.topReason ?? issue.name}
                  </span>
                  <span className="block truncate text-[13px] text-text-muted">
                    {[
                      project.label,
                      issue.topReason ? issue.name : null,
                      issue.environment
                    ]
                      .filter(Boolean)
                      .join(' · ')}
                  </span>
                </span>
                <span
                  className={`whitespace-nowrap text-[13px] font-semibold ${issue.errorCount ? 'text-danger' : 'text-warning'}`}
                >
                  {issue.errorCount
                    ? `${issue.errorCount.toLocaleString()} failed`
                    : plural(issue.warnCount, 'warning')}
                </span>
                <ChevronRight
                  size={15}
                  aria-hidden
                  className="text-text-muted"
                />
              </PortalLink>
            </li>
          ))}
        </ul>
      )}
      {more > 0 && (
        <p className="border-t border-border pt-2.5 text-[13px] text-text-muted">
          {more === 1
            ? "1 more issue today, on its service's pages."
            : `${more} more issues today, on their services' pages.`}
        </p>
      )}
    </PortalPanel>
  );
}
