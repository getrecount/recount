import { describe, test, expect, vi } from 'vitest';
import type { NextFunction, Request, Response } from 'express';

import rateLimit, { failureLimit } from './rateLimit';

function send(limit: ReturnType<typeof rateLimit>, req: Partial<Request>) {
  const next = vi.fn() as unknown as NextFunction;
  const headers: Record<string, string> = {};
  const res = {
    setHeader: (name: string, value: string) => {
      headers[name] = value;
    }
  } as unknown as Response;
  limit(req as Request, res, next);
  const err = (next as ReturnType<typeof vi.fn>).mock.calls[0][0] as
    Error | undefined;
  return { err, headers };
}

const call = (limit: ReturnType<typeof rateLimit>, ip: string) =>
  send(limit, { ip }).err;

describe('rateLimit', () => {
  test('allows max requests per IP per window, then refuses with 429', () => {
    let now = 0;
    const limit = rateLimit({ windowMs: 60_000, max: 2, now: () => now });
    expect(call(limit, '1.1.1.1')).toBeUndefined();
    expect(call(limit, '1.1.1.1')).toBeUndefined();
    expect(call(limit, '1.1.1.1')).toMatchObject({ status: 429 });
    expect(call(limit, '2.2.2.2')).toBeUndefined();
    now = 60_000;
    expect(call(limit, '1.1.1.1')).toBeUndefined();
  });

  test('counts by whatever key says is one client, when given', () => {
    const limit = rateLimit({
      windowMs: 60_000,
      max: 1,
      key: (req) => (req as Request & { client: string }).client,
      now: () => 0
    });
    const as = (client: string, ip: string) =>
      send(limit, { client, ip } as unknown as Partial<Request>).err;
    expect(as('key-1', '1.1.1.1')).toBeUndefined();
    expect(as('key-1', '2.2.2.2')).toMatchObject({ status: 429 });
    expect(as('key-2', '1.1.1.1')).toBeUndefined();
  });

  test('says how long until the window ends in Retry-After', () => {
    let now = 0;
    const limit = rateLimit({ windowMs: 60_000, max: 1, now: () => now });
    send(limit, { ip: '1.1.1.1' });
    now = 15_500;
    const { err, headers } = send(limit, { ip: '1.1.1.1' });
    expect(err).toMatchObject({ status: 429 });
    expect(headers['Retry-After']).toBe('45');
  });

  test('neither counts nor refuses the requests skip leaves out', () => {
    const limit = rateLimit({
      windowMs: 60_000,
      max: 1,
      skip: (req) => req.path === '/ingest',
      now: () => 0
    });
    const at = (path: string) => send(limit, { ip: '1.1.1.1', path }).err;
    expect(at('/ingest')).toBeUndefined();
    expect(at('/ingest')).toBeUndefined();
    expect(at('/projects')).toBeUndefined();
    expect(at('/projects')).toMatchObject({ status: 429 });
    expect(at('/ingest')).toBeUndefined();
  });
});

describe('failureLimit', () => {
  function setup(max: number) {
    let now = 0;
    const limit = failureLimit({
      windowMs: 60_000,
      max,
      message: 'Too many failures',
      now: () => now
    });
    const refusal = (key: string) => {
      const headers: Record<string, string> = {};
      const res = {
        setHeader: (name: string, value: string) => {
          headers[name] = value;
        }
      } as unknown as Response;
      return { err: limit.refusal(key, res), headers };
    };
    return {
      limit,
      refusal,
      setNow: (t: number) => {
        now = t;
      }
    };
  }

  test('refuses a client once it has had max failures in a window', () => {
    const { limit, refusal, setNow } = setup(2);
    expect(refusal('1.1.1.1').err).toBeNull();
    limit.fail('1.1.1.1');
    expect(refusal('1.1.1.1').err).toBeNull();
    setNow(10_000);
    limit.fail('1.1.1.1');
    const refused = refusal('1.1.1.1');
    expect(refused.err).toMatchObject({
      status: 429,
      message: 'Too many failures'
    });
    // The window starts at the first failure.
    expect(refused.headers['Retry-After']).toBe('50');
    expect(refusal('2.2.2.2').err).toBeNull();
    setNow(60_000);
    expect(refusal('1.1.1.1').err).toBeNull();
  });

  test('only counts failures, however often a client is checked', () => {
    const { refusal } = setup(1);
    for (let i = 0; i < 5; i++) {
      expect(refusal('1.1.1.1').err).toBeNull();
    }
  });
});
