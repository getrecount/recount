import { useEffect, useState } from 'react';
import { format, parseISO } from 'date-fns';

import { Tooltip } from '@/components/Tooltip';
import { formatRelativeTime } from '@/utils/format';
import type { ProjectActivity } from '@/types/project';

const ACTIVE_MS = 15 * 60 * 1000;

const PLACEHOLDER_DAYS = 30;

// Relative to the project's busiest day. Starts at 40%: any fainter and a quiet
// day looks empty in light mode.
const LEVEL_CLASSES = [
  'bg-bg-overlay',
  'bg-accent/40',
  'bg-accent/60',
  'bg-accent/80',
  'bg-accent'
];

function level(count: number, max: number): number {
  if (count === 0 || max === 0) {
    return 0;
  }
  return Math.min(4, Math.ceil((count / max) * 4));
}

function pluralTraces(n: number): string {
  return `${n.toLocaleString()} ${n === 1 ? 'trace' : 'traces'}`;
}

export function LastTrace({ lastTraceAt }: { lastTraceAt: string | null }) {
  // Ticks on its own: an unchanged refetch doesn't re-render, freezing the
  // relative time.
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    const id = setInterval(() => setNow(Date.now()), 30_000);
    return () => clearInterval(id);
  }, []);

  if (!lastTraceAt) {
    return <span>No traces yet</span>;
  }
  const active = now - new Date(lastTraceAt).getTime() < ACTIVE_MS;
  return (
    <span className="flex items-center gap-1.5">
      <span className="relative flex size-2">
        {active && (
          <span className="absolute inline-flex size-full animate-ping rounded-full motion-reduce:animate-none bg-success opacity-60" />
        )}
        <span
          className={`relative inline-flex size-2 rounded-full ${active ? 'bg-success' : 'bg-border-strong'}`}
        />
      </span>
      {active ? 'Active · ' : 'Last trace '}
      {formatRelativeTime(lastTraceAt)}
    </span>
  );
}

// Placeholder bars while activity is undefined.
export function ActivityBars({
  activity
}: {
  activity: ProjectActivity | undefined;
}) {
  if (!activity) {
    return (
      <div className="flex h-5 w-40 gap-0.5">
        {Array.from({ length: PLACEHOLDER_DAYS }, (_, i) => (
          <div
            key={i}
            className="min-w-0 flex-1 animate-pulse rounded-[2px] bg-bg-overlay"
          />
        ))}
      </div>
    );
  }

  const max = Math.max(0, ...activity.days.map((d) => d.count));
  const total = activity.days.reduce((sum, d) => sum + d.count, 0);

  return (
    <div className="flex items-center gap-3">
      <div
        role="img"
        aria-label={`${pluralTraces(total)} in the last ${activity.days.length} days`}
        className="flex h-5 w-40 shrink-0 gap-0.5"
      >
        {activity.days.map((d) => (
          <Tooltip
            key={d.date}
            side="top"
            label={`${format(parseISO(d.date), 'EEE d MMM')} · ${pluralTraces(d.count)}`}
            className="min-w-0 flex-1"
          >
            <div
              className={`h-5 rounded-[2px] ${LEVEL_CLASSES[level(d.count, max)]}`}
            />
          </Tooltip>
        ))}
      </div>
      <span
        aria-hidden
        className="font-mono text-xs tabular-nums text-text-secondary"
      >
        {total.toLocaleString()}
      </span>
    </div>
  );
}
