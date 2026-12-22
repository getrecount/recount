import { describe, expect, test } from 'vitest';

import type { TraceGroup } from '@/types/traceGroup';
import {
  dayLabelEvery,
  describeDay,
  describeDays,
  describeTraces,
  percentThrough,
  fillDays,
  trendLabel
} from './portalStatus';

const TODAY = '2026-10-11';
const week = { days: 7 } as const;

function group(overrides: Partial<TraceGroup>): TraceGroup {
  return {
    name: 'Bill comparison',
    environment: 'Pre-production',
    topReason: null,
    p50DurationMs: 236,
    p95DurationMs: 1220,
    lastSeen: '2026-10-09T03:00:00.000Z',
    lastStatus: 'ok',
    total: 0,
    errorCount: 0,
    warnCount: 0,
    trend: { total: 0, errorCount: 0, warnCount: 0 },
    ...overrides
  };
}

describe('describeTraces', () => {
  test('says how many ran and that none failed', () => {
    const status = describeTraces(
      [group({ total: 18 }), group({ name: 'Postcode comparison', total: 2 })],
      { days: 7 },
      TODAY
    );
    expect(status).toEqual({
      lead: '20 runs in the last 7 days.',
      follow: 'None failed.',
      detail: 'Bill comparison ran most often, with 18 runs.',
      tone: 'ok'
    });
  });

  test("leads with a trace that's failing now", () => {
    const status = describeTraces(
      [
        group({ total: 18, errorCount: 3, lastStatus: 'error' }),
        group({ name: 'Postcode comparison', total: 2, warnCount: 1 })
      ],
      { days: 7 },
      TODAY
    );
    expect(status).toEqual({
      lead: '20 runs in the last 7 days.',
      follow: 'Bill comparison is failing.',
      detail: null,
      tone: 'error'
    });
  });

  test('counts the traces failing now when there are several', () => {
    const status = describeTraces(
      [
        group({ total: 5, errorCount: 3, lastStatus: 'error' }),
        group({ name: 'Postcode comparison', total: 2, lastStatus: 'error' })
      ],
      { days: 14 },
      TODAY
    );
    expect(status.follow).toBe('2 traces are failing.');
  });

  test('mentions warnings on a latest run when nothing is failing', () => {
    const status = describeTraces(
      [group({ total: 4, warnCount: 1, lastStatus: 'warn' })],
      { days: 30 },
      TODAY
    );
    expect(status.lead).toBe('4 runs in the last 30 days.');
    expect(status.follow).toBe("Bill comparison's latest run had warnings.");
    expect(status.tone).toBe('warn');
  });

  test('keeps calm about issues that have since cleared', () => {
    const status = describeTraces(
      [group({ total: 18, errorCount: 2, warnCount: 1 })],
      { days: 7 },
      TODAY
    );
    expect(status).toEqual({
      lead: '18 runs in the last 7 days.',
      follow: 'None failing now.',
      detail: '3 earlier runs had issues.',
      tone: 'ok'
    });
  });

  test('is idle with nothing run', () => {
    expect(describeTraces([], week, TODAY).tone).toBe('idle');
    expect(describeTraces([], week, TODAY).lead).toBe(
      'No runs in the last 7 days.'
    );
  });

  test('uses the singular for one run', () => {
    expect(describeTraces([group({ total: 1 })], week, TODAY).lead).toBe(
      '1 run in the last 7 days.'
    );
  });
});

describe('fillDays', () => {
  test('gives every day in the range a count, quiet ones zero', () => {
    const days = fillDays(
      [
        {
          date: '2026-10-06',
          total: 8,
          errorCount: 1,
          warnCount: 2,
          totalSpans: 40
        }
      ],
      '2026-10-05',
      '2026-10-07'
    );
    expect(days).toEqual([
      { date: '2026-10-05', total: 0, ok: 0, errorCount: 0, warnCount: 0 },
      { date: '2026-10-06', total: 8, ok: 5, errorCount: 1, warnCount: 2 },
      { date: '2026-10-07', total: 0, ok: 0, errorCount: 0, warnCount: 0 }
    ]);
  });
});

