import { EventEmitter } from 'node:events';
import type { AddressInfo } from 'node:net';
import { describe, test, expect, vi, beforeEach } from 'vitest';
import express from 'express';
import type { NextFunction, Request, Response } from 'express';

vi.mock('@/services/database', () => ({
  default: {},
  isUniqueViolation: vi.fn(() => false)
}));

import ApiError from '@/ApiError';
import { entitlementsFor } from '@/test/entitlementsFor';
import type { Entitlements } from 'db';
import { createCheckQuotaMiddleware } from './checkQuota';
import errorResponse from './errorResponse';
import ingestBody from './ingestBody';
import type db from '@/services/database';

type DbQueryChain = {
  from: () => {
    where: () => {
      limit: () => Promise<unknown[]>;
    };
  };
};

const mockDbSelect = vi.fn((): DbQueryChain => ({
  from: vi.fn(() => ({
    where: vi.fn(() => ({
      limit: vi.fn(async (): Promise<unknown[]> => [])
    }))
  }))
}));

const mockDb = { select: mockDbSelect };

function row(e: Entitlements) {
  return {
    team: 'team-1',
    ...e.features,
    monthlySpanQuota: e.monthlySpanQuota,
    maxIngestBytes: e.maxIngestBytes,
    maxRetentionDays: e.maxRetentionDays,
    maxProjects: e.maxProjects,
    maxMembers: e.maxMembers,
    maxPortals: e.maxPortals,
    reportRetention: e.reportRetention,
    usagePeriodStart: e.usagePeriod?.start ?? null,
    usagePeriodEnd: e.usagePeriod?.end ?? null,
    ingestBlockedReason: e.ingestBlockedReason,
    dateUpdated: new Date()
  };
}

let now = 0;
let checkQuota: ReturnType<typeof createCheckQuotaMiddleware>;

const team = { id: 'team-1' };
const standard = {
  ...row(
    entitlementsFor('most', new Date('2026-06-01'), new Date('2026-07-01'))
  ),
  maxIngestBytes: 1000
};
const unlimited = { ...standard, monthlySpanQuota: null, maxIngestBytes: 2000 };

// One per call, or listeners would accumulate across tests.
function fakeRes() {
  return Object.assign(new EventEmitter(), { statusCode: 200 });
}

function setupDbCalls(callResults: unknown[][]) {
  let callCount = 0;
  mockDbSelect.mockImplementation((): DbQueryChain => {
    const rows = callResults[callCount++] ?? [];
    return {
      from: vi.fn(() => ({
        where: vi.fn(() => ({
          limit: vi.fn(async (): Promise<unknown[]> => rows)
        }))
      }))
    };
  });
}

