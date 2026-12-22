import { describe, test, expect, vi } from 'vitest';
import type { NextFunction, Request, Response } from 'express';

import { createIngestRateLimit } from './ingestRateLimit';

function send(
  limit: ReturnType<typeof createIngestRateLimit>,
  projectId: string,
  ip: string
) {
  const next = vi.fn();
  const res = { setHeader: vi.fn() } as unknown as Response;
  limit(
    { ip, recountProject: { id: projectId } } as unknown as Request,
    res,
    next as unknown as NextFunction
  );
  return next.mock.calls[0][0] as Error | undefined;
}

describe('ingestRateLimit', () => {
  test('holds each project to 2,000 traces per 5 minutes, from anywhere', () => {
    let now = 0;
    const limit = createIngestRateLimit(() => now);
    for (let i = 0; i < 2000; i++) {
      expect(send(limit, 'proj-1', `10.0.0.${i % 250}`)).toBeUndefined();
    }
    expect(send(limit, 'proj-1', '10.0.0.1')).toMatchObject({
      status: 429,
      message: 'Too many traces for this project. Try again in a few minutes.'
    });
    expect(send(limit, 'proj-2', '10.0.0.1')).toBeUndefined();
    now = 5 * 60_000;
    expect(send(limit, 'proj-1', '10.0.0.1')).toBeUndefined();
  });
});
