import { describe, test, expect, vi, beforeEach } from 'vitest';
import type { NextFunction, Request, Response } from 'express';

const mockGetProjectTraces = vi.hoisted(() =>
  vi.fn(async () => ({
    data: [] as unknown[],
    total: 0
  }))
);
const mockGetTrace = vi.hoisted(() => vi.fn(async () => null as unknown));
const mockGetTraceFilterKeys = vi.hoisted(() =>
  vi.fn(async () => [] as string[])
);
const mockDeleteTrace = vi.hoisted(() => vi.fn(async () => true));
const mockGetTraceGroups = vi.hoisted(() => vi.fn(async () => [] as unknown[]));
const mockGetTraceDailyStats = vi.hoisted(() =>
  vi.fn(async () => [] as unknown[])
);
const mockGetTraceGroupSummary = vi.hoisted(() =>
  vi.fn(async () => ({ group: null, daily: [] }) as unknown)
);
const mockGetTraceGroupRuns = vi.hoisted(() =>
  vi.fn(async () => ({ data: [] as unknown[], total: 0 }))
);

vi.mock('../services/traces', () => ({
  getProjectTraces: mockGetProjectTraces,
  getTrace: mockGetTrace,
  getTraceFilterKeys: mockGetTraceFilterKeys,
  deleteTrace: mockDeleteTrace
}));

vi.mock('../services/traceGroups', () => ({
  getTraceGroups: mockGetTraceGroups,
  getTraceDailyStats: mockGetTraceDailyStats,
  getTraceGroupSummary: mockGetTraceGroupSummary,
  getTraceGroupRuns: mockGetTraceGroupRuns
}));

const {
  listController,
  getController,
  searchKeysController,
  deleteController,
  groupsController,
  groupSummaryController,
  groupRunsController,
  dailyController
} = await import('./traces');

const project = { id: 'project-1' };

function makeReqRes(overrides: Partial<Request> = {}) {
  const res: Partial<Response> = {
    json: vi.fn(),
    status: vi.fn(),
    sendStatus: vi.fn()
  };
  const next: ReturnType<typeof vi.fn> = vi.fn();
  const req: Partial<Request> = {
    recountProject: project as Request['recountProject'],
    query: {},
    params: {},
    ...overrides
  };
  return { req, res, next };
}

