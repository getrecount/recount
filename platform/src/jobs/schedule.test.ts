import { describe, expect, test } from 'vitest';

import { nextRunAt } from './schedule';

const at = (iso: string) => new Date(iso);

describe('nextRunAt', () => {
  test('every: so long after', () => {
    expect(nextRunAt({ every: 60_000 }, at('2026-12-19T10:00:30Z'))).toEqual(
      at('2026-12-19T10:01:30Z')
    );
  });

  test('hourly: this hour if still to come, else the next', () => {
    const schedule = { hourlyAt: { minute: 5 } };
    expect(nextRunAt(schedule, at('2026-12-19T10:04:59Z'))).toEqual(
      at('2026-12-19T10:05:00Z')
    );
    expect(nextRunAt(schedule, at('2026-12-19T10:05:00Z'))).toEqual(
      at('2026-12-19T11:05:00Z')
    );
    expect(nextRunAt(schedule, at('2026-12-31T23:30:00Z'))).toEqual(
      at('2027-01-01T00:05:00Z')
    );
  });

  test('daily: today if still to come, else tomorrow', () => {
    const schedule = { dailyAt: { hour: 7, minute: 30 } };
    expect(nextRunAt(schedule, at('2026-12-19T07:29:00Z'))).toEqual(
      at('2026-12-19T07:30:00Z')
    );
    expect(nextRunAt(schedule, at('2026-12-19T07:30:00.001Z'))).toEqual(
      at('2026-12-20T07:30:00Z')
    );
    expect(nextRunAt(schedule, at('2026-12-31T08:00:00Z'))).toEqual(
      at('2027-01-01T07:30:00Z')
    );
  });
});