describe('checkQuota', () => {
  beforeEach(() => {
    mockDbSelect.mockClear();
    now = 0;
    // Fresh per test so the cache doesn't leak.
    checkQuota = createCheckQuotaMiddleware({
      db: mockDb as unknown as typeof db,
      now: () => now
    });
  });

  // Without status, the request stays in flight.
  async function ingest(spanCount: number, status?: number) {
    const next: ReturnType<typeof vi.fn> = vi.fn();
    const response = fakeRes();
    await checkQuota(
      {
        recountTeam: team,
        body: { spans: new Array(spanCount).fill({}) }
      } as unknown as Request,
      response as unknown as Response,
      next as unknown as NextFunction
    );
    if (status !== undefined) {
      response.statusCode = status;
      response.emit('close');
    }
    return next.mock.calls[0][0] as ApiError | undefined;
  }

  test('lets a team without entitlements send, without checking usage', async () => {
    setupDbCalls([[]]);
    const next: ReturnType<typeof vi.fn> = vi.fn();
    await checkQuota(
      { recountTeam: team, body: { spans: [{}] } } as unknown as Request,
      fakeRes() as unknown as Response,
      next as unknown as NextFunction
    );
    expect(mockDbSelect).toHaveBeenCalledTimes(1);
    expect(next.mock.calls[0][0]).toBeUndefined();
  });

  test('turns a blocked team away with the reason it is given', async () => {
    setupDbCalls([[{ ...standard, ingestBlockedReason: 'Ingest is paused' }]]);
    const next: ReturnType<typeof vi.fn> = vi.fn();
    await checkQuota(
      { recountTeam: team } as unknown as Request,
      fakeRes() as unknown as Response,
      next as unknown as NextFunction
    );
    const err = next.mock.calls[0][0] as ApiError;
    expect(err).toBeInstanceOf(ApiError);
    expect(err.name).toBe('Forbidden');
    expect(err.message).toBe('Ingest is paused');
  });

  test('calls next without checking usage when the team has no quota', async () => {
    setupDbCalls([[unlimited]]);
    const next: ReturnType<typeof vi.fn> = vi.fn();
    await checkQuota(
      { recountTeam: team } as unknown as Request,
      fakeRes() as unknown as Response,
      next as unknown as NextFunction
    );
    expect(mockDbSelect).toHaveBeenCalledTimes(1);
    expect(next).toHaveBeenCalledTimes(1);
    expect(next.mock.calls[0][0]).toBeUndefined();
  });

  test("turns away a body over the team's limit as too large", async () => {
    const send = async (entitlements: typeof standard, bytes: number) => {
      setupDbCalls([[entitlements], [{ spansIngested: 0 }]]);
      const next: ReturnType<typeof vi.fn> = vi.fn();
      await createCheckQuotaMiddleware({
        db: mockDb as unknown as typeof db,
        now: () => now
      })(
        {
          recountTeam: team,
          recountBodyBytes: bytes,
          body: { spans: [{}] }
        } as unknown as Request,
        fakeRes() as unknown as Response,
        next as unknown as NextFunction
      );
      return next.mock.calls[0][0] as (Error & { status?: number }) | undefined;
    };
    expect(await send(standard, 1000)).toBeUndefined();
    expect(await send(standard, 1001)).toMatchObject({ status: 413 });
    expect(await send(unlimited, 1500)).toBeUndefined();
    expect(await send(unlimited, 2001)).toMatchObject({ status: 413 });
  });

  test('calls next when usage is under quota', async () => {
    setupDbCalls([[standard], [{ spansIngested: 100 }]]);
    const next: ReturnType<typeof vi.fn> = vi.fn();
    await checkQuota(
      {
        recountTeam: team,
        body: { spans: new Array(50).fill({}) }
      } as unknown as Request,
      fakeRes() as unknown as Response,
      next as unknown as NextFunction
    );
    expect(next).toHaveBeenCalledTimes(1);
    expect(next.mock.calls[0][0]).toBeUndefined();
  });

  test('calls next with Forbidden when quota exceeded', async () => {
    setupDbCalls([[standard], [{ spansIngested: 1999990 }]]);
    const next: ReturnType<typeof vi.fn> = vi.fn();
    await checkQuota(
      {
        recountTeam: team,
        body: { spans: new Array(20).fill({}) }
      } as unknown as Request,
      fakeRes() as unknown as Response,
      next as unknown as NextFunction
    );
    const err = next.mock.calls[0][0] as ApiError;
    expect(err.name).toBe('Forbidden');
  });

  test('treats missing usage record as 0 ingested', async () => {
    setupDbCalls([[standard], []]);
    const next: ReturnType<typeof vi.fn> = vi.fn();
    await checkQuota(
      { recountTeam: team, body: {} } as unknown as Request,
      fakeRes() as unknown as Response,
      next as unknown as NextFunction
    );
    expect(next).toHaveBeenCalledTimes(1);
    expect(next.mock.calls[0][0]).toBeUndefined();
  });

  test('sets req.recountEntitlements on success', async () => {
    setupDbCalls([[standard], []]);
    const req = { recountTeam: team, body: {} } as unknown as Request;
    const next: ReturnType<typeof vi.fn> = vi.fn();
    await checkQuota(
      req,
      fakeRes() as unknown as Response,
      next as unknown as NextFunction
    );
    expect(req.recountEntitlements).toMatchObject({
      monthlySpanQuota: 2_000_000,
      maxRetentionDays: 90
    });
  });

  test('reuses the lookup within the cache window', async () => {
    setupDbCalls([[standard], [{ spansIngested: 100 }]]);
    expect(await ingest(10)).toBeUndefined();
    expect(await ingest(10)).toBeUndefined();
    expect(mockDbSelect).toHaveBeenCalledTimes(2);
  });

  test('counts spans let through while cached against the quota', async () => {
    setupDbCalls([[standard], [{ spansIngested: 1999980 }]]);
    expect(await ingest(15)).toBeUndefined();
    // 1999980 + 15 + 15 > 2000000, though the stored count hasn't moved.
    expect((await ingest(15))?.name).toBe('Forbidden');
  });

  test('looks the team up again once the cache window passes', async () => {
    setupDbCalls([
      [standard],
      [{ spansIngested: 100 }],
      [{ ...standard, ingestBlockedReason: 'Ingest is paused' }]
    ]);
    expect(await ingest(10)).toBeUndefined();
    now = 10_000;
    expect((await ingest(10))?.name).toBe('Forbidden');
    expect(mockDbSelect).toHaveBeenCalledTimes(3);
  });

  test('concurrent requests share one lookup and one count', async () => {
    setupDbCalls([[standard], [{ spansIngested: 1999980 }]]);
    const results = await Promise.all([ingest(15), ingest(15)]);
    expect(mockDbSelect).toHaveBeenCalledTimes(2);
    expect(results[0]).toBeUndefined();
    expect(results[1]?.name).toBe('Forbidden');
  });

  test('does not cache a failed lookup', async () => {
    mockDbSelect.mockImplementationOnce(() => {
      throw new Error('connection timeout');
    });
    expect((await ingest(10))?.message).toBe('connection timeout');
    setupDbCalls([[standard], []]);
    expect(await ingest(10)).toBeUndefined();
  });

  test('gives back spans from a request that is not accepted', async () => {
    setupDbCalls([[standard], [{ spansIngested: 1999980 }]]);
    expect(await ingest(15, 400)).toBeUndefined();
    expect(await ingest(15, 201)).toBeUndefined();
    // The accepted 15 still count.
    expect((await ingest(15))?.name).toBe('Forbidden');
  });

  // The tests above fire 'close' by hand; this checks a real response does.
  test("holds a body to the team's limit over real HTTP, with the real parser", async () => {
    const app = express();
    app.use((req, _res, next) => {
      req.recountTeam = team as Request['recountTeam'];
      next();
    });
    app.post(
      '/',
      ingestBody,
      createCheckQuotaMiddleware({
        db: mockDb as unknown as typeof db,
        now: () => now
      }),
      (_req, res) => {
        res.sendStatus(201);
      }
    );
    app.use(errorResponse);
    const server = app.listen(0);
    await new Promise((resolve) => server.once('listening', resolve));
    const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
    const post = async (level: string, bytes: number) => {
      now += 60_000; // Past the cache, so entitlements are looked up again.
      setupDbCalls([
        [
          row(
            entitlementsFor(
              level,
              new Date('2026-06-01'),
              new Date('2026-07-01')
            )
          )
        ],
        [{ spansIngested: 0 }]
      ]);
      const body = JSON.stringify({ spans: [], pad: '' });
      return (
        await fetch(base, {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: body.replace('""', `"${'x'.repeat(bytes - body.length)}"`)
        })
      ).status;
    };
    const kb = 1024;
    try {
      expect(await post('most', 256 * kb)).toBe(201);
      expect(await post('most', 256 * kb + 1)).toBe(413);
      expect(await post('all', 512 * kb)).toBe(201);
      // Past the instance's limit, the parser rejects it.
      expect(await post('all', 512 * kb + 1)).toBe(413);
    } finally {
      server.close();
    }
  });

  test('gives back spans over real HTTP when the request is rejected', async () => {
    setupDbCalls([[standard], [{ spansIngested: 1999980 }]]);
    const app = express();
    app.use(express.json());
    app.use((req, _res, next) => {
      req.recountTeam = team as Request['recountTeam'];
      next();
    });
    app.post('/', checkQuota, (req, res) => {
      res.sendStatus(req.body.valid ? 201 : 400);
    });
    app.use(
      (err: ApiError, _req: Request, res: Response, _next: NextFunction) => {
        res.status(err.status).end();
      }
    );
    const server = app.listen(0);
    await new Promise((resolve) => server.once('listening', resolve));
    const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
    const post = async (valid: boolean) =>
      (
        await fetch(base, {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ valid, spans: new Array(15).fill({}) })
        })
      ).status;
    try {
      expect(await post(false)).toBe(400);
      expect(await post(true)).toBe(201);
      expect(await post(true)).toBe(403);
    } finally {
      server.close();
    }
  });
});