describe('listController', () => {
  beforeEach(() => {
    mockGetProjectTraces.mockResolvedValue({ data: [], total: 0 });
  });

  test('calls getProjectTraces with correct project id', async () => {
    const { req, res, next } = makeReqRes({ query: { sandbox: '0' } });
    await listController(req as Request, res as Response, next as NextFunction);
    expect(mockGetProjectTraces).toHaveBeenCalledWith(
      'project-1',
      expect.anything(),
      expect.anything(),
      undefined,
      undefined,
      false,
      undefined
    );
    expect(res.json).toHaveBeenCalled();
    expect(next).not.toHaveBeenCalled();
  });

  test('parses filter query param into key-value map', async () => {
    const { req, res, next } = makeReqRes({
      query: { sandbox: '0', filter: 'customer:ACME' }
    });
    await listController(req as Request, res as Response, next as NextFunction);
    expect(mockGetProjectTraces).toHaveBeenCalledWith(
      'project-1',
      expect.anything(),
      expect.anything(),
      undefined,
      { values: { customer: ['ACME'] }, match: 'all' },
      false,
      undefined
    );
  });

  test('handles multiple filter values', async () => {
    const { req, res, next } = makeReqRes({
      query: { sandbox: '0', filter: ['env:prod', 'customer:ACME'] }
    });
    await listController(req as Request, res as Response, next as NextFunction);
    expect(mockGetProjectTraces).toHaveBeenCalledWith(
      'project-1',
      expect.anything(),
      expect.anything(),
      undefined,
      { values: { env: ['prod'], customer: ['ACME'] }, match: 'all' },
      false,
      undefined
    );
  });

  test('passes sandbox=true when query is 1', async () => {
    const { req, res, next } = makeReqRes({ query: { sandbox: '1' } });
    await listController(req as Request, res as Response, next as NextFunction);
    expect(mockGetProjectTraces).toHaveBeenCalledWith(
      'project-1',
      expect.anything(),
      expect.anything(),
      undefined,
      undefined,
      true,
      undefined
    );
  });

  test('passes name query param', async () => {
    const { req, res, next } = makeReqRes({
      query: { sandbox: '0', name: 'my-trace' }
    });
    await listController(req as Request, res as Response, next as NextFunction);
    expect(mockGetProjectTraces).toHaveBeenCalledWith(
      'project-1',
      expect.anything(),
      expect.anything(),
      'my-trace',
      undefined,
      false,
      undefined
    );
  });

  test('passes page query param', async () => {
    const { req, res, next } = makeReqRes({
      query: { sandbox: '0', page: '3' }
    });
    await listController(req as Request, res as Response, next as NextFunction);
    expect(mockGetProjectTraces).toHaveBeenCalledWith(
      'project-1',
      3,
      expect.anything(),
      undefined,
      undefined,
      false,
      undefined
    );
  });

  test('includes pagination meta in response', async () => {
    mockGetProjectTraces.mockResolvedValue({
      data: [{ id: 't-1' }],
      total: 45
    });
    const { req, res, next } = makeReqRes({
      query: { sandbox: '0', page: '2' }
    });
    await listController(req as Request, res as Response, next as NextFunction);
    expect(res.json).toHaveBeenCalledWith(
      expect.objectContaining({
        meta: expect.objectContaining({ total: 45, page: 2, totalPages: 3 })
      })
    );
  });

  test('collects several values for one key, as either-or', async () => {
    const { req, res, next } = makeReqRes({
      query: {
        sandbox: '0',
        filter: ['country:AU', 'country:NZ', 'country:AU', 'customer:ACME']
      }
    });
    await listController(req as Request, res as Response, next as NextFunction);
    expect(mockGetProjectTraces).toHaveBeenLastCalledWith(
      'project-1',
      expect.anything(),
      expect.anything(),
      undefined,
      {
        values: { country: ['AU', 'NZ'], customer: ['ACME'] },
        match: 'all'
      },
      false,
      undefined
    );
  });

  test('matches any key when asked', async () => {
    const { req, res, next } = makeReqRes({
      query: {
        sandbox: '0',
        filter: ['country:AU', 'customer:ACME'],
        match: 'any'
      }
    });
    await listController(req as Request, res as Response, next as NextFunction);
    expect(mockGetProjectTraces).toHaveBeenLastCalledWith(
      'project-1',
      expect.anything(),
      expect.anything(),
      undefined,
      {
        values: { country: ['AU'], customer: ['ACME'] },
        match: 'any'
      },
      false,
      undefined
    );
  });

  test('takes a filter keyed like a built-in property as any other', async () => {
    const { req, res, next } = makeReqRes({
      query: { sandbox: '0', filter: 'constructor:x' }
    });
    await listController(req as Request, res as Response, next as NextFunction);
    expect(next).not.toHaveBeenCalled();
    expect(mockGetProjectTraces).toHaveBeenLastCalledWith(
      'project-1',
      expect.anything(),
      expect.anything(),
      undefined,
      { values: { constructor: ['x'] }, match: 'all' },
      false,
      undefined
    );
  });

  test('takes as many filters as a full search sends', async () => {
    const { req, res, next } = makeReqRes({
      query: {
        sandbox: '0',
        filter: [
          ...Array.from({ length: 50 }, (_, i) => `k${i}:v`),
          'environment:production'
        ]
      }
    });
    await listController(req as Request, res as Response, next as NextFunction);
    expect(next).not.toHaveBeenCalled();
  });

  test('turns away more filters than anyone would pick', async () => {
    const { req, res, next } = makeReqRes({
      query: {
        sandbox: '0',
        filter: Array.from({ length: 101 }, (_, i) => `k${i}:v`)
      }
    });
    const calls = mockGetProjectTraces.mock.calls.length;
    await listController(req as Request, res as Response, next as NextFunction);
    expect(next).toHaveBeenCalledWith(expect.any(Error));
    expect(mockGetProjectTraces).toHaveBeenCalledTimes(calls);
  });

  test('rejects a match it does not know', async () => {
    const { req, res, next } = makeReqRes({
      query: { sandbox: '0', filter: 'country:AU', match: 'some' }
    });
    const calls = mockGetProjectTraces.mock.calls.length;
    await listController(req as Request, res as Response, next as NextFunction);
    expect(next).toHaveBeenCalledWith(expect.any(Error));
    expect(mockGetProjectTraces).toHaveBeenCalledTimes(calls);
  });

  test('ignores filter pair with no colon', async () => {
    const { req, res, next } = makeReqRes({
      query: { sandbox: '0', filter: 'invalid' }
    });
    await listController(req as Request, res as Response, next as NextFunction);
    expect(mockGetProjectTraces).toHaveBeenCalledWith(
      'project-1',
      expect.anything(),
      expect.anything(),
      undefined,
      undefined,
      false,
      undefined
    );
  });

  test('handles filter value containing colon', async () => {
    const { req, res, next } = makeReqRes({
      query: { sandbox: '0', filter: 'url:https://example.com' }
    });
    await listController(req as Request, res as Response, next as NextFunction);
    expect(mockGetProjectTraces).toHaveBeenCalledWith(
      'project-1',
      expect.anything(),
      expect.anything(),
      undefined,
      { values: { url: ['https://example.com'] }, match: 'all' },
      false,
      undefined
    );
  });

  test('passes portalUser restrictions when recountProjectMember is set', async () => {
    const portalUser = { metadataFilter: { env: 'prod' } };
    const { req, res, next } = makeReqRes({
      recountProjectMember:
        portalUser as unknown as Request['recountProjectMember'],
      query: { sandbox: '0' }
    });
    await listController(req as Request, res as Response, next as NextFunction);
    expect(mockGetProjectTraces).toHaveBeenCalledWith(
      'project-1',
      expect.anything(),
      expect.anything(),
      undefined,
      undefined,
      false,
      { metadataFilter: { env: 'prod' } }
    );
  });

  test('passes undefined portalUser restrictions when no portalUser', async () => {
    const { req, res, next } = makeReqRes({ query: { sandbox: '0' } });
    await listController(req as Request, res as Response, next as NextFunction);
    expect(mockGetProjectTraces).toHaveBeenCalledWith(
      'project-1',
      expect.anything(),
      expect.anything(),
      undefined,
      undefined,
      false,
      undefined
    );
  });

  test('passes filters and sandbox=true together', async () => {
    const { req, res, next } = makeReqRes({
      query: { sandbox: '1', filter: 'customer:ACME', name: 'my-trace' }
    });
    await listController(req as Request, res as Response, next as NextFunction);
    expect(mockGetProjectTraces).toHaveBeenCalledWith(
      'project-1',
      expect.anything(),
      expect.anything(),
      'my-trace',
      { values: { customer: ['ACME'] }, match: 'all' },
      true,
      undefined
    );
  });

  test('calls next on service error', async () => {
    mockGetProjectTraces.mockRejectedValue(new Error('db error'));
    const { req, res, next } = makeReqRes({ query: { sandbox: '0' } });
    await listController(req as Request, res as Response, next as NextFunction);
    expect(next).toHaveBeenCalledWith(expect.any(Error));
  });
});

