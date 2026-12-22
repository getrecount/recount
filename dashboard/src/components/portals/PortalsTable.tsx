import { ExternalLink } from 'lucide-react';

import { buttonClassName } from '@/components/Button';
import { focusRing } from '@/components/focusRing';
import PortalBrandStrip from '@/components/portals/PortalBrandStrip';
import Table, { type Column } from '@/components/Table';
import { formatRelativeTime } from '@/utils/format';
import type { Portal } from '@/types/projectMember';

export default function PortalsTable({
  portals,
  logoUrlOf,
  onOpen
}: {
  portals: Portal[];
  logoUrlOf: (portal: Portal) => string | null;
  onOpen: (portal: Portal) => void;
}) {
  const columns: Column<Portal>[] = [
    {
      key: 'name',
      header: 'Portal',
      render: (portal) => (
        <div className="flex min-w-0 items-center gap-3">
          <PortalBrandStrip
            portal={portal}
            logoUrl={logoUrlOf(portal)}
            size="sm"
            className="h-10 w-24 shrink-0 overflow-hidden rounded-control border border-border"
          />
          {/* Capped, as a table cell grows to fit rather than truncating. */}
          <div className="min-w-0 max-w-sm">
            {/* For keyboard users; the row's click covers the mouse. */}
            <button
              onClick={(e) => {
                e.stopPropagation();
                onOpen(portal);
              }}
              className={`block max-w-full truncate rounded-control text-left font-medium ${focusRing}`}
            >
              {portal.name}
            </button>
            {portal.description && (
              <p className="mt-0.5 truncate text-xs text-text-muted">
                {portal.description}
              </p>
            )}
          </div>
        </div>
      )
    },
    {
      key: 'projects',
      header: 'Projects',
      render: (portal) =>
        portal.projects.length === 0 ? (
          <span className="text-text-muted">None yet</span>
        ) : (
          <span className="block max-w-64 truncate text-text-secondary">
            {portal.projects.map((p) => p.label).join(', ')}
          </span>
        )
    },
    {
      key: 'users',
      header: 'Users',
      align: 'right',
      render: (portal) => {
        const pending = portal.invitationCount ?? 0;
        return (
          <span className="whitespace-nowrap tabular-nums text-text-secondary">
            {portal.memberCount ?? 0}
            {pending > 0 && (
              <span className="text-warning"> · {pending} pending</span>
            )}
          </span>
        );
      }
    },
    {
      key: 'updated',
      header: 'Updated',
      render: (portal) => (
        <span className="whitespace-nowrap text-text-secondary">
          {formatRelativeTime(portal.dateUpdated)}
        </span>
      )
    },
    {
      key: 'actions',
      header: '',
      shrink: true,
      render: (portal) => (
        <div className="flex justify-end">
          {/* Its own link, so the row's click doesn't take it too. */}
          <a
            href={portal.url}
            target="_blank"
            rel="noreferrer"
            onClick={(e) => e.stopPropagation()}
            className={buttonClassName('secondary', '', 'xs')}
          >
            <ExternalLink size={12} />
            {/* One flex item, so the button's gap doesn't split the words. */}
            <span>
              Open <span className="sr-only">{portal.name} </span>portal
            </span>
          </a>
        </div>
      )
    }
  ];

  return (
    <Table
      columns={columns}
      rows={portals}
      rowKey={(portal) => portal.id}
      onRowClick={onOpen}
    />
  );
}
