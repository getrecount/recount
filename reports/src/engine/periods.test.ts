import assert from 'node:assert/strict';
import { describe, it } from 'vitest';

import {
  addDays,
  eachDay,
  formatRange,
  resolvePeriod,
  todayFor,
  weekStart
} from './periods';

describe('resolvePeriod', () => {
  it('this_week runs from Monday to today, against the same days a week before', () => {
    // 2026-09-30 is a Wednesday.
    assert.deepEqual(resolvePeriod({ kind: 'this_week' }, '2026-09-30'), {
      current: { start: '2026-09-28', end: '2026-09-30' },
      previous: { start: '2026-09-21', end: '2026-09-23' }
    });
  });

  it('this_month runs from the 1st to today, against the same days of the month before', () => {
    assert.deepEqual(resolvePeriod({ kind: 'this_month' }, '2026-10-03'), {
      current: { start: '2026-10-01', end: '2026-10-03' },
      previous: { start: '2026-09-01', end: '2026-09-03' }
    });
    // Cut short where the month before is.
    assert.deepEqual(
      resolvePeriod({ kind: 'this_month' }, '2026-03-31').previous,
      { start: '2026-02-01', end: '2026-02-28' }
    );
    assert.deepEqual(
      resolvePeriod({ kind: 'this_month' }, '2026-01-31').previous,
      { start: '2025-12-01', end: '2025-12-31' }
    );
  });

  it('todayFor gives back the day a period was resolved on', () => {
    assert.equal(todayFor({ kind: 'this_month' }, '2026-10-03'), '2026-10-03');
    assert.equal(
      todayFor({ kind: 'previous_month' }, '2026-09-30'),
      '2026-10-01'
    );
  });

  it('previous_week is the Monday-to-Sunday week before this one', () => {
    // 2026-09-30 is a Wednesday.
    assert.deepEqual(resolvePeriod({ kind: 'previous_week' }, '2026-09-30'), {
      current: { start: '2026-09-21', end: '2026-09-27' },
      previous: { start: '2026-09-14', end: '2026-09-20' }
    });
  });

  it('previous_week run on a Monday reports the week that just ended', () => {
    assert.deepEqual(
      resolvePeriod({ kind: 'previous_week' }, '2026-09-28').current,
      { start: '2026-09-21', end: '2026-09-27' }
    );
  });

  it('previous_month compares against the whole month before, whatever its length', () => {
    assert.deepEqual(resolvePeriod({ kind: 'previous_month' }, '2026-04-01'), {
      current: { start: '2026-03-01', end: '2026-03-31' },
      previous: { start: '2026-02-01', end: '2026-02-28' }
    });
  });

  it('previous_month crosses year boundaries', () => {
    assert.deepEqual(resolvePeriod({ kind: 'previous_month' }, '2026-01-15'), {
      current: { start: '2025-12-01', end: '2025-12-31' },
      previous: { start: '2025-11-01', end: '2025-11-30' }
    });
  });

  it('previous_month handles leap-year Februaries', () => {
    assert.deepEqual(
      resolvePeriod({ kind: 'previous_month' }, '2028-03-02').current,
      { start: '2028-02-01', end: '2028-02-29' }
    );
  });

  it('last_n_days is complete days ending yesterday, compared with the n before', () => {
    assert.deepEqual(
      resolvePeriod({ kind: 'last_n_days', days: 7 }, '2026-09-27'),
      {
        current: { start: '2026-09-20', end: '2026-09-26' },
        previous: { start: '2026-09-13', end: '2026-09-19' }
      }
    );
  });

  it('custom compares with the same number of days immediately before', () => {
    assert.deepEqual(
      resolvePeriod(
        { kind: 'custom', start: '2026-03-10', end: '2026-03-14' },
        '2026-09-27'
      ).previous,
      { start: '2026-03-05', end: '2026-03-09' }
    );
  });

  it('rejects impossible periods', () => {
    assert.throws(() =>
      resolvePeriod({ kind: 'last_n_days', days: 0 }, '2026-09-27')
    );
    assert.throws(() =>
      resolvePeriod(
        { kind: 'custom', start: '2026-03-14', end: '2026-03-10' },
        '2026-09-27'
      )
    );
  });
});

describe('date helpers', () => {
  it('weekStart is the Monday on or before', () => {
    assert.equal(weekStart('2026-09-27'), '2026-09-21'); // Sunday
    assert.equal(weekStart('2026-09-21'), '2026-09-21'); // Monday
  });

  it('adds days across month and DST boundaries', () => {
    assert.equal(addDays('2026-10-03', 2), '2026-10-05');
    assert.equal(addDays('2026-03-01', -1), '2026-02-28');
  });

  it('eachDay lists every date inclusive', () => {
    assert.deepEqual(eachDay({ start: '2026-02-27', end: '2026-03-02' }), [
      '2026-02-27',
      '2026-02-28',
      '2026-03-01',
      '2026-03-02'
    ]);
  });
});

describe('formatRange', () => {
  it('names a whole calendar month', () => {
    assert.equal(
      formatRange({ start: '2026-03-01', end: '2026-03-31' }),
      'March 2026'
    );
  });

  it('formats ranges within a month, across months and across years', () => {
    assert.equal(
      formatRange({ start: '2026-09-22', end: '2026-09-28' }),
      '22–28 September 2026'
    );
    assert.equal(
      formatRange({ start: '2026-02-28', end: '2026-03-06' }),
      '28 February – 6 March 2026'
    );
    assert.equal(
      formatRange({ start: '2025-12-28', end: '2026-01-03' }),
      '28 December 2025 – 3 January 2026'
    );
    assert.equal(
      formatRange({ start: '2026-09-22', end: '2026-09-22' }),
      '22 September 2026'
    );
  });
});