describe('portal trace reads', () => {
  const traceId = '550e8400-e29b-41d4-a716-446655440000';
  const portal = {
    metadataFilter: { client: 'acme' }
  } as unknown as Request['recountProjectMember'];

  // Sandbox traces bypass portal filters, so a portal would see every client's.
  test("never lists a portal's sandbox traces, whatever it asks", async () => {
    const { req, res, next } = makeReqRes({
      recountProjectMember: portal,
      query: { sandbox: '1' }
    });
    await listController(req as Request, res as Response, next as NextFunction);
    expect(mockGetProjectTraces).toHaveBeenCalledWith(
      'project-1',
      expect.anything(),
      expect.anything(),
      undefined,
      undefined,
      false,
      { metadataFilter: { client: 'acme' } }
    );
  });

  test('never gets a portal a sandbox trace, whatever it asks', async () => {
    mockGetTrace.mockImplementation(async () => null);
    const { req, res, next } = makeReqRes({
      recountProjectMember: portal,
      params: { traceId },
      query: { sandbox: '1' }
    });
    await getController(req as Request, res as Response, next as NextFunction);
    expect(mockGetTrace).toHaveBeenCalledWith('project-1', traceId, false, {
      metadataFilter: { client: 'acme' }
    });
  });
});

describe('getController', () => {
  const validTraceId = '550e8400-e29b-41d4-a716-446655440000';

  test('returns trace when found', async () => {
    const trace = { id: validTraceId, name: 'my-trace' };
    mockGetTrace.mockImplementation(async () => trace);
    const { req, res, next } = makeReqRes({
      params: { traceId: validTraceId },
      query: { sandbox: '0' }
    });
    await getController(req as Request, res as Response, next as NextFunction);
    expect(res.json).toHaveBeenCalledWith(
      expect.objectContaining({ data: trace })
    );
    expect(next).not.toHaveBeenCalled();
  });

  test('calls next with NotFound error when trace missing', async () => {
    mockGetTrace.mockImplementation(async () => null);
    const { req, res, next } = makeReqRes({
      params: { traceId: validTraceId },
      query: { sandbox: '0' }
    });
    await getController(req as Request, res as Response, next as NextFunction);
    expect(next).toHaveBeenCalled();
    const err = (next as ReturnType<typeof vi.fn>).mock.calls[0][0];
    expect(err).toHaveProperty('name', 'NotFound');
  });

  test('calls next with error for invalid UUID', async () => {
    const { req, res, next } = makeReqRes({
      params: { traceId: 'not-a-uuid' },
      query: { sandbox: '0' }
    });
    await getController(req as Request, res as Response, next as NextFunction);
    expect(next).toHaveBeenCalled();
    expect(res.json).not.toHaveBeenCalled();
  });

  test('passes portalUser restrictions when recountProjectMember is set', async () => {
    const trace = { id: validTraceId, name: 'my-trace' };
    mockGetTrace.mockImplementation(async () => trace);
    const portalUser = { metadataFilter: { env: 'prod' } };
    const { req, res, next } = makeReqRes({
      recountProjectMember:
        portalUser as unknown as Request['recountProjectMember'],
      params: { traceId: validTraceId },
      query: { sandbox: '0' }
    });
    await getController(req as Request, res as Response, next as NextFunction);
    expect(mockGetTrace).toHaveBeenCalledWith(
      'project-1',
      validTraceId,
      false,
      {
        metadataFilter: { env: 'prod' }
      }
    );
  });

  test('passes undefined portalUser restrictions when no portalUser', async () => {
    const trace = { id: validTraceId, name: 'my-trace' };
    mockGetTrace.mockImplementation(async () => trace);
    const { req, res, next } = makeReqRes({
      params: { traceId: validTraceId },
      query: { sandbox: '0' }
    });
    await getController(req as Request, res as Response, next as NextFunction);
    expect(mockGetTrace).toHaveBeenCalledWith(
      'project-1',
      validTraceId,
      false,
      undefined
    );
  });

  test('calls next on service error', async () => {
    mockGetTrace.mockRejectedValue(new Error('db error'));
    const { req, res, next } = makeReqRes({
      params: { traceId: validTraceId },
      query: { sandbox: '0' }
    });
    await getController(req as Request, res as Response, next as NextFunction);
    expect(next).toHaveBeenCalledWith(expect.any(Error));
  });
});

