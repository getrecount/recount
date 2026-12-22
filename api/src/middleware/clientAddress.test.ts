import { describe, test, expect, vi } from 'vitest';
import type { NextFunction, Request, Response } from 'express';

import clientAddress from './clientAddress';

function request(headers: Record<string, string>) {
  return {
    ip: '10.0.2.15',
    hostname: 'api.internal',
    get: (name: string) => headers[name.toLowerCase()]
  } as unknown as Request;
}

const forwarded = {
  'x-recount-client-ip': '203.0.113.7',
  'x-recount-client-host': 'api.example.com'
};

describe('clientAddress', () => {
  test("takes the client's IP and host from CloudFront's headers through API Gateway", () => {
    const req = request({ ...forwarded, 'x-recount-via': 'api-gateway' });
    const next = vi.fn() as unknown as NextFunction;
    clientAddress(req, {} as Response, next);
    expect(next).toHaveBeenCalledWith();
    expect(req.ip).toBe('203.0.113.7');
    expect(req.hostname).toBe('api.example.com');
  });

  test('ignores them on a request that skipped API Gateway, where a client could have sent them', () => {
    const req = request(forwarded);
    const next = vi.fn() as unknown as NextFunction;
    clientAddress(req, {} as Response, next);
    expect(next).toHaveBeenCalledWith();
    expect(req.ip).toBe('10.0.2.15');
    expect(req.hostname).toBe('api.internal');
  });

  test("leaves them alone when they're not there", () => {
    const req = request({ 'x-recount-via': 'api-gateway' });
    clientAddress(req, {} as Response, vi.fn() as unknown as NextFunction);
    expect(req.ip).toBe('10.0.2.15');
    expect(req.hostname).toBe('api.internal');
  });
});
