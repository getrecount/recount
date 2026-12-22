import { afterEach, describe, expect, it, vi } from 'vitest';

import {
  datesBetween,
  describePeriod,
  formatDateSpan,
  formatDay,
  isPlainDate,
  isTraceRange,
  parsePeriodSearch,
  periodCovers,
  periodDates,
  rangeCovering,
  todayIn
} from './traceRange';

describe('isTraceRange', () => {
  it('accepts only the offered ranges', () => {
    expect([7, 14, 30].every(isTraceRange)).toBe(true);
    expect([0, 9, '7', undefined].some(isTraceRange)).toBe(false);
  });
});

describe('datesBetween', () => {
  it('lists every date inclusive of both ends, across a month boundary', () => {
    expect(datesBetween('2026-09-29', '2026-10-02')).toEqual([
      '2026-09-29',
      '2026-09-30',
      '2026-10-01',
      '2026-10-02'
    ]);
  });

  it('is empty when the range is backwards', () => {
    expect(datesBetween('2026-10-02', '2026-09-29')).toEqual([]);
  });
});

describe('rangeCovering', () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it('picks the shortest range that reaches back to the date', () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-09-25T12:00:00.000Z'));

    expect(rangeCovering('2026-09-24T12:00:00.000Z', 'UTC')).toBe(7);
    expect(rangeCovering('2026-09-15T12:00:00.000Z', 'UTC')).toBe(14);
    expect(rangeCovering('2026-09-01T12:00:00.000Z', 'UTC')).toBe(30);
  });

  it('falls back to the longest range for anything older', () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-09-25T12:00:00.000Z'));

    expect(rangeCovering('2026-01-01T00:00:00.000Z', 'UTC')).toBe(30);
  });

  it("counts calendar days in the project's timezone, not hours", () => {
    vi.useFakeTimers();
    // 01:00 Thu 25 Sep in Sydney.
    vi.setSystemTime(new Date('2026-09-24T15:00:00.000Z'));

    // 18 Sep in Sydney: 6.5 days ago, but the 8th day back.
    expect(rangeCovering('2026-09-18T03:00:00.000Z', 'Australia/Sydney')).toBe(
      14
    );
    // 19 Sep in Sydney: the 7th day back, so within a week.
    expect(rangeCovering('2026-09-18T15:00:00.000Z', 'Australia/Sydney')).toBe(
      7
    );
  });
});

describe('todayIn', () => {
  test("is the date in the project's timezone, not UTC's", () => {
    const lateUtc = new Date('2026-10-10T20:00:00.000Z');
    expect(todayIn('Australia/Sydney', lateUtc)).toBe('2026-10-11');
    expect(todayIn('UTC', lateUtc)).toBe('2026-10-10');
  });
});

describe('parsePeriodSearch', () => {
  it('takes picked days over a range', () => {
    expect(
      parsePeriodSearch({ range: 14, from: '2026-09-01', to: '2026-09-15' })
    ).toEqual({ range: undefined, from: '2026-09-01', to: '2026-09-15' });
  });

  it('takes an offered range, as a URL or storage has it', () => {
    expect(parsePeriodSearch({ range: '30' })).toEqual({
      range: 30,
      from: undefined,
      to: undefined
    });
  });

  it('drops days that are backwards, unreal, half-given or over a year', () => {
    for (const search of [
      { from: '2026-09-15', to: '2026-09-01' },
      { from: '2026-02-30', to: '2026-03-02' },
      { from: '2026-09-01' },
      { from: '2025-01-01', to: '2026-01-02' },
      { from: 20260901, to: 20260915 }
    ]) {
      expect(parsePeriodSearch({ ...search, range: 7 })).toEqual({
        range: 7,
        from: undefined,
        to: undefined
      });
    }
  });

  it('allows a whole leap year', () => {
    expect(
      parsePeriodSearch({ from: '2028-01-01', to: '2028-12-31' }).from
    ).toBe('2028-01-01');
  });

  it('always has all three keys', () => {
    expect(Object.keys(parsePeriodSearch({})).sort()).toEqual([
      'from',
      'range',
      'to'
    ]);
  });
});

