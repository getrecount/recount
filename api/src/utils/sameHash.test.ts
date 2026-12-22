import { describe, expect, test } from 'vitest';

import { sameHash } from './sameHash';

describe('sameHash', () => {
  test('matches the same hash', () => {
    expect(sameHash('ab12', 'ab12')).toBe(true);
  });

  test("doesn't match a different hash", () => {
    expect(sameHash('ab12', 'ab13')).toBe(false);
  });

  test("doesn't match a hash of another length", () => {
    expect(sameHash('ab12', 'ab1')).toBe(false);
  });
});