describe('searchKeysController', () => {
  beforeEach(() => {
    mockGetTraceFilterKeys.mockResolvedValue([]);
  });

  test('returns filter keys', async () => {
    mockGetTraceFilterKeys.mockResolvedValue(['customer', 'env']);
    const { req, res, next } = makeReqRes({ query: { sandbox: '0' } });
    await searchKeysController(
      req as Request,
      res as Response,
      next as NextFunction
    );
    expect(res.json).toHaveBeenCalledWith({ data: ['customer', 'env'] });
    expect(next).not.toHaveBeenCalled();
  });

  test('passes undefined portalUser restrictions when no portalUser', async () => {
    const { req, res, next } = makeReqRes({ query: { sandbox: '0' } });
    await searchKeysController(
      req as Request,
      res as Response,
      next as NextFunction
    );
    expect(mockGetTraceFilterKeys).toHaveBeenCalledWith(
      'project-1',
      false,
      undefined
    );
  });

  test('passes portalUser metadataFilter as restrictions', async () => {
    const portalUser = { metadataFilter: { env: 'prod' } };
    const { req, res, next } = makeReqRes({
      recountProjectMember:
        portalUser as unknown as Request['recountProjectMember'],
      query: { sandbox: '0' }
    });
    await searchKeysController(
      req as Request,
      res as Response,
      next as NextFunction
    );
    expect(mockGetTraceFilterKeys).toHaveBeenCalledWith('project-1', false, {
      metadataFilter: { env: 'prod' }
    });
  });

  test('passes null metadataFilter when portalUser has no filter', async () => {
    const portalUser = { metadataFilter: null };
    const { req, res, next } = makeReqRes({
      recountProjectMember:
        portalUser as unknown as Request['recountProjectMember'],
      query: { sandbox: '0' }
    });
    await searchKeysController(
      req as Request,
      res as Response,
      next as NextFunction
    );
    expect(mockGetTraceFilterKeys).toHaveBeenCalledWith('project-1', false, {
      metadataFilter: null
    });
  });

  test('calls next on service error', async () => {
    mockGetTraceFilterKeys.mockRejectedValue(new Error('db error'));
    const { req, res, next } = makeReqRes({ query: { sandbox: '0' } });
    await searchKeysController(
      req as Request,
      res as Response,
      next as NextFunction
    );
    expect(next).toHaveBeenCalledWith(expect.any(Error));
  });
});

