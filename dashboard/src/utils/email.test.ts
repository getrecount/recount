import { describe, expect, test } from 'vitest';

import { isEmail } from './email';

describe('isEmail', () => {
  test.each([
    'jordan@example.com',
    'jordan.lee+recount@mail.example.com.au',
    "o'neil@example.io"
  ])('takes %s', (value) => {
    expect(isEmail(value)).toBe(true);
  });

  test.each([
    '',
    'jordan',
    'jordan@',
    '@example.com',
    'jordan@example',
    'jordan@example.c',
    'jordan lee@example.com',
    'jordan..lee@example.com',
    'jordan@-example.com',
    `${'a'.repeat(250)}@example.com`
  ])('refuses %j', (value) => {
    expect(isEmail(value)).toBe(false);
  });
});
