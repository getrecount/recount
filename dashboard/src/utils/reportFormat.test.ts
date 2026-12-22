import { describe, it, expect } from 'vitest';

import {
  describePeriod,
  formatRange,
  fromThresholdInput,
  pendingRefetch,
  reportCode,
  reportRange,
  requesterOf,
  toThresholdInput
} from './reportFormat';

describe('formatRange', () => {
  it('reads like the PDF', () => {
    expect(formatRange({ start: '2026-09-01', end: '2026-09-30' })).toBe(
      'September 2026'
    );
    expect(formatRange({ start: '2026-02-01', end: '2026-02-28' })).toBe(
      'February 2026'
    );
    expect(formatRange({ start: '2026-09-21', end: '2026-09-27' })).toBe(
      '21–27 September 2026'
    );
    expect(formatRange({ start: '2026-09-28', end: '2026-10-04' })).toBe(
      '28 September – 4 October 2026'
    );
    expect(formatRange({ start: '2026-12-28', end: '2027-01-03' })).toBe(
      '28 December 2026 – 3 January 2027'
    );
  });
});

describe('reportRange', () => {
  it("gives the report's local dates back from its instants", () => {
    // September in London (UTC+1).
    expect(
      reportRange({
        periodStart: '2026-08-31T23:00:00.000Z',
        periodEnd: '2026-09-30T23:00:00.000Z',
        timezone: 'Europe/London'
      })
    ).toEqual({ start: '2026-09-01', end: '2026-09-30' });
  });
});

describe('reportCode', () => {
  it('matches the printed format', () => {
    expect(
      reportCode('9d2e6f1a-3b4c-4d5e-8f6a-7b8c9d0e1f2a', '2026-09-01')
    ).toMatch(/^R-2609-[0-9A-HJKMNP-TV-Z]{6}$/);
  });
});

describe('thresholds', () => {
  it('edits rates as percentages and durations as seconds', () => {
    expect(toThresholdInput('error_rate', 0.05)).toBe('5');
    expect(fromThresholdInput('error_rate', '5')).toBeCloseTo(0.05);
    expect(toThresholdInput('p95_duration', 1500)).toBe('1.5');
    expect(fromThresholdInput('p95_duration', '1.5')).toBe(1500);
    expect(fromThresholdInput('count', '100')).toBe(100);
    expect(fromThresholdInput('count', '')).toBeUndefined();
    expect(fromThresholdInput('count', 'abc')).toBeUndefined();
  });
});

describe('describePeriod', () => {
  it('names each kind of period', () => {
    expect(describePeriod({ kind: 'previous_month' })).toBe('Previous month');
    expect(describePeriod({ kind: 'last_n_days', days: 30 })).toBe(
      'Last 30 days'
    );
  });
});

describe('pendingRefetch', () => {
  it('polls only while a report is generating', () => {
    expect(pendingRefetch([{ status: 'complete' }])).toBe(false);
    expect(pendingRefetch([{ status: 'pending' }])).toBe(4000);
    expect(pendingRefetch(undefined)).toBe(false);
  });
});

describe('requesterOf', () => {
  it('names the person who asked, or the Portal API key', () => {
    expect(
      requesterOf({ triggeredByName: 'Ada', triggeredByApiKeyName: null })
    ).toBe('Ada');
    expect(
      requesterOf({ triggeredByName: null, triggeredByApiKeyName: 'Site' })
    ).toBe('API key "Site"');
    // Removed since, or a revoked key: nobody to name.
    expect(
      requesterOf({ triggeredByName: null, triggeredByApiKeyName: null })
    ).toBeNull();
  });
});
