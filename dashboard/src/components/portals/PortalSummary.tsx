import { ExternalLink } from 'lucide-react';

import CopyButton from '@/components/CopyButton';
import PortalBrandStrip from '@/components/portals/PortalBrandStrip';
import { formatRelativeTime } from '@/utils/format';
import { plural } from '@/utils/portalStatus';
import type { Portal } from '@/types/projectMember';

function Fact({
  label,
  children
}: {
  label: string;
  children: React.ReactNode;
}) {
  return (
    <div className="min-w-0">
      <dt className="text-xs text-text-muted">{label}</dt>
      <dd className="mt-0.5 truncate text-sm font-medium text-text-primary">
        {children}
      </dd>
    </div>
  );
}

export default function PortalSummary({
  portal,
  logoUrl,
  userCount,
  pendingCount
}: {
  portal: Portal;
  logoUrl: string | null;
  userCount: number;
  pendingCount: number;
}) {
  return (
    <section
      aria-label="Portal summary"
      className="card flex flex-col overflow-hidden md:flex-row"
    >
      <PortalBrandStrip
        portal={portal}
        logoUrl={logoUrl}
        className="h-24 shrink-0 border-b border-border md:h-auto md:w-72 md:border-b-0 md:border-r"
      />
      <div className="flex min-w-0 flex-1 flex-col gap-4 p-5">
        <div className="min-w-0">
          <p className="text-xs text-text-muted">Address</p>
          <div className="mt-0.5 flex min-w-0 items-center gap-1">
            <a
              href={portal.url}
              target="_blank"
              rel="noreferrer"
              className="flex min-w-0 items-center gap-1.5 font-mono text-sm text-text-primary hover:underline"
            >
              <span className="truncate">{portal.url}</span>
              <ExternalLink size={13} aria-hidden className="shrink-0" />
            </a>
            <CopyButton
              text={portal.url}
              aria-label="Copy the portal's address"
              className="shrink-0 rounded-control p-1.5 text-text-muted transition-colors hover:bg-bg-elevated hover:text-text-primary"
            />
          </div>
        </div>
        <dl className="grid grid-cols-2 gap-4 sm:grid-cols-3">
          <Fact label="Shows">
            {portal.projects.length === 0
              ? 'No projects yet'
              : plural(portal.projects.length, 'project')}
          </Fact>
          <Fact label="Users">
            {plural(userCount, 'user')}
            {pendingCount > 0 && (
              <span className="font-normal text-text-muted">
                {' '}
                · {pendingCount} invited
              </span>
            )}
          </Fact>
          <Fact label="Updated">{formatRelativeTime(portal.dateUpdated)}</Fact>
        </dl>
      </div>
    </section>
  );
}
