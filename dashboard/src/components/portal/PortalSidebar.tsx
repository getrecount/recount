import { useParams } from '@tanstack/react-router';
import { LayoutGrid } from 'lucide-react';

import PortalHomeMark from '@/components/portal/PortalHomeMark';
import PoweredByRecount from '@/components/portal/PoweredByRecount';
import PortalAccountMenu from '@/components/portal/PortalAccountMenu';
import PortalLink from '@/components/portal/PortalLink';
import {
  usePortalProjects,
  useRouteSlugs
} from '@/contexts/PortalBrandingContext';
import { usePortalStatus } from '@/hooks/usePortalOverview';
import { usePortalReports } from '@/hooks/usePortalReports';
import { usePortalRecordSets } from '@/hooks/useRecordsApi';
import { portalPath } from '@/config';
import { plural } from '@/utils/portalStatus';

const itemClass =
  'flex min-w-0 items-center gap-2.5 rounded-control px-2.5 py-1.5 text-sm text-text-secondary transition-colors hover:bg-text-primary/[0.04] hover:text-text-primary focus-visible:outline-2 focus-visible:outline-accent';
const activeItem = {
  className: '!text-text-primary font-semibold bg-text-primary/[0.06]'
};
const subItemClass =
  'block rounded-control py-1.5 pl-3 pr-2.5 text-[13px] text-text-secondary transition-colors hover:bg-text-primary/[0.04] hover:text-text-primary focus-visible:outline-2 focus-visible:outline-accent';
const activeSubItem = { className: '!text-text-primary font-semibold' };

function SectionLabel({ children }: { children: React.ReactNode }) {
  return (
    <p className="px-2.5 pb-1.5 text-[11px] font-semibold uppercase tracking-[0.06em] text-text-muted">
      {children}
    </p>
  );
}

// Records and Reports show only once they have content and the team has the
// feature.
function ProjectPages({
  onNavigate,
  nested
}: {
  onNavigate?: () => void;
  nested: boolean;
}) {
  const { portalSlug } = useRouteSlugs();
  const reports = usePortalReports();
  const showReports =
    !!reports.data &&
    (reports.data.reports.length > 0 || reports.data.scopedTemplates > 0);
  const recordSets = usePortalRecordSets();
  const showRecords = !!recordSets.data && recordSets.data.length > 0;
  if (!portalSlug) {
    return null;
  }
  const pages = [
    { path: '/traces', label: 'Traces' },
    { path: '/summaries', label: 'Summaries' },
    ...(showRecords ? [{ path: '/records', label: 'Records' }] : []),
    ...(showReports ? [{ path: '/reports', label: 'Reports' }] : [])
  ];
  return (
    <ul
      className={
        nested
          ? 'mb-1 ml-[1.15rem] mt-0.5 border-l border-border pl-1.5'
          : 'flex flex-col gap-0.5'
      }
    >
      {pages.map((page) => (
        <li key={page.path}>
          <PortalLink
            to={portalPath(portalSlug, page.path)}
            className={nested ? subItemClass : itemClass}
            activeProps={nested ? activeSubItem : activeItem}
            onClick={onNavigate}
          >
            {page.label}
          </PortalLink>
        </li>
      ))}
    </ul>
  );
}

// Always today, whatever period the page shows; nothing when all's well.
function TodayNote({ slug }: { slug: string }) {
  const status = usePortalStatus();
  const today = status.data?.projects.find((p) => p.slug === slug);
  if (!today) {
    return null;
  }
  if (today.errorCount) {
    return (
      <span
        title="Failed today"
        className="shrink-0 text-xs font-semibold text-danger"
      >
        {today.errorCount.toLocaleString()} failed
        <span className="sr-only"> today</span>
      </span>
    );
  }
  if (today.warnCount) {
    return (
      <span
        title="Warnings today"
        className="shrink-0 text-xs font-semibold text-warning"
      >
        {plural(today.warnCount, 'warning')}
        <span className="sr-only"> today</span>
      </span>
    );
  }
  return null;
}

export default function PortalSidebar({
  onNavigate
}: {
  onNavigate?: () => void;
}) {
  // Not useRouteSlugs', which has the project's on the end.
  const { portalSlug: portal } = useParams({ strict: false }) as {
    portalSlug?: string;
  };
  const { projects, project } = usePortalProjects();
  const several = projects.length > 1;
  const home = portal ? `/${portal}` : null;

  return (
    <div className="flex h-full min-h-0 flex-col">
      <div className="flex h-14 shrink-0 items-center px-4">
        <PortalHomeMark onNavigate={onNavigate} />
      </div>

      <nav
        aria-label="Portal"
        className="flex min-h-0 flex-1 flex-col gap-5 overflow-y-auto px-2.5 py-3"
      >
        {several && portal ? (
          <>
            <PortalLink
              to={`/${portal}`}
              className={itemClass}
              activeProps={activeItem}
              activeOptions={{ exact: true }}
              onClick={onNavigate}
            >
              <LayoutGrid size={15} aria-hidden className="shrink-0" />
              Overview
            </PortalLink>
            <div>
              <SectionLabel>Services</SectionLabel>
              <ul className="flex flex-col gap-0.5">
                {projects.map((p) => (
                  <li key={p.slug}>
                    <PortalLink
                      to={`/${portal}/${p.slug}`}
                      className={itemClass}
                      activeProps={activeItem}
                      onClick={onNavigate}
                    >
                      <span className="min-w-0 flex-1 truncate">{p.label}</span>
                      <TodayNote slug={p.slug} />
                    </PortalLink>
                    {project?.slug === p.slug && (
                      <ProjectPages onNavigate={onNavigate} nested />
                    )}
                  </li>
                ))}
              </ul>
            </div>
          </>
        ) : (
          project && <ProjectPages onNavigate={onNavigate} nested={false} />
        )}
      </nav>

      {home && (
        <div className="shrink-0 border-t border-border p-2.5">
          <PortalAccountMenu homePath={home} />
          <div className="px-2.5 pt-2 text-[11px] text-text-muted">
            <PoweredByRecount />
          </div>
        </div>
      )}
    </div>
  );
}
