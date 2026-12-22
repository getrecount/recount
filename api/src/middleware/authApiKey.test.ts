import { describe, test, expect, vi, beforeEach } from 'vitest';
import type { NextFunction, Request, Response } from 'express';

vi.mock('@/services/database', () => ({
  default: {},
  isUniqueViolation: vi.fn(() => false)
}));

import ApiError from '@/ApiError';
import { createAuthApiKeyMiddleware } from './authApiKey';

const mockGetProjectByApiKey = vi.fn(
  async (_key: string) =>
    null as {
      project: unknown;
      team: unknown;
      sandbox: boolean;
    } | null
);

const authApiKey = createAuthApiKeyMiddleware(
  mockGetProjectByApiKey as Parameters<typeof createAuthApiKeyMiddleware>[0]
);

const res: Partial<Response> = {};

describe('authApiKey', () => {
  beforeEach(() => {
    mockGetProjectByApiKey.mockClear();
  });

  test('calls next with Unauthorized when header is missing', async () => {
    const req: Partial<Request> = { headers: {} };
    const next: ReturnType<typeof vi.fn> = vi.fn();
    await authApiKey(
      req as Request,
      res as Response,
      next as unknown as NextFunction
    );
    const err = next.mock.calls[0][0] as ApiError;
    expect(err).toBeInstanceOf(ApiError);
    expect(err.name).toBe('Unauthorized');
  });

  test('calls next with Unauthorized when header is an array', async () => {
    const req: Partial<Request> = {
      headers: { 'x-api-key': ['k1', 'k2'] as unknown as string }
    };
    const next: ReturnType<typeof vi.fn> = vi.fn();
    await authApiKey(
      req as Request,
      res as Response,
      next as unknown as NextFunction
    );
    const err = next.mock.calls[0][0] as ApiError;
    expect(err.name).toBe('Unauthorized');
  });

  test('calls next with Unauthorized when key is not found', async () => {
    const req: Partial<Request> = { headers: { 'x-api-key': 'bad-key' } };
    const next: ReturnType<typeof vi.fn> = vi.fn();
    await authApiKey(
      req as Request,
      res as Response,
      next as unknown as NextFunction
    );
    const err = next.mock.calls[0][0] as ApiError;
    expect(err.name).toBe('Unauthorized');
  });

  test('sets req properties and calls next on valid key', async () => {
    const project = { id: 'proj-1' };
    const team = { id: 'team-1' };
    mockGetProjectByApiKey.mockResolvedValue({ project, team, sandbox: true });
    const req: Partial<Request> = { headers: { 'x-api-key': 'valid-key' } };
    const next: ReturnType<typeof vi.fn> = vi.fn();
    await authApiKey(
      req as Request,
      res as Response,
      next as unknown as NextFunction
    );
    expect(req.recountProject).toMatchObject(project);
    expect(req.recountTeam).toMatchObject(team);
    expect(req.recountSandbox).toBe(true);
    expect(next).toHaveBeenCalledTimes(1);
    expect(next.mock.calls[0][0]).toBeUndefined();
  });

  describe('limiting failed key checks per IP', () => {
    function setup() {
      let now = 0;
      const valid = new Set(['valid-key']);
      const lookup = vi.fn(async (key: string) =>
        valid.has(key)
          ? {
              project: { id: 'proj-1' },
              team: { id: 'team-1' },
              sandbox: false
            }
          : null
      );
      const auth = createAuthApiKeyMiddleware(
        lookup as unknown as Parameters<typeof createAuthApiKeyMiddleware>[0],
        { now: () => now, failuresPerWindow: 2 }
      );
      async function send(ip: string, key?: string) {
        const headers: Record<string, string> = {};
        const response = {
          setHeader: (name: string, value: string) => {
            headers[name] = value;
          }
        } as unknown as Response;
        const next: ReturnType<typeof vi.fn> = vi.fn();
        await auth(
          { ip, headers: key ? { 'x-api-key': key } : {} } as Request,
          response,
          next as unknown as NextFunction
        );
        return { err: next.mock.calls[0][0] as ApiError | undefined, headers };
      }
      return {
        lookup,
        send,
        valid,
        setNow: (t: number) => {
          now = t;
        }
      };
    }

    test('refuses an IP with too many failures, without looking its key up', async () => {
      const { lookup, send, setNow } = setup();
      expect((await send('1.1.1.1', 'made-up-1')).err?.name).toBe(
        'Unauthorized'
      );
      expect((await send('1.1.1.1')).err?.name).toBe('Unauthorized');
      lookup.mockClear();
      setNow(60_000);
      const refused = await send('1.1.1.1', 'made-up-2');
      expect(refused.err?.name).toBe('TooManyRequests');
      expect(refused.headers['Retry-After']).toBe('240');
      expect(lookup).not.toHaveBeenCalled();
      expect((await send('2.2.2.2', 'made-up-3')).err?.name).toBe(
        'Unauthorized'
      );
      setNow(300_000);
      expect((await send('1.1.1.1', 'made-up-4')).err?.name).toBe(
        'Unauthorized'
      );
    });

    test("doesn't count requests with a valid key", async () => {
      const { send } = setup();
      for (let i = 0; i < 5; i++) {
        expect((await send('1.1.1.1', 'valid-key')).err).toBeUndefined();
      }
      expect((await send('1.1.1.1', 'made-up')).err?.name).toBe('Unauthorized');
    });

    test("doesn't count a lookup that throws", async () => {
      const { lookup, send } = setup();
      lookup.mockRejectedValue(new Error('database down'));
      for (let i = 0; i < 3; i++) {
        expect((await send('1.1.1.1', 'valid-key')).err?.message).toBe(
          'database down'
        );
      }
      lookup.mockReset();
      lookup.mockResolvedValue(null);
      expect((await send('1.1.1.1', 'made-up')).err?.name).toBe('Unauthorized');
    });

    test('still lets a key that checked out lately through an IP over its limit', async () => {
      const { send, valid } = setup();
      // The new key, then the revoked one from servers behind the same NAT.
      expect((await send('1.1.1.1', 'valid-key')).err).toBeUndefined();
      valid.add('other-valid-key');
      await send('1.1.1.1', 'revoked-key');
      await send('1.1.1.1', 'revoked-key');
      expect((await send('1.1.1.1', 'revoked-key')).err?.name).toBe(
        'TooManyRequests'
      );
      expect((await send('1.1.1.1', 'valid-key')).err).toBeUndefined();
      // A valid key this task hasn't seen yet is limited like any other.
      expect((await send('1.1.1.1', 'other-valid-key')).err?.name).toBe(
        'TooManyRequests'
      );
    });

    test('a key that checked out lately is still checked', async () => {
      const { send, valid } = setup();
      expect((await send('1.1.1.1', 'valid-key')).err).toBeUndefined();
      valid.delete('valid-key');
      expect((await send('1.1.1.1', 'valid-key')).err?.name).toBe(
        'Unauthorized'
      );
    });
  });
});
