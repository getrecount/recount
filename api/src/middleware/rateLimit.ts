import type { NextFunction, Request, Response } from 'express';

import ApiError from '@/ApiError';

type Window = { start: number; count: number };

// In memory per task, so the effective limit is max times the task count.
function createWindows(windowMs: number, now: () => number) {
  const windows = new Map<string, Window>();

  function current(key: string, t: number): Window | null {
    const w = windows.get(key);
    return w && t - w.start < windowMs ? w : null;
  }

  return {
    // Increments, then returns the count.
    add(key: string): number {
      const t = now();
      if (windows.size > 10_000) {
        for (const [k, w] of windows) {
          if (t - w.start >= windowMs) {
            windows.delete(k);
          }
        }
      }
      const w = current(key, t);
      if (w) {
        return ++w.count;
      }
      windows.set(key, { start: t, count: 1 });
      return 1;
    },

    count(key: string): number {
      return current(key, now())?.count ?? 0;
    },

    // For Retry-After, which the SDKs honour. At least 1.
    retryAfterSec(key: string): number {
      const t = now();
      const w = current(key, t);
      return w ? Math.max(1, Math.ceil((w.start + windowMs - t) / 1000)) : 1;
    }
  };
}

function tooMany(res: Response, retryAfterSec: number, message: string) {
  res.setHeader('Retry-After', String(retryAfterSec));
  return new ApiError('TooManyRequests', message);
}

// Per client IP by default. Enough to stop a script hammering an endpoint;
// not a quota.
export default function rateLimit(opts: {
  windowMs: number;
  max: number;
  key?: (req: Request) => string;
  skip?: (req: Request) => boolean;
  message?: string;
  now?: () => number;
}) {
  const windows = createWindows(opts.windowMs, opts.now ?? Date.now);
  const message = opts.message ?? 'Too many requests. Try again in a minute.';

  return function (req: Request, res: Response, next: NextFunction) {
    if (opts.skip?.(req)) {
      next();
      return;
    }
    const key = opts.key?.(req) ?? req.ip ?? 'unknown';
    if (windows.add(key) > opts.max) {
      next(tooMany(res, windows.retryAfterSec(key), message));
      return;
    }
    next();
  };
}

// Counts only failures (e.g. bad API keys), so legitimate traffic is never
// limited.
export function failureLimit(opts: {
  windowMs: number;
  max: number;
  message: string;
  now?: () => number;
}) {
  const windows = createWindows(opts.windowMs, opts.now ?? Date.now);

  return {
    // A 429 (with Retry-After set), or null to proceed.
    refusal(key: string, res: Response): ApiError | null {
      if (windows.count(key) < opts.max) {
        return null;
      }
      return tooMany(res, windows.retryAfterSec(key), opts.message);
    },

    fail(key: string) {
      windows.add(key);
    }
  };
}