describe('groupsController', () => {
  beforeEach(() => {
    mockGetTraceGroups.mockClear();
    mockGetTraceGroups.mockResolvedValue([]);
  });

  test('calls getTraceGroups with the parsed date range', async () => {
    const { req, res, next } = makeReqRes({
      query: { from: '2026-09-16', to: '2026-09-22' }
    });
    await groupsController(
      req as Request,
      res as Response,
      next as NextFunction
    );
    expect(mockGetTraceGroups).toHaveBeenCalledWith('project-1', {
      from: '2026-09-16',
      to: '2026-09-22',
      timezone: 'UTC',
      environment: undefined,
      filters: undefined,
      portalUser: undefined
    });
    expect(res.json).toHaveBeenCalled();
    expect(next).not.toHaveBeenCalled();
  });

  test('passes the days and timezone through for the query to bound', async () => {
    const { req, res, next } = makeReqRes({
      query: {
        from: '2026-09-16',
        to: '2026-09-22',
        timezone: 'Australia/Sydney'
      }
    });
    await groupsController(
      req as Request,
      res as Response,
      next as NextFunction
    );
    expect(mockGetTraceGroups).toHaveBeenCalledWith(
      'project-1',
      expect.objectContaining({
        from: '2026-09-16',
        to: '2026-09-22',
        timezone: 'Australia/Sydney'
      })
    );
  });

  test('rejects an unknown timezone', async () => {
    const { req, res, next } = makeReqRes({
      query: { from: '2026-09-16', to: '2026-09-22', timezone: 'Mars/Base' }
    });
    await groupsController(
      req as Request,
      res as Response,
      next as NextFunction
    );
    expect(next).toHaveBeenCalled();
    expect(mockGetTraceGroups).not.toHaveBeenCalled();
  });

  test('parses environment and filter params', async () => {
    const { req, res, next } = makeReqRes({
      query: {
        from: '2026-09-16',
        to: '2026-09-22',
        environment: 'production',
        filter: 'customer:ACME'
      }
    });
    await groupsController(
      req as Request,
      res as Response,
      next as NextFunction
    );
    expect(mockGetTraceGroups).toHaveBeenCalledWith(
      'project-1',
      expect.objectContaining({
        environment: 'production',
        filters: { values: { customer: ['ACME'] }, match: 'all' }
      })
    );
  });

  test('passes portalUser restrictions when recountProjectMember is set', async () => {
    const portalUser = { metadataFilter: { env: 'prod' } };
    const { req, res, next } = makeReqRes({
      recountProjectMember:
        portalUser as unknown as Request['recountProjectMember'],
      query: { from: '2026-09-16', to: '2026-09-22' }
    });
    await groupsController(
      req as Request,
      res as Response,
      next as NextFunction
    );
    expect(mockGetTraceGroups).toHaveBeenCalledWith(
      'project-1',
      expect.objectContaining({
        portalUser: { metadataFilter: { env: 'prod' } }
      })
    );
  });

  test('calls next with BadRequest when to is before from', async () => {
    const { req, res, next } = makeReqRes({
      query: { from: '2026-09-22', to: '2026-09-16' }
    });
    await groupsController(
      req as Request,
      res as Response,
      next as NextFunction
    );
    expect(next).toHaveBeenCalled();
    const err = (next as ReturnType<typeof vi.fn>).mock.calls[0][0];
    expect(err).toHaveProperty('name', 'BadRequest');
    expect(mockGetTraceGroups).not.toHaveBeenCalled();
  });

  test('takes a whole leap year, but turns away anything longer', async () => {
    const year = makeReqRes({
      query: { from: '2028-01-01', to: '2028-12-31' }
    });
    await groupsController(
      year.req as Request,
      year.res as Response,
      year.next as NextFunction
    );
    expect(mockGetTraceGroups).toHaveBeenCalledTimes(1);

    const longer = makeReqRes({
      query: { from: '2028-01-01', to: '2029-01-01' }
    });
    await groupsController(
      longer.req as Request,
      longer.res as Response,
      longer.next as NextFunction
    );
    const err = (longer.next as ReturnType<typeof vi.fn>).mock.calls[0][0];
    expect(err).toHaveProperty('name', 'BadRequest');
    expect(mockGetTraceGroups).toHaveBeenCalledTimes(1);
  });

  test('calls next on service error', async () => {
    mockGetTraceGroups.mockRejectedValue(new Error('db error'));
    const { req, res, next } = makeReqRes({
      query: { from: '2026-09-16', to: '2026-09-22' }
    });
    await groupsController(
      req as Request,
      res as Response,
      next as NextFunction
    );
    expect(next).toHaveBeenCalledWith(expect.any(Error));
  });
});

