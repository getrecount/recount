import { describe, expect, it } from 'vitest';

import { addMonths, teamUsagePeriod, usagePeriod } from './usagePeriod';

const d = (s: string) => new Date(s);
const iso = (p: { start: Date; end: Date }) => ({
  start: p.start.toISOString(),
  end: p.end.toISOString()
});

describe('addMonths', () => {
  it('clamps to the end of a shorter month, then returns to the anchor day', () => {
    const anchor = d('2026-01-31T10:00:00Z');
    expect(addMonths(anchor, 1).toISOString()).toBe('2026-02-28T10:00:00.000Z');
    expect(addMonths(anchor, 2).toISOString()).toBe('2026-03-31T10:00:00.000Z');
  });

  it('crosses years', () => {
    expect(addMonths(d('2026-11-15T00:00:00Z'), 3).toISOString()).toBe(
      '2027-02-15T00:00:00.000Z'
    );
  });
});

describe('usagePeriod', () => {
  it('is the given period while it lasts', () => {
    const sub = {
      currentPeriodStart: d('2026-02-28T00:00:00Z'),
      currentPeriodEnd: d('2026-03-31T00:00:00Z')
    };
    expect(iso(usagePeriod(sub, d('2026-03-30T00:00:00Z')))).toEqual({
      start: '2026-02-28T00:00:00.000Z',
      end: '2026-03-31T00:00:00.000Z'
    });
  });

  it('carries on monthly past the period', () => {
    const sub = {
      currentPeriodStart: d('2026-03-10T00:00:00Z'),
      currentPeriodEnd: d('2026-04-10T00:00:00Z')
    };
    expect(iso(usagePeriod(sub, d('2026-11-02T00:00:00Z')))).toEqual({
      start: '2026-10-10T00:00:00.000Z',
      end: '2026-11-10T00:00:00.000Z'
    });
  });
});

describe('teamUsagePeriod', () => {
  it("follows the team's usage period, and the months after it", () => {
    const entitlements = {
      usagePeriod: {
        start: d('2026-03-10T00:00:00Z'),
        end: d('2026-04-10T00:00:00Z')
      }
    };
    expect(
      iso(teamUsagePeriod(entitlements, d('2026-05-20T00:00:00Z')))
    ).toEqual({
      start: '2026-05-10T00:00:00.000Z',
      end: '2026-06-10T00:00:00.000Z'
    });
  });

  it('is the calendar month without one', () => {
    expect(
      iso(teamUsagePeriod({ usagePeriod: null }, d('2026-12-31T23:00:00Z')))
    ).toEqual({
      start: '2026-12-01T00:00:00.000Z',
      end: '2027-01-01T00:00:00.000Z'
    });
  });
});
