import { describe, expect, test } from 'vitest';

import { boolInt, entityName, keyName, timezone, traceName } from './zod';

test('boolInt takes 1 and 0, as numbers or strings, and nothing else', () => {
  expect([1, '1', 0, '0'].map((v) => boolInt.parse(v))).toEqual([
    true,
    true,
    false,
    false
  ]);
  expect(boolInt.safeParse(2).success).toBe(false);
});

describe.each([
  ['entityName', entityName, 3, 25],
  ['traceName', traceName, 1, 500],
  ['keyName', keyName, 3, 100]
] as const)('%s', (_, schema, min, max) => {
  test(`takes ${min} to ${max} characters`, () => {
    const takes = (length: number) =>
      schema.safeParse('a'.repeat(length)).success;
    expect(takes(min - 1)).toBe(false);
    expect(takes(min)).toBe(true);
    expect(takes(max)).toBe(true);
    expect(takes(max + 1)).toBe(false);
  });
});

test('entityName is letters, numbers and spaces; a trace name is anything', () => {
  expect(entityName.safeParse('Project 123').success).toBe(true);
  expect(entityName.safeParse('hello-world!').success).toBe(false);
  expect(traceName.safeParse('GET /api/v1/users?page=1').success).toBe(true);
});

test('timezone takes only IANA names', () => {
  expect(timezone.safeParse('Australia/Sydney').success).toBe(true);
  expect(timezone.safeParse('Sydney time').success).toBe(false);
});
