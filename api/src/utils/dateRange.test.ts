import { describe, expect, test } from 'vitest';

import { checkDays } from './dateRange';

describe('checkDays', () => {
  test('takes a single day and a whole leap year', () => {
    expect(() => checkDays('2026-08-01', '2026-08-01')).not.toThrow();
    expect(() => checkDays('2028-01-01', '2028-12-31')).not.toThrow();
  });

  test('turns away a range that runs backwards or past a year', () => {
    expect(() => checkDays('2026-08-07', '2026-08-01')).toThrow(
      '"to" must be on or after "from"'
    );
    expect(() => checkDays('2028-01-01', '2029-01-01')).toThrow(
      'at most 366 days'
    );
  });
});
