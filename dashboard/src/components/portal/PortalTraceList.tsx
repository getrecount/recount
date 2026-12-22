import { formatDistanceToNowStrict } from 'date-fns';
import { ChevronRight } from 'lucide-react';

import { portalPanelClass } from '@/components/portal/panel';
import { formatDuration } from '@/utils/format';
import { plural, trendLabel } from '@/utils/portalStatus';
import type { TraceGroup } from '@/types/traceGroup';

const grid =
  'grid grid-cols-[minmax(0,1fr)_auto] gap-x-5 gap-y-2 md:grid-cols-[minmax(0,1fr)_9.5rem_9rem_10.5rem_7rem_1rem]';

// Blank with neither, as a column of zeros tells a client nothing.
function issuesLabel(g: TraceGroup): string {
  const parts: string[] = [];
  if (g.errorCount > 0) {
    parts.push(`${g.errorCount.toLocaleString()} failed`);
  }
  if (g.warnCount > 0) {
    parts.push(plural(g.warnCount, 'warning'));
  }
  return parts.join(', ');
}

// Issues are uncoloured: most are long past, and current ones are called out
// above the list (TraceGroupNotices).
export default function PortalTraceList({
  groups,
  dayCount,
  onOpen
}: {
  groups: TraceGroup[];
  // Each trend compares against the same number of days before.
  dayCount: number;
  onOpen: (group: TraceGroup) => void;
}) {
  return (
    <div
      className={`${portalPanelClass} mt-4 px-4 sm:px-5 [&_li:last-child]:border-b-0`}
    >
      <div
        aria-hidden
        className={`${grid} hidden border-b border-border pb-2.5 pt-3 text-xs text-text-muted md:grid`}
      >
        <span>Trace</span>
        <span>Runs</span>
        <span>Issues</span>
        <span>Response time</span>
        <span className="text-right">Last run</span>
        <span />
      </div>
      <ul>
        {groups.map((g) => {
          const trend = trendLabel(g.total, g.trend.total, dayCount);
          const issues = issuesLabel(g);
          return (
            <li
              key={`${g.name} ${g.environment ?? ''}`}
              className="border-b border-border"
            >
              <button
                type="button"
                onClick={() => onOpen(g)}
                className={`${grid} -mx-3 w-[calc(100%+1.5rem)] items-center rounded-control px-3 py-3.5 text-left transition-colors hover:bg-text-primary/[0.035] focus-visible:outline-2 focus-visible:outline-accent`}
              >
                <div className="min-w-0">
                  <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1.5">
                    <span className="truncate text-base font-semibold tracking-[-0.01em] text-text-primary">
                      {g.name}
                    </span>
                    {g.environment && (
                      <span className="text-[13px] text-text-muted">
                        {g.environment}
                      </span>
                    )}
                  </div>
                  {issues && (
                    <p className="mt-1 text-[13px] text-text-secondary md:hidden">
                      {issues}
                    </p>
                  )}
                </div>

                <div className="text-right md:text-left">
                  <div className="text-[15px] font-semibold text-text-primary">
                    {plural(g.total, 'run')}
                  </div>
                  {trend && (
                    <div
                      className={`mt-0.5 text-xs font-medium ${g.total > g.trend.total ? 'text-success' : 'text-text-muted'}`}
                    >
                      {trend}
                    </div>
                  )}
                </div>

                <div className="hidden text-[13px] text-text-secondary md:block">
                  {issues}
                </div>

                <dl className="hidden grid-cols-[auto_auto] justify-start gap-x-2.5 gap-y-0.5 text-[13px] md:grid">
                  <dt className="text-text-muted">Typical</dt>
                  <dd className="font-medium text-text-primary">
                    {formatDuration(g.p50DurationMs)}
                  </dd>
                  <dt className="text-text-muted">Slowest 5%</dt>
                  <dd className="font-medium text-text-primary">
                    {formatDuration(g.p95DurationMs)}
                  </dd>
                </dl>

                <div className="col-span-2 text-[13px] text-text-secondary md:col-span-1 md:text-right">
                  <span className="md:hidden">Last ran </span>
                  {formatDistanceToNowStrict(new Date(g.lastSeen), {
                    addSuffix: true
                  })}
                </div>

                <ChevronRight
                  aria-hidden
                  size={16}
                  className="hidden text-text-muted md:block"
                />
              </button>
            </li>
          );
        })}
      </ul>
    </div>
  );
}