describe('dailyController', () => {
  beforeEach(() => {
    mockGetTraceDailyStats.mockClear();
    mockGetTraceDailyStats.mockResolvedValue([]);
  });

  test('calls getTraceDailyStats with the parsed range and timezone', async () => {
    const { req, res, next } = makeReqRes({
      query: {
        from: '2026-09-16',
        to: '2026-09-22',
        timezone: 'Australia/Sydney'
      }
    });
    await dailyController(
      req as Request,
      res as Response,
      next as NextFunction
    );
    expect(mockGetTraceDailyStats).toHaveBeenCalledWith('project-1', {
      from: '2026-09-16',
      to: '2026-09-22',
      environment: undefined,
      timezone: 'Australia/Sydney',
      portalUser: undefined
    });
    expect(res.json).toHaveBeenCalled();
  });

  test('calls next with error for an unrecognized timezone', async () => {
    const { req, res, next } = makeReqRes({
      query: { from: '2026-09-16', to: '2026-09-22', timezone: 'Foo/Bar' }
    });
    await dailyController(
      req as Request,
      res as Response,
      next as NextFunction
    );
    expect(next).toHaveBeenCalled();
    expect(res.json).not.toHaveBeenCalled();
    expect(mockGetTraceDailyStats).not.toHaveBeenCalled();
  });

  test('calls next with BadRequest when to is before from', async () => {
    const { req, res, next } = makeReqRes({
      query: {
        from: '2026-09-22',
        to: '2026-09-16',
        timezone: 'Australia/Sydney'
      }
    });
    await dailyController(
      req as Request,
      res as Response,
      next as NextFunction
    );
    expect(next).toHaveBeenCalled();
    const err = (next as ReturnType<typeof vi.fn>).mock.calls[0][0];
    expect(err).toHaveProperty('name', 'BadRequest');
    expect(mockGetTraceDailyStats).not.toHaveBeenCalled();
  });

  test('calls next with error when timezone is missing', async () => {
    const { req, res, next } = makeReqRes({
      query: { from: '2026-09-16', to: '2026-09-22' }
    });
    await dailyController(
      req as Request,
      res as Response,
      next as NextFunction
    );
    expect(next).toHaveBeenCalled();
    expect(res.json).not.toHaveBeenCalled();
  });

  test('calls next on service error', async () => {
    mockGetTraceDailyStats.mockRejectedValue(new Error('db error'));
    const { req, res, next } = makeReqRes({
      query: {
        from: '2026-09-16',
        to: '2026-09-22',
        timezone: 'Australia/Sydney'
      }
    });
    await dailyController(
      req as Request,
      res as Response,
      next as NextFunction
    );
    expect(next).toHaveBeenCalledWith(expect.any(Error));
  });
});

