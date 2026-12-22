import { and, eq } from 'drizzle-orm';
import { getTeamEntitlements, usageRecords, type Entitlements } from 'db';
import type { NextFunction, Request, Response } from 'express';

import ApiError from '@/ApiError';
import db from '@/services/database';
import { maxIngestBytesFor } from '@/ingestLimits';
import { teamUsagePeriod } from '@/services/usagePeriod';

type DbClient = Pick<typeof db, 'select'>;

// Long enough to absorb a burst, short enough to pick up entitlement changes
// quickly.
const CACHE_TTL_MS = 10_000;

export function createCheckQuotaMiddleware(deps: {
  db: DbClient;
  now?: () => number;
}) {
  const now = deps.now ?? Date.now;
  // Per task. Stored usage lags until the worker persists, so this also
  // counts what this task has let through; other tasks may overshoot a little,
  // which is fine for a quota. Holds the promise so a burst shares one lookup.
  const cache = new Map<
    string,
    {
      fetchedAt: number;
      result: Promise<{
        entitlements: Entitlements;
        spansIngested: number;
      }>;
    }
  >();

  function load(teamId: string) {
    const t = now();
    const cached = cache.get(teamId);
    if (cached && t - cached.fetchedAt < CACHE_TTL_MS) {
      return cached.result;
    }
    if (cache.size > 10_000) {
      for (const [key, stale] of cache) {
        if (t - stale.fetchedAt >= CACHE_TTL_MS) {
          cache.delete(key);
        }
      }
    }

    const result = lookup(teamId);
    cache.set(teamId, { fetchedAt: t, result });
    // Failures aren't cached.
    result.catch(() => {
      if (cache.get(teamId)?.result === result) {
        cache.delete(teamId);
      }
    });
    return result;
  }

  async function lookup(teamId: string) {
    const entitlements = await getTeamEntitlements(deps.db, teamId);

    let spansIngested = 0;
    if (
      !entitlements.ingestBlockedReason &&
      entitlements.monthlySpanQuota !== null
    ) {
      const [usage] = await deps.db
        .select({ spansIngested: usageRecords.spansIngested })
        .from(usageRecords)
        .where(
          and(
            eq(usageRecords.team, teamId),
            eq(
              usageRecords.periodStart,
              teamUsagePeriod(entitlements, new Date(now())).start
            )
          )
        )
        .limit(1);
      spansIngested = usage?.spansIngested ?? 0;
    }

    return { entitlements, spansIngested };
  }

  return async function checkQuota(
    req: Request,
    res: Response,
    next: NextFunction
  ) {
    try {
      const teamId = req.recountTeam!.id;
      const entry = await load(teamId);
      const { entitlements } = entry;

      if (entitlements.ingestBlockedReason) {
        throw new ApiError('Forbidden', entitlements.ingestBlockedReason);
      }

      req.recountEntitlements = entitlements;

      // The parser allows the instance's limit; enforce the team's here.
      if ((req.recountBodyBytes ?? 0) > maxIngestBytesFor(entitlements)) {
        throw Object.assign(new Error('Payload too large'), { status: 413 });
      }
      const quota = entitlements.monthlySpanQuota;
      if (quota === null) {
        return next();
      }

      const incomingSpans = Array.isArray(req.body?.spans)
        ? req.body.spans.filter((s: { type?: string }) => s.type !== 'group')
            .length
        : 0;

      if (entry.spansIngested + incomingSpans > quota) {
        throw new ApiError('Forbidden', 'Monthly span quota exceeded');
      }
      // Reserved now so concurrent requests see it; released unless the trace
      // is accepted.
      entry.spansIngested += incomingSpans;
      res.once('close', () => {
        if (res.statusCode !== 201) {
          entry.spansIngested -= incomingSpans;
        }
      });

      next();
    } catch (err) {
      next(err);
    }
  };
}

export default createCheckQuotaMiddleware({ db });
