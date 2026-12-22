import { ChevronRight } from 'lucide-react';

import type { TraceGroup } from '@/types/traceGroup';

// The rest are counted, so a bad day doesn't push the list off screen.
const MAX_SHOWN = 3;

// Groups whose latest run had an issue, failing first. Only the latest run
// counts, so cleared issues don't show as current.
export default function TraceGroupNotices({
  groups,
  onOpen
}: {
  groups: TraceGroup[];
  onOpen: (group: TraceGroup) => void;
}) {
  const current = [
    ...groups.filter((g) => g.lastStatus === 'error'),
    ...groups.filter((g) => g.lastStatus === 'warn')
  ];
  if (current.length === 0) {
    return null;
  }
  const more = current.length - MAX_SHOWN;
  return (
    <div className="flex flex-col gap-2">
      {current.slice(0, MAX_SHOWN).map((g) => {
        const failing = g.lastStatus === 'error';
        return (
          <button
            key={`${g.name} ${g.environment ?? ''}`}
            type="button"
            onClick={() => onOpen(g)}
            className={`flex w-full items-center gap-3 rounded-surface px-4 py-2.5 text-left text-[13px] transition-colors focus-visible:outline-2 focus-visible:outline-accent ${failing ? 'bg-danger/[0.07] hover:bg-danger/[0.11]' : 'bg-warning/[0.08] hover:bg-warning/[0.12]'}`}
          >
            <span className="min-w-0 flex-1 truncate">
              <span className="font-medium text-text-primary">{g.name}</span>
              {g.environment && (
                <span className="text-text-muted"> · {g.environment}</span>
              )}{' '}
              <span
                className={`font-medium ${failing ? 'text-danger' : 'text-warning'}`}
              >
                {failing
                  ? 'Its latest run failed.'
                  : 'Its latest run had warnings.'}
              </span>
            </span>
            <span className="flex shrink-0 items-center gap-0.5 text-text-secondary">
              View runs
              <ChevronRight aria-hidden size={14} />
            </span>
          </button>
        );
      })}
      {more > 0 && (
        <p className="px-1 text-[13px] text-text-muted">
          {more === 1
            ? '1 more trace had an issue on its latest run.'
            : `${more} more traces had an issue on their latest run.`}
        </p>
      )}
    </div>
  );
}
