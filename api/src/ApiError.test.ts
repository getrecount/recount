import { expect, test } from 'vitest';

import ApiError from './ApiError';

test.each([
  ['BadRequest', 400],
  ['Unauthorized', 401],
  ['Forbidden', 403],
  ['NotFound', 404],
  ['Conflict', 409]
] as const)('%s is an error with status %i', (name, status) => {
  const err = new ApiError(name, 'What went wrong');
  expect(err).toBeInstanceOf(Error);
  expect(err).toMatchObject({ name, status, message: 'What went wrong' });
});