describe('deleteController', () => {
  const validTraceId = '550e8400-e29b-41d4-a716-446655440000';

  beforeEach(() => {
    mockDeleteTrace.mockClear();
    mockDeleteTrace.mockResolvedValue(true);
  });

  test('responds 204 when trace deleted', async () => {
    const { req, res, next } = makeReqRes({
      params: { traceId: validTraceId },
      query: { sandbox: '0' }
    });
    await deleteController(
      req as Request,
      res as Response,
      next as NextFunction
    );
    expect(res.sendStatus).toHaveBeenCalledWith(204);
    expect(next).not.toHaveBeenCalled();
  });

  test('calls deleteTrace with correct project id, traceId, and sandbox=false', async () => {
    const { req, res, next } = makeReqRes({
      params: { traceId: validTraceId },
      query: { sandbox: '0' }
    });
    await deleteController(
      req as Request,
      res as Response,
      next as NextFunction
    );
    expect(mockDeleteTrace).toHaveBeenCalledWith(
      'project-1',
      validTraceId,
      false
    );
  });

  test('passes sandbox=true when query is 1', async () => {
    const { req, res, next } = makeReqRes({
      params: { traceId: validTraceId },
      query: { sandbox: '1' }
    });
    await deleteController(
      req as Request,
      res as Response,
      next as NextFunction
    );
    expect(mockDeleteTrace).toHaveBeenCalledWith(
      'project-1',
      validTraceId,
      true
    );
  });

  test('calls next with NotFound when trace does not exist', async () => {
    mockDeleteTrace.mockResolvedValue(false);
    const { req, res, next } = makeReqRes({
      params: { traceId: validTraceId },
      query: { sandbox: '0' }
    });
    await deleteController(
      req as Request,
      res as Response,
      next as NextFunction
    );
    expect(next).toHaveBeenCalled();
    const err = (next as ReturnType<typeof vi.fn>).mock.calls[0][0];
    expect(err).toHaveProperty('name', 'NotFound');
  });

  test('calls next with Forbidden when request is from a portalUser', async () => {
    const portalUser = { metadataFilter: null };
    const { req, res, next } = makeReqRes({
      recountProjectMember:
        portalUser as unknown as Request['recountProjectMember'],
      params: { traceId: validTraceId },
      query: { sandbox: '0' }
    });
    await deleteController(
      req as Request,
      res as Response,
      next as NextFunction
    );
    expect(next).toHaveBeenCalled();
    const err = (next as ReturnType<typeof vi.fn>).mock.calls[0][0];
    expect(err).toHaveProperty('name', 'Forbidden');
    expect(mockDeleteTrace).not.toHaveBeenCalled();
  });

  test('calls next with error for invalid UUID', async () => {
    const { req, res, next } = makeReqRes({
      params: { traceId: 'not-a-uuid' },
      query: { sandbox: '0' }
    });
    await deleteController(
      req as Request,
      res as Response,
      next as NextFunction
    );
    expect(next).toHaveBeenCalled();
    expect(res.sendStatus).not.toHaveBeenCalled();
  });

  test('calls next on service error', async () => {
    mockDeleteTrace.mockRejectedValue(new Error('db error'));
    const { req, res, next } = makeReqRes({
      params: { traceId: validTraceId },
      query: { sandbox: '0' }
    });
    await deleteController(
      req as Request,
      res as Response,
      next as NextFunction
    );
    expect(next).toHaveBeenCalledWith(expect.any(Error));
  });
});

describe('groupSummaryController', () => {
  beforeEach(() => {
    mockGetTraceGroupSummary.mockClear();
  });

  test('identifies the group by exact name and environment', async () => {
    const { req, res, next } = makeReqRes({
      query: {
        from: '2026-09-16',
        to: '2026-09-22',
        name: 'Quote comparison',
        environment: 'production',
        filter: 'customer:ACME'
      }
    });
    await groupSummaryController(
      req as Request,
      res as Response,
      next as NextFunction
    );
    expect(mockGetTraceGroupSummary).toHaveBeenCalledWith('project-1', {
      from: '2026-09-16',
      to: '2026-09-22',
      timezone: 'UTC',
      group: { name: 'Quote comparison', environment: 'production' },
      filters: { values: { customer: ['ACME'] }, match: 'all' },
      portalUser: undefined
    });
    expect(res.json).toHaveBeenCalled();
  });

  test("narrows a group to runs matching any of the filters' keys", async () => {
    const { req, res, next } = makeReqRes({
      query: {
        from: '2026-09-16',
        to: '2026-09-22',
        name: 'Quote comparison',
        filter: ['customer:ACME', 'country:AU'],
        match: 'any'
      }
    });
    await groupSummaryController(
      req as Request,
      res as Response,
      next as NextFunction
    );
    expect(mockGetTraceGroupSummary).toHaveBeenCalledWith('project-1', {
      from: '2026-09-16',
      to: '2026-09-22',
      timezone: 'UTC',
      group: { name: 'Quote comparison', environment: null },
      filters: {
        values: { customer: ['ACME'], country: ['AU'] },
        match: 'any'
      },
      portalUser: undefined
    });
  });

  test('passes the days and timezone through', async () => {
    const { req, res, next } = makeReqRes({
      query: {
        from: '2026-09-16',
        to: '2026-09-22',
        name: 'Quote comparison',
        timezone: 'Australia/Sydney'
      }
    });
    await groupSummaryController(
      req as Request,
      res as Response,
      next as NextFunction
    );
    expect(mockGetTraceGroupSummary).toHaveBeenCalledWith(
      'project-1',
      expect.objectContaining({
        from: '2026-09-16',
        to: '2026-09-22',
        timezone: 'Australia/Sydney'
      })
    );
  });

  test('treats a missing environment as the no-environment group', async () => {
    const { req, res, next } = makeReqRes({
      query: { from: '2026-09-16', to: '2026-09-22', name: 'Quote comparison' }
    });
    await groupSummaryController(
      req as Request,
      res as Response,
      next as NextFunction
    );
    expect(mockGetTraceGroupSummary).toHaveBeenCalledWith(
      'project-1',
      expect.objectContaining({
        group: { name: 'Quote comparison', environment: null }
      })
    );
  });

  test('passes portalUser restrictions when recountProjectMember is set', async () => {
    const { req, res, next } = makeReqRes({
      recountProjectMember: {
        metadataFilter: { customer: 'ACME' }
      } as unknown as Request['recountProjectMember'],
      query: { from: '2026-09-16', to: '2026-09-22', name: 'Quote comparison' }
    });
    await groupSummaryController(
      req as Request,
      res as Response,
      next as NextFunction
    );
    expect(mockGetTraceGroupSummary).toHaveBeenCalledWith(
      'project-1',
      expect.objectContaining({
        portalUser: { metadataFilter: { customer: 'ACME' } }
      })
    );
  });

  test('calls next with an error when name is missing', async () => {
    const { req, res, next } = makeReqRes({
      query: { from: '2026-09-16', to: '2026-09-22' }
    });
    await groupSummaryController(
      req as Request,
      res as Response,
      next as NextFunction
    );
    expect(next).toHaveBeenCalledWith(expect.any(Error));
    expect(mockGetTraceGroupSummary).not.toHaveBeenCalled();
  });

  test('calls next with BadRequest when to is before from', async () => {
    const { req, res, next } = makeReqRes({
      query: { from: '2026-09-22', to: '2026-09-16', name: 'Quote comparison' }
    });
    await groupSummaryController(
      req as Request,
      res as Response,
      next as NextFunction
    );
    const err = (next as ReturnType<typeof vi.fn>).mock.calls[0][0];
    expect(err).toHaveProperty('name', 'BadRequest');
    expect(mockGetTraceGroupSummary).not.toHaveBeenCalled();
  });
});

