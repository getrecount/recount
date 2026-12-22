import { createHash } from 'crypto';
import type { NextFunction, Request, Response } from 'express';

import ApiError from '@/ApiError';
import { failureLimit } from '@/middleware/rateLimit';
import { getProjectByApiKey } from '@/services/keys';

type GetProjectByApiKey = typeof getProjectByApiKey;

// Per IP. Ingest is otherwise limited only per project, and each made-up key
// costs a database lookup.
const FAILURES_PER_WINDOW = 100;
const FAILURE_WINDOW_MS = 5 * 60_000;

// Recently valid keys bypass the IP failure limit, so servers still sending
// a revoked key don't block a new key behind the same NAT. Per task.
function createRecentKeys(ttlMs: number, now: () => number) {
  const keys = new Map<string, number>();
  const hash = (rawKey: string) =>
    createHash('sha256').update(rawKey).digest('hex');

  return {
    has(rawKey: string) {
      return (keys.get(hash(rawKey)) ?? 0) > now();
    },
    add(rawKey: string) {
      const t = now();
      if (keys.size > 10_000) {
        for (const [k, until] of keys) {
          if (until <= t) {
            keys.delete(k);
          }
        }
      }
      keys.set(hash(rawKey), t + ttlMs);
    }
  };
}

export function createAuthApiKeyMiddleware(
  lookupKey: GetProjectByApiKey,
  opts: { now?: () => number; failuresPerWindow?: number } = {}
) {
  const now = opts.now ?? Date.now;
  const failures = failureLimit({
    windowMs: FAILURE_WINDOW_MS,
    max: opts.failuresPerWindow ?? FAILURES_PER_WINDOW,
    message:
      'Too many requests with an invalid API key. Try again in a few minutes.',
    now
  });
  const recentKeys = createRecentKeys(FAILURE_WINDOW_MS, now);

  return async function authApiKey(
    req: Request,
    res: Response,
    next: NextFunction
  ) {
    const client = req.ip ?? 'unknown';
    try {
      const rawKey = req.headers['x-api-key'];
      const key = typeof rawKey === 'string' && rawKey ? rawKey : null;
      if (!key || !recentKeys.has(key)) {
        const refusal = failures.refusal(client, res);
        if (refusal) {
          throw refusal;
        }
      }
      if (!key) {
        failures.fail(client);
        throw new ApiError('Unauthorized', 'Missing API key');
      }
      // A throwing lookup is our failure, not the client's.
      const result = await lookupKey(key);
      if (!result) {
        failures.fail(client);
        throw new ApiError('Unauthorized', 'Invalid API key');
      }
      recentKeys.add(key);

      req.recountProject = result.project;
      req.recountTeam = result.team;
      req.recountSandbox = result.sandbox;
      next();
    } catch (err) {
      next(err);
    }
  };
}

export default createAuthApiKeyMiddleware(getProjectByApiKey);
