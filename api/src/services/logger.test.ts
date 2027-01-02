import { stripVTControlCharacters } from 'node:util';

import { describe, expect, it } from 'vitest';

import { devLine } from './logger';

const line = (info: Record<string, unknown>) =>
  stripVTControlCharacters(devLine({ service: 'api', ...info }));

describe('devLine', () => {
  it('puts a request on one short line', () => {
    expect(
      line({
        level: 'info',
        message: 'request',
        method: 'GET',
        path: '/teams/acme/members',
        status: 404,
        durationMs: 14,
        requestId: 'request-1',
        userAgent: 'Mozilla/5.0'
      })
    ).toMatch(/^\S+ 404 GET \/teams\/acme\/members 14ms$/);
  });

  it("keeps an error's stack, own fields and cause", () => {
    const cause = Object.assign(new Error('duplicate key'), { table: 'teams' });
    const err = Object.assign(new Error('Query failed', { cause }), {
      code: '23505'
    });
    const [first, ...rest] = line({
      level: 'error',
      message: 'Unhandled error',
      path: '/teams',
      err
    }).split('\n');
    expect(first).toMatch(/^\S+ error Unhandled error { path: '\/teams' }$/);
    const text = rest.join('\n');
    expect(text).toMatch(/^Error: Query failed\n\s+at .*logger\.test\.ts/);
    expect(text).toContain("code: '23505'");
    expect(text).toMatch(/\[cause\]: Error: duplicate key\n\s+at /);
    expect(text).toContain("table: 'teams'");
  });

  it('leaves out fields with no value', () => {
    expect(
      line({ level: 'info', message: 'Lookup signed', projectId: undefined })
    ).toMatch(/^\S+ info Lookup signed$/);
  });
});
