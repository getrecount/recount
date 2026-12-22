// Periods are inclusive ranges of local dates ('YYYY-MM-DD'), the keys the
// rollups use, so no timezone arithmetic is needed here.

import type { Period } from './definition';

export type DateRange = { start: string; end: string };

export type ResolvedPeriod = {
  current: DateRange;
  previous: DateRange;
};

const MONTHS = [
  'January',
  'February',
  'March',
  'April',
  'May',
  'June',
  'July',
  'August',
  'September',
  'October',
  'November',
  'December'
];

// UTC midnights, so adding days never meets a DST jump.
function toDate(date: string): Date {
  return new Date(`${date}T00:00:00Z`);
}

function toKey(date: Date): string {
  return date.toISOString().slice(0, 10);
}

export function addDays(date: string, days: number): string {
  const d = toDate(date);
  d.setUTCDate(d.getUTCDate() + days);
  return toKey(d);
}

// b - a, in days.
function daysBetween(a: string, b: string): number {
  return Math.round((toDate(b).getTime() - toDate(a).getTime()) / 86_400_000);
}

export function eachDay(range: DateRange): string[] {
  const days: string[] = [];
  for (let d = range.start; d <= range.end; d = addDays(d, 1)) {
    days.push(d);
  }
  return days;
}

// Weeks start on Monday.
export function weekStart(date: string): string {
  const day = toDate(date).getUTCDay(); // 0 = Sunday
  return addDays(date, -((day + 6) % 7));
}

export function monthStart(date: string): string {
  return `${date.slice(0, 7)}-01`;
}

export function monthEnd(date: string): string {
  const d = toDate(monthStart(date));
  d.setUTCMonth(d.getUTCMonth() + 1);
  d.setUTCDate(0);
  return toKey(d);
}

function rangeBefore(range: DateRange): DateRange {
  const length = daysBetween(range.start, range.end) + 1;
  return {
    start: addDays(range.start, -length),
    end: addDays(range.start, -1)
  };
}

export function resolvePeriod(period: Period, today: string): ResolvedPeriod {
  switch (period.kind) {
    case 'previous_week': {
      const thisWeek = weekStart(today);
      const current = {
        start: addDays(thisWeek, -7),
        end: addDays(thisWeek, -1)
      };
      return { current, previous: rangeBefore(current) };
    }
    case 'previous_month': {
      const lastMonthEnd = addDays(monthStart(today), -1);
      const current = { start: monthStart(lastMonthEnd), end: lastMonthEnd };
      // Months differ in length, so step back a whole month, not N days.
      const previousEnd = addDays(current.start, -1);
      return {
        current,
        previous: { start: monthStart(previousEnd), end: previousEnd }
      };
    }
    case 'this_week': {
      // So far, today included, against the same weekdays a week earlier.
      const current = { start: weekStart(today), end: today };
      return {
        current,
        previous: {
          start: addDays(current.start, -7),
          end: addDays(current.end, -7)
        }
      };
    }
    case 'this_month': {
      // Cut short at the previous month's end: 31 October compares with 1-30 September.
      const current = { start: monthStart(today), end: today };
      const start = monthStart(addDays(current.start, -1));
      const sameDay = `${start.slice(0, 8)}${today.slice(8)}`;
      const end = sameDay > monthEnd(start) ? monthEnd(start) : sameDay;
      return { current, previous: { start, end } };
    }
    case 'last_n_days': {
      if (!Number.isInteger(period.days) || period.days < 1) {
        throw new Error(`last_n_days needs a whole number of days >= 1`);
      }
      // Complete days only, ending yesterday.
      const current = {
        start: addDays(today, -period.days),
        end: addDays(today, -1)
      };
      return { current, previous: rangeBefore(current) };
    }
    case 'custom': {
      if (period.start > period.end) {
        throw new Error(`custom period starts after it ends`);
      }
      const current = { start: period.start, end: period.end };
      return { current, previous: rangeBefore(current) };
    }
  }
}

export function runsToToday(period: Period): boolean {
  return period.kind === 'this_week' || period.kind === 'this_month';
}

// `end` itself for periods that run to today, else the day after.
export function todayFor(period: Period, end: string): string {
  return runsToToday(period) ? end : addDays(end, 1);
}

// "March 2026" for a whole month, otherwise "22–28 September 2026",
// "28 February – 6 March 2026" or "28 December 2025 – 3 January 2026".
export function formatRange(range: DateRange): string {
  const [sy, sm, sd] = range.start.split('-').map(Number);
  const [ey, em, ed] = range.end.split('-').map(Number);
  if (
    range.start === monthStart(range.start) &&
    range.end === monthEnd(range.start)
  ) {
    return `${MONTHS[sm - 1]} ${sy}`;
  }
  if (range.start === range.end) {
    return `${sd} ${MONTHS[sm - 1]} ${sy}`;
  }
  if (sy === ey && sm === em) {
    return `${sd}–${ed} ${MONTHS[sm - 1]} ${sy}`;
  }
  if (sy === ey) {
    return `${sd} ${MONTHS[sm - 1]} – ${ed} ${MONTHS[em - 1]} ${sy}`;
  }
  return `${sd} ${MONTHS[sm - 1]} ${sy} – ${ed} ${MONTHS[em - 1]} ${ey}`;
}
