import type { ReactNode } from 'react';

import { portalPanelBaseClass } from './panel';
import type { StatusLine, StatusTone } from '@/utils/portalStatus';

const pillTone: Record<StatusTone, string> = {
  ok: 'bg-success/12 text-success',
  warn: 'bg-warning/14 text-warning',
  error: 'bg-danger/12 text-danger',
  idle: 'bg-text-muted/10 text-text-secondary'
};

const pillLabel: Record<StatusTone, string> = {
  ok: 'All running normally',
  warn: 'Running, with warnings',
  error: 'Needs attention',
  idle: 'Nothing running'
};

export function StatusPill({
  tone,
  children
}: {
  tone: StatusTone;
  children?: ReactNode;
}) {
  return (
    <span
      className={`inline-flex shrink-0 items-center whitespace-nowrap rounded-control px-2.5 py-1 text-[13px] font-semibold ${pillTone[tone]}`}
    >
      {children ?? pillLabel[tone]}
    </span>
  );
}

const barBorder: Record<StatusTone, string> = {
  ok: 'border-border',
  warn: 'border-warning/40',
  error: 'border-danger/40',
  idle: 'border-border'
};

// A portal page's header, kept to one bar so the figures start just under it.
export default function StatusHeadline({
  status,
  aside,
  showPill = true
}: {
  status: StatusLine;
  aside?: ReactNode;
  showPill?: boolean;
}) {
  return (
    <header
      className={`${portalPanelBaseClass} ${barBorder[status.tone]} flex flex-wrap items-center gap-x-6 gap-y-3 px-4 py-3 sm:px-5`}
    >
      <div className="min-w-0 flex-1 basis-80">
        <h1 className="text-balance text-[17px] font-semibold leading-snug tracking-[-0.01em] text-text-primary">
          {status.lead}
          {status.follow && (
            <span className="text-text-muted"> {status.follow}</span>
          )}
        </h1>
        {status.detail && (
          <p className="mt-0.5 text-[13px] leading-relaxed text-text-secondary">
            {status.detail}
          </p>
        )}
      </div>
      {(aside || showPill) && (
        <div className="flex flex-wrap items-center gap-2">
          {showPill && <StatusPill tone={status.tone} />}
          {aside}
        </div>
      )}
    </header>
  );
}
