import { useEffect, useId, useMemo, useRef, useState } from 'react';
import { ChevronLeft, ChevronRight } from 'lucide-react';
import {
  addDays,
  addMonths,
  eachDayOfInterval,
  endOfMonth,
  endOfWeek,
  format,
  parseISO,
  startOfMonth,
  startOfWeek
} from 'date-fns';

const WEEK = { weekStartsOn: 1 } as const;
const iso = (d: Date) => format(d, 'yyyy-MM-dd');
const monthOf = (date: string) => startOfMonth(parseISO(date));

// Two clicks pick the ends, in either order. Dates are yyyy-MM-dd in the
// caller's timezone.
export default function DateRangeCalendar({
  from,
  to,
  earliest,
  today,
  onSelect
}: {
  from?: string;
  to?: string;
  earliest: string;
  today: string;
  onSelect: (from: string, to: string) => void;
}) {
  const titleId = useId();
  const gridRef = useRef<HTMLDivElement>(null);
  // The roving tab stop. Clamped, so an old link's dates still open on a
  // pickable month.
  const [focused, setFocused] = useState(() => clamp(to ?? today));
  const [month, setMonth] = useState(() => monthOf(focused));
  const [anchor, setAnchor] = useState<string | null>(null);
  const [hovered, setHovered] = useState<string | null>(null);

  useEffect(() => {
    gridRef.current
      ?.querySelector<HTMLButtonElement>('button[tabindex="0"]')
      ?.focus();
  }, []);

  function clamp(date: string) {
    return date < earliest ? earliest : date > today ? today : date;
  }

  const weeks = useMemo(() => {
    const days = eachDayOfInterval({
      start: startOfWeek(month, WEEK),
      end: endOfWeek(endOfMonth(month), WEEK)
    });
    const rows: Date[][] = [];
    for (let i = 0; i < days.length; i += 7) {
      rows.push(days.slice(i, i + 7));
    }
    return rows;
  }, [month]);

  const [start, end] = anchor
    ? [anchor, hovered ?? anchor].sort()
    : [from ?? null, to ?? null];

  const canGoBack = month > monthOf(earliest);
  const canGoForward = month < monthOf(today);

  function pick(date: string) {
    if (!anchor) {
      setAnchor(date);
      return;
    }
    const [a, b] = [anchor, date].sort();
    setAnchor(null);
    setHovered(null);
    onSelect(a, b);
  }

  function focusDay(date: string) {
    const next = clamp(date);
    setFocused(next);
    if (anchor) {
      setHovered(next);
    }
    setMonth(monthOf(next));
    requestAnimationFrame(() =>
      gridRef.current
        ?.querySelector<HTMLButtonElement>(`[data-date="${next}"]`)
        ?.focus()
    );
  }

  function onKeyDown(e: React.KeyboardEvent, date: string) {
    const day = parseISO(date);
    const moves: Record<string, () => Date> = {
      ArrowLeft: () => addDays(day, -1),
      ArrowRight: () => addDays(day, 1),
      ArrowUp: () => addDays(day, -7),
      ArrowDown: () => addDays(day, 7),
      PageUp: () => addMonths(day, -1),
      PageDown: () => addMonths(day, 1),
      Home: () => startOfWeek(day, WEEK),
      End: () => endOfWeek(day, WEEK)
    };
    const move = moves[e.key];
    if (move) {
      e.preventDefault();
      focusDay(iso(move()));
    }
  }

  function turn(by: number) {
    const next = addMonths(month, by);
    setMonth(next);
    setFocused(clamp(iso(by < 0 ? endOfMonth(next) : next)));
  }

  const navButton =
    'flex size-7 items-center justify-center rounded-control text-text-secondary transition-colors hover:bg-text-primary/[0.06] hover:text-text-primary disabled:pointer-events-none disabled:opacity-30';

  return (
    <div className="w-[17.5rem] p-3">
      <div className="mb-2 flex items-center justify-between">
        <button
          type="button"
          className={navButton}
          onClick={() => turn(-1)}
          disabled={!canGoBack}
          aria-label="Previous month"
        >
          <ChevronLeft size={16} />
        </button>
        <p
          id={titleId}
          aria-live="polite"
          className="text-sm font-semibold text-text-primary"
        >
          {format(month, 'MMMM yyyy')}
        </p>
        <button
          type="button"
          className={navButton}
          onClick={() => turn(1)}
          disabled={!canGoForward}
          aria-label="Next month"
        >
          <ChevronRight size={16} />
        </button>
      </div>

      <div
        ref={gridRef}
        role="grid"
        aria-labelledby={titleId}
        onMouseLeave={() => setHovered(null)}
      >
        <div role="row" className="grid grid-cols-7">
          {weeks[0].map((d) => (
            <span
              key={d.getDay()}
              role="columnheader"
              aria-label={format(d, 'EEEE')}
              className="pb-1 text-center text-[11px] font-medium text-text-muted"
            >
              {format(d, 'EEEEEE')}
            </span>
          ))}
        </div>
        {weeks.map((week) => (
          <div key={iso(week[0])} role="row" className="grid grid-cols-7">
            {week.map((d) => {
              const date = iso(d);
              if (d.getMonth() !== month.getMonth()) {
                return <span key={date} role="gridcell" />;
              }
              const disabled = date < earliest || date > today;
              const inSpan = !!start && !!end && date >= start && date <= end;
              const isEnd = date === start || date === end;
              const band =
                !inSpan || start === end
                  ? ''
                  : date === start
                    ? 'bg-linear-to-r from-transparent from-50% to-accent/15 to-50%'
                    : date === end
                      ? 'bg-linear-to-l from-transparent from-50% to-accent/15 to-50%'
                      : 'bg-accent/15';
              return (
                <div
                  key={date}
                  role="gridcell"
                  aria-selected={inSpan}
                  className={`py-0.5 ${band}`}
                >
                  <button
                    type="button"
                    data-date={date}
                    tabIndex={date === focused ? 0 : -1}
                    disabled={disabled}
                    aria-label={format(d, 'EEEE d MMMM yyyy')}
                    aria-current={date === today ? 'date' : undefined}
                    onClick={() => pick(date)}
                    onMouseEnter={() => anchor && setHovered(date)}
                    onFocus={() => {
                      setFocused(date);
                      if (anchor) {
                        setHovered(date);
                      }
                    }}
                    onKeyDown={(e) => onKeyDown(e, date)}
                    className={`mx-auto flex size-8 items-center justify-center rounded-control text-[13px] tabular-nums transition-colors focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-accent disabled:cursor-not-allowed disabled:text-text-muted/40 ${
                      isEnd
                        ? 'bg-accent font-semibold text-accent-contrast'
                        : `text-text-primary enabled:hover:bg-text-primary/[0.07] ${date === today ? 'font-semibold underline decoration-2 underline-offset-4' : ''}`
                    }`}
                  >
                    {format(d, 'd')}
                  </button>
                </div>
              );
            })}
          </div>
        ))}
      </div>

      <p
        className="mt-2 text-center text-xs text-text-muted"
        aria-live="polite"
      >
        {anchor ? 'Now pick the last day' : 'Pick the first day'}
      </p>
    </div>
  );
}
