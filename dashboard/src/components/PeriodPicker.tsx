import { useRef } from 'react';
import { CalendarDays } from 'lucide-react';

import DateRangeCalendar from './DateRangeCalendar';
import { usePageChrome } from './PageHeader';
import Popover from './Popover';
import SegmentedControl, { segmentClassName } from './SegmentedControl';
import {
  earliestPickable,
  formatDateSpan,
  rangeSegments,
  type TracePeriod,
  type TraceRangeDays
} from '@/utils/traceRange';

// `today` is in the project's timezone, and is the last day that can be picked.
export default function PeriodPicker({
  value,
  onChange,
  today
}: {
  value: TracePeriod;
  onChange: (period: TracePeriod) => void;
  today: string;
}) {
  const portal = usePageChrome() === 'portal';
  const triggerRef = useRef<HTMLButtonElement>(null);
  const [preset, custom] =
    'days' in value ? [value.days, null] : [undefined, value];
  const span = custom && formatDateSpan(custom.from, custom.to, today);

  return (
    <SegmentedControl<TraceRangeDays | undefined>
      label="Period"
      segments={rangeSegments}
      value={preset}
      onChange={(days) => days && onChange({ days })}
    >
      {/* Flex, so the icon-only button matches the segments' height. */}
      <Popover
        className="flex"
        align="right"
        width="w-auto"
        trigger={({ open, toggle }) => (
          <button
            ref={triggerRef}
            type="button"
            onClick={toggle}
            aria-haspopup="dialog"
            aria-expanded={open}
            aria-pressed={!!custom}
            aria-label={
              span ? `Dates: ${span}. Choose other dates` : 'Choose dates'
            }
            title={span ? undefined : 'Choose dates'}
            className={`flex items-center gap-1.5 ${segmentClassName(portal, !!custom, span ? 'px-3' : 'px-2')}`}
          >
            <CalendarDays size={14} aria-hidden className="shrink-0" />
            {span && <span className="whitespace-nowrap">{span}</span>}
          </button>
        )}
      >
        {(close) => (
          // On Escape, return focus to the button before the calendar unmounts.
          <div
            role="dialog"
            aria-label="Choose dates"
            onKeyDown={(e) => {
              if (e.key === 'Escape') {
                triggerRef.current?.focus();
              }
            }}
          >
            <DateRangeCalendar
              from={custom?.from}
              to={custom?.to}
              earliest={earliestPickable(today)}
              today={today}
              onSelect={(from, to) => {
                onChange({ from, to });
                close();
                triggerRef.current?.focus();
              }}
            />
          </div>
        )}
      </Popover>
    </SegmentedControl>
  );
}