describe('describeDays', () => {
  test('names the busiest day and how many days had runs', () => {
    const days = fillDays(
      [
        {
          date: '2026-10-05',
          total: 2,
          errorCount: 0,
          warnCount: 0,
          totalSpans: 0
        },
        {
          date: '2026-10-06',
          total: 8,
          errorCount: 0,
          warnCount: 0,
          totalSpans: 0
        }
      ],
      '2026-10-05',
      '2026-10-11'
    );
    expect(describeDays(days, week, TODAY)).toEqual({
      lead: 'Busiest on Tue 6 Oct, with 8 runs.',
      follow: null,
      detail: 'Runs on 2 of the last 7 days. No failures or warnings.',
      tone: 'ok'
    });
  });

  test('counts failures and warnings together', () => {
    const days = fillDays(
      [
        {
          date: '2026-10-05',
          total: 5,
          errorCount: 2,
          warnCount: 1,
          totalSpans: 0
        }
      ],
      '2026-10-05',
      '2026-10-05'
    );
    const status = describeDays(
      days,
      { from: '2026-10-05', to: '2026-10-05' },
      TODAY
    );
    expect(status.detail).toBe('2 runs failed and 1 had warnings.');
    expect(status.tone).toBe('error');
  });
});

describe('describing picked days', () => {
  const days = fillDays(
    [
      {
        date: '2026-10-06',
        total: 8,
        errorCount: 1,
        warnCount: 0,
        totalSpans: 0
      }
    ],
    '2026-10-01',
    '2026-10-16'
  );
  const picked = { from: '2026-10-01', to: '2026-10-16' };

  test('names the days rather than counting back from today', () => {
    expect(describeDays(days, picked, TODAY).detail).toBe(
      'Runs on 1 of 16 days. 1 run failed.'
    );
    expect(describeTraces([], picked, TODAY).lead).toBe(
      'No runs between 1 and 16 Oct.'
    );
    expect(
      describeTraces(
        [group({ total: 1 })],
        { from: '2026-10-03', to: '2026-10-03' },
        TODAY
      ).lead
    ).toBe('1 run on 3 Oct.');
  });

  test("gives the busiest day's year, and each bar's, when it isn't this one", () => {
    const lastYear = fillDays(
      [
        {
          date: '2025-12-04',
          total: 81,
          errorCount: 0,
          warnCount: 0,
          totalSpans: 0
        }
      ],
      '2025-12-01',
      '2025-12-20'
    );
    expect(
      describeDays(lastYear, { from: '2025-12-01', to: '2025-12-20' }, TODAY)
        .lead
    ).toBe('Busiest on Thu 4 Dec 2025, with 81 runs.');
    expect(describeDay(lastYear[3], TODAY)).toBe('Thu 4 Dec 2025: 81 runs');
    // This year's go without.
    expect(describeDay(days[5], TODAY)).toBe('Tue 6 Oct: 8 runs, 1 failed');
  });

  test("gives the year when it isn't this one", () => {
    expect(
      describeDays([], { from: '2025-12-20', to: '2026-01-04' }, TODAY).lead
    ).toBe('No runs between 20 Dec 2025 and 4 Jan 2026.');
  });
});

describe('dayLabelEvery', () => {
  test('dates fewer of the days as there are more of them', () => {
    expect([7, 14, 30].map(dayLabelEvery)).toEqual([1, 2, 5]);
    // Past a month, whole weeks, with no more than eight or so dates.
    expect(dayLabelEvery(90)).toBe(14);
    expect(Math.ceil(366 / dayLabelEvery(366))).toBeLessThanOrEqual(8);
  });
});

describe('trendLabel', () => {
  test('compares with the previous period', () => {
    expect(trendLabel(18, 1, 7)).toBe('+17 on previous 7d');
    expect(trendLabel(2, 5, 14)).toBe('−3 on previous 14d');
    expect(trendLabel(3, 3, 7)).toBe('Same as previous 7d');
  });

  test('calls a workflow with no previous runs new', () => {
    expect(trendLabel(2, 0, 7)).toBe('New this period');
    expect(trendLabel(0, 0, 7)).toBe('');
  });
});

describe('percentThrough', () => {
  test('rounds down, so any failure keeps it under 100%', () => {
    expect(percentThrough(10_000, 1)).toBe('99.9%');
    expect(percentThrough(3, 1)).toBe('66.6%');
    expect(percentThrough(4, 0)).toBe('100%');
  });

  test('is a dash with no runs', () => {
    expect(percentThrough(0, 0)).toBe('–');
  });
});
