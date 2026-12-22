import { format, parseISO } from 'date-fns';

import {
  dayLabelEvery,
  describeDay,
  type DayCount
} from '@/utils/portalStatus';

// One bar per day, sized against the busiest and split by outcome. `today` is
// in the project's timezone. Compact is unlabelled, for a service's tile.
export default function DailyStrip({
  days,
  today,
  compact = false
}: {
  days: DayCount[];
  today: string;
  compact?: boolean;
}) {
  const max = Math.max(1, ...days.map((d) => d.total));
  const weekly = days.length <= 7;
  const labelEvery = weekly ? 1 : Math.max(7, dayLabelEvery(days.length));
  const dense = days.length > 92;
  const gap = dense
    ? 'gap-0'
    : days.length > 31
      ? 'gap-px'
      : compact
        ? 'gap-[3px]'
        : 'gap-1 sm:gap-1.5';
  const pct = (n: number) => `${(n / max) * 100}%`;

  return (
    <ol
      aria-label="Runs per day"
      className={`grid items-end ${gap}`}
      style={{
        gridTemplateColumns: `repeat(${days.length}, minmax(0, 1fr))`
      }}
    >
      {days.map((day, i) => {
        const isToday = day.date === today;
        const last = i === days.length - 1;
        const labelled = (days.length - 1 - i) % labelEvery === 0;
        const label = isToday
          ? 'Today'
          : format(parseISO(day.date), weekly ? 'EEE' : 'd MMM');
        const description = describeDay(day, today);
        return (
          <li
            key={day.date}
            title={description}
            className="flex min-w-0 flex-col gap-2"
          >
            <span className="sr-only">{description}</span>
            <div
              aria-hidden
              className={`flex flex-col-reverse overflow-hidden bg-text-primary/[0.045] ${compact ? 'h-10' : 'h-16'} ${dense ? '' : days.length > 31 || compact ? 'rounded-[2px]' : 'rounded-control'}`}
            >
              <span
                className="bg-accent transition-[height] duration-300"
                style={{ height: pct(day.ok) }}
              />
              <span
                className="bg-warning transition-[height] duration-300"
                style={{ height: pct(day.warnCount) }}
              />
              <span
                className="bg-danger transition-[height] duration-300"
                style={{ height: pct(day.errorCount) }}
              />
            </div>
            {compact ? null : weekly ? (
              <div
                aria-hidden
                className={`flex justify-between gap-1 text-xs ${isToday ? 'text-text-primary' : 'text-text-muted'}`}
              >
                <span className="truncate">{label}</span>
                {day.total > 0 && (
                  <span className="font-semibold text-text-secondary">
                    {day.total.toLocaleString()}
                  </span>
                )}
              </div>
            ) : (
              // Overflows leftwards over unlabelled days. Always a line high, so
              // every bar ends at the same height.
              <div
                aria-hidden
                className={`flex h-4 text-xs leading-4 whitespace-nowrap ${last ? 'justify-end' : ''} ${isToday ? 'text-text-primary' : 'text-text-muted'}`}
              >
                {labelled && label}
              </div>
            )}
          </li>
        );
      })}
    </ol>
  );
}
