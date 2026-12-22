import { ExternalLink } from 'lucide-react';

import PageHeader, { PageBody } from '@/components/PageHeader';
import EmptyState from '@/components/EmptyState';
import Skeleton, { useMinLoadingTime } from '@/components/Skeleton';
import { useTeam } from '@/contexts/TeamContext';

const linkBtnClassName =
  'flex items-center gap-1.5 rounded-control border border-border bg-bg-elevated px-3 py-1.5 text-sm text-text-secondary';

export default function PortalAccessPage() {
  const { portalProjects, portalProjectsLoading } = useTeam();
  const showSkeleton = useMinLoadingTime(portalProjectsLoading);

  return (
    <>
      <PageHeader
        title="Portal access"
        subtitle="Portals you have access to. Each opens in a new tab."
      />
      <PageBody>
        {!showSkeleton && portalProjects.length === 0 ? (
          <EmptyState
            ghost="cards"
            title="No portal access yet"
            description="Portals you've been added to will show up here."
          />
        ) : showSkeleton ? (
          <div className="flex flex-col gap-3">
            {[0, 1, 2].map((i) => (
              <Skeleton key={i} className="h-28 w-full" />
            ))}
          </div>
        ) : (
          <div className="flex flex-col gap-3">
            {portalProjects.map((pp) => (
              <a
                key={pp.id}
                href={pp.portalUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="block card p-5 transition-colors hover:bg-bg-elevated"
              >
                <div className="flex items-start justify-between gap-4">
                  <div className="min-w-0">
                    <p className="text-lg font-semibold text-text-primary">
                      {pp.branding.title ?? pp.portalName}
                    </p>
                    <div className="mt-1 flex items-center gap-4 text-sm text-text-muted">
                      <span>{pp.teamName}</span>
                    </div>
                    {pp.branding.description && (
                      <p className="mt-2 line-clamp-2 text-sm text-text-muted">
                        {pp.branding.description}
                      </p>
                    )}
                  </div>

                  <div className="flex shrink-0 items-center gap-2">
                    <span className="flex items-center gap-1.5 rounded-control border border-border bg-bg-elevated px-3 py-1 text-xs text-text-secondary">
                      Portal user
                    </span>
                  </div>
                </div>

                <div className="mt-4 flex items-center gap-2">
                  <span className={linkBtnClassName}>
                    <ExternalLink size={14} />
                    Open portal
                  </span>
                </div>
              </a>
            ))}
          </div>
        )}
      </PageBody>
    </>
  );
}
