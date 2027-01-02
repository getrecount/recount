import { expect, test } from 'vitest';

import scrubUrl from './scrubUrl';

test.each([
  ['/invitations/token/s3cr3t/accept', '/invitations/token/[redacted]/accept'],
  ['/invitations/token/s3cr3t?ref=email', '/invitations/token/[redacted]'],
  ['/Invitations/TOKEN/s3cr3t', '/Invitations/TOKEN/[redacted]'],
  ['/teams/acme?key=s3cr3t', '/teams/acme'],
  ['/teams/acme/members', '/teams/acme/members']
])('%s is logged as %s', (url, logged) => {
  expect(scrubUrl(url)).toBe(logged);
});