describe('groupRunsController', () => {
  beforeEach(() => {
    mockGetTraceGroupRuns.mockClear();
  });

  test('passes the days and timezone through', async () => {
    const { req, res, next } = makeReqRes({
      query: {
        from: '2026-09-16',
        to: '2026-09-22',
        name: 'Quote comparison',
        timezone: 'America/Los_Angeles'
      }
    });
    mockGetTraceGroupRuns.mockResolvedValueOnce({ data: [], total: 0 });
    await groupRunsController(
      req as Request,
      res as Response,
      next as NextFunction
    );
    expect(mockGetTraceGroupRuns).toHaveBeenCalledWith(
      'project-1',
      expect.objectContaining({
        from: '2026-09-16',
        to: '2026-09-22',
        timezone: 'America/Los_Angeles'
      })
    );
  });

  test('passes the status and page through, paginated', async () => {
    const { req, res, next } = makeReqRes({
      query: {
        from: '2026-09-16',
        to: '2026-09-22',
        name: 'Quote comparison',
        status: 'error',
        page: '3'
      }
    });
    mockGetTraceGroupRuns.mockResolvedValueOnce({ data: [], total: 45 });
    await groupRunsController(
      req as Request,
      res as Response,
      next as NextFunction
    );
    expect(mockGetTraceGroupRuns).toHaveBeenCalledWith('project-1', {
      from: '2026-09-16',
      to: '2026-09-22',
      timezone: 'UTC',
      group: { name: 'Quote comparison', environment: null },
      filters: undefined,
      status: 'error',
      page: 3,
      pageSize: 20,
      portalUser: undefined
    });
    expect(res.json).toHaveBeenCalledWith({
      data: [],
      meta: { total: 45, page: 3, pageSize: 20, totalPages: 3 }
    });
  });

  test('defaults to the first page', async () => {
    const { req, res, next } = makeReqRes({
      query: { from: '2026-09-16', to: '2026-09-22', name: 'Quote comparison' }
    });
    await groupRunsController(
      req as Request,
      res as Response,
      next as NextFunction
    );
    expect(mockGetTraceGroupRuns).toHaveBeenCalledWith(
      'project-1',
      expect.objectContaining({ page: 1 })
    );
  });

  test('rejects an unknown status', async () => {
    const { req, res, next } = makeReqRes({
      query: {
        from: '2026-09-16',
        to: '2026-09-22',
        name: 'Quote comparison',
        status: 'ok'
      }
    });
    await groupRunsController(
      req as Request,
      res as Response,
      next as NextFunction
    );
    expect(next).toHaveBeenCalledWith(expect.any(Error));
    expect(mockGetTraceGroupRuns).not.toHaveBeenCalled();
  });
});