describe('isPlainDate', () => {
  it('takes only real yyyy-MM-dd dates', () => {
    expect(isPlainDate('2028-02-29')).toBe(true);
    expect(isPlainDate('2026-02-29')).toBe(false);
    expect(isPlainDate('2026-9-01')).toBe(false);
    expect(isPlainDate('2026-09-01T00:00:00Z')).toBe(false);
  });
});

describe('periodDates', () => {
  it('ends a range today', () => {
    expect(periodDates({ days: 7 }, '2026-10-03')).toEqual({
      from: '2026-09-27',
      to: '2026-10-03'
    });
  });

  it('keeps picked days, but none after today', () => {
    expect(
      periodDates({ from: '2026-09-01', to: '2026-09-10' }, '2026-10-03')
    ).toEqual({ from: '2026-09-01', to: '2026-09-10' });
    expect(
      periodDates({ from: '2026-10-01', to: '2026-10-09' }, '2026-10-03')
    ).toEqual({ from: '2026-10-01', to: '2026-10-03' });
    expect(
      periodDates({ from: '2026-10-05', to: '2026-10-09' }, '2026-10-03')
    ).toEqual({ from: '2026-10-03', to: '2026-10-03' });
  });
});

describe('formatDateSpan', () => {
  const today = '2026-10-03';
  it('says only as much as it needs', () => {
    expect(formatDateSpan('2026-09-03', '2026-09-03', today)).toBe('3 Sep');
    expect(formatDateSpan('2026-09-03', '2026-09-18', today)).toBe('3–18 Sep');
    expect(formatDateSpan('2026-08-28', '2026-09-03', today)).toBe(
      '28 Aug – 3 Sep'
    );
  });

  it("gives the year when it isn't this one", () => {
    expect(formatDateSpan('2025-09-03', '2025-09-18', today)).toBe(
      '3–18 Sep 2025'
    );
    expect(formatDateSpan('2025-12-28', '2026-01-03', today)).toBe(
      '28 Dec 2025 – 3 Jan 2026'
    );
  });
});

describe('formatDay', () => {
  it("gives the year only when it isn't this one", () => {
    expect(formatDay('2026-11-26', '2026-12-01')).toBe('Thu 26 Nov');
    expect(formatDay('2025-12-04', '2026-12-01')).toBe('Thu 4 Dec 2025');
  });

  it('leaves out the weekday when asked, as a chart axis does', () => {
    const short = { weekday: false };
    expect(formatDay('2026-11-26', '2026-12-01', short)).toBe('26 Nov');
    expect(formatDay('2025-12-04', '2026-12-01', short)).toBe('4 Dec 2025');
  });
});

describe('describePeriod', () => {
  const today = '2026-10-03';
  it('reads as part of a sentence', () => {
    expect(describePeriod({ days: 14 }, today)).toBe('in the last 14 days');
    expect(
      describePeriod({ from: '2026-09-03', to: '2026-09-18' }, today)
    ).toBe('between 3 and 18 Sep');
    expect(
      describePeriod({ from: '2026-09-03', to: '2026-09-03' }, today)
    ).toBe('on 3 Sep');
  });
});

describe('periodCovers', () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it("counts a run's day in the project's timezone", () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2026-09-25T12:00:00.000Z'));
    const picked = { from: '2026-09-10', to: '2026-09-18' };

    // 18 Sep, 23:00 in UTC - but already the 19th in Sydney.
    const run = '2026-09-18T23:00:00.000Z';
    expect(periodCovers(picked, run, 'UTC')).toBe(true);
    expect(periodCovers(picked, run, 'Australia/Sydney')).toBe(false);
  });
});
