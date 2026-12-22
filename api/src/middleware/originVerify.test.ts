import { describe, test, expect, vi } from 'vitest';
import type { NextFunction, Request, Response } from 'express';

import originVerify from './originVerify';

function call(secret: string | undefined, headers: Record<string, string>) {
  const req = {
    get: (name: string) => headers[name.toLowerCase()]
  } as unknown as Request;
  const res = { sendStatus: vi.fn() } as unknown as Response;
  const next = vi.fn() as unknown as NextFunction;
  originVerify(secret)(req, res, next);
  return { next, res };
}

describe('originVerify', () => {
  test("lets through what didn't come through API Gateway", () => {
    const { next } = call('s3cret', {});
    expect(next).toHaveBeenCalledWith();
  });

  test("passes on API Gateway's requests that carry CloudFront's secret", () => {
    const { next } = call('s3cret', {
      'x-recount-via': 'api-gateway',
      'x-origin-verify': 's3cret'
    });
    expect(next).toHaveBeenCalledWith();
  });

  test('turns away API Gateway requests without the secret', () => {
    const { next, res } = call('s3cret', { 'x-recount-via': 'api-gateway' });
    expect(next).not.toHaveBeenCalled();
    expect(res.sendStatus).toHaveBeenCalledWith(403);
  });

  test('turns away API Gateway requests with the wrong secret', () => {
    const { next, res } = call('s3cret', {
      'x-recount-via': 'api-gateway',
      'x-origin-verify': 'guess!'
    });
    expect(next).not.toHaveBeenCalled();
    expect(res.sendStatus).toHaveBeenCalledWith(403);
  });

  test('turns away API Gateway requests when no secret is configured', () => {
    const { next, res } = call(undefined, {
      'x-recount-via': 'api-gateway',
      'x-origin-verify': ''
    });
    expect(next).not.toHaveBeenCalled();
    expect(res.sendStatus).toHaveBeenCalledWith(403);
  });
});
