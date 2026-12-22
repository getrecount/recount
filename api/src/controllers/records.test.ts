import { describe, test, expect, vi, beforeEach } from 'vitest';
import type { NextFunction, Request, Response } from 'express';
import { QUOTED_PLANS } from 'db/testFixtures';

const mockListRecords = vi.hoisted(() => vi.fn(async () => ({ rows: [] })));
const mockGetRecord = vi.hoisted(() => vi.fn(async () => ({})));
const mockListRecordSetsFor = vi.hoisted(() => vi.fn(async () => []));
const mockCreateRecordSet = vi.hoisted(() =>
  vi.fn(async () => ({ id: 'set' }))
);
const mockRequestExport = vi.hoisted(() =>
  vi.fn(async () => ({ id: 'rep', status: 'pending' }))
);
const mockCreatePortalView = vi.hoisted(() => vi.fn(async () => ({ id: 'v' })));
const mockListPortalViews = vi.hoisted(() => vi.fn(async () => []));
const mockSampleTrace = vi.hoisted(() => vi.fn(async () => null));
const mockCalculationCatalog = vi.hoisted(() =>
  vi.fn(async () => ({ traces: 0, places: [] }))
);

vi.mock('@/services/records', () => ({
  listRecords: mockListRecords,
  getRecord: mockGetRecord,
  listRecordSetsFor: mockListRecordSetsFor
}));
vi.mock('@/services/recordSets', () => ({
  calculationCatalog: mockCalculationCatalog,
  sampleTrace: mockSampleTrace,
  createRecordSet: mockCreateRecordSet,
  deleteRecordSet: vi.fn(),
  getRecordSet: vi.fn(),
  listRecordSets: vi.fn(),
  previewRecordSet: vi.fn(),
  updateRecordSet: vi.fn()
}));
vi.mock('@/services/portalViews', () => ({
  createPortalView: mockCreatePortalView,
  deletePortalView: vi.fn(),
  getSharedPortalView: vi.fn(),
  listPortalViews: mockListPortalViews,
  updatePortalView: vi.fn()
}));
vi.mock('@/services/exports', () => ({ requestExport: mockRequestExport }));
vi.mock('@/services/reports', () => ({
  getPortalReportFileDownloadUrl: vi.fn(),
  getReportFileDownloadUrl: vi.fn(),
  scheduleSharedView: vi.fn()
}));
vi.mock('@/services/portals', () => ({ getPortal: vi.fn() }));

const controllers = await import('./records');

const SET = '5b0c3a0e-7f7a-4a8e-9a55-0d6f3b1c2d4e';
const TRACE = '9d2e6f1a-3b4c-4d5e-8f6a-7b8c9d0e1f2a';
const PORTAL = '3f1c2b4a-5d6e-4f7a-8b9c-0d1e2f3a4b5c';

function makeReqRes(overrides: Partial<Request> = {}) {
  const res = {
    json: vi.fn(),
    end: vi.fn(),
    status: vi.fn(function (this: unknown) {
      return this;
    })
  } as unknown as Response;
  const next = vi.fn() as unknown as NextFunction;
  const req: Partial<Request> = {
    recountUser: { id: 'user-1' } as Request['recountUser'],
    recountProject: { id: 'proj-1' } as Request['recountProject'],
    params: {},
    query: {},
    body: {},
    ...overrides
  };
  return { req: req as Request, res, next };
}

const member = {
  portal: PORTAL,
  metadataFilter: { Client: 'NORTHWIND' },
  sharedWorkflows: ['refresh']
} as unknown as Request['recountProjectMember'];

const view = {
  recordSet: SET,
  columns: [{ field: 'plan_id' }],
  filters: [],
  sort: []
};

beforeEach(() => {
  vi.clearAllMocks();
});

describe('the explorer', () => {
  test("reads a portal's records with its filter and shared workflows", async () => {
    const { req, res, next } = makeReqRes({
      params: { recordSetId: SET },
      body: { range: { start: '2026-09-01', end: '2026-09-30' } },
      recountProjectMember: member
    });
    await controllers.portalQueryRecordsController(req, res, next);
    expect(next).not.toHaveBeenCalled();
    expect(mockListRecords).toHaveBeenCalledWith({
      scope: {
        project: 'proj-1',
        portal: {
          id: PORTAL,
          metadataFilter: { Client: 'NORTHWIND' },
          sharedWorkflows: ['refresh']
        }
      },
      recordSetId: SET,
      view: undefined,
      range: { start: '2026-09-01', end: '2026-09-30' },
      after: null,
      limit: undefined,
      live: 'all'
    });
  });

  test("previews the team's records, sampling runs not rolled up on request", async () => {
    for (const [body, live] of [
      [{ range: null }, 'none'],
      [{ range: null, sample: true }, 'sample']
    ] as const) {
      mockListRecords.mockClear();
      const { req, res, next } = makeReqRes({
        params: { recordSetId: SET },
        body
      });
      await controllers.teamQueryRecordsController(req, res, next);
      expect(next).not.toHaveBeenCalled();
      expect(mockListRecords).toHaveBeenCalledWith(
        expect.objectContaining({ live })
      );
    }
  });

  test('refuses a sample from a portal', async () => {
    mockListRecords.mockClear();
    const { req, res, next } = makeReqRes({
      params: { recordSetId: SET },
      body: { range: null, sample: true },
      recountProjectMember: member
    });
    await controllers.portalQueryRecordsController(req, res, next);
    expect(next).toHaveBeenCalledWith(
      expect.objectContaining({
        message: 'Samples are for the team’s explorer'
      })
    );
    expect(mockListRecords).not.toHaveBeenCalled();
  });

  test('reads the whole project for the team', async () => {
    const { req, res, next } = makeReqRes({
      params: { recordSetId: SET },
      body: { view, range: null }
    });
    await controllers.teamQueryRecordsController(req, res, next);
    expect(mockListRecords).toHaveBeenCalledWith(
      expect.objectContaining({
        scope: { project: 'proj-1', portal: null },
        view,
        range: null
      })
    );
  });

  test('refuses a portal request without a portal member', async () => {
    const { req, res, next } = makeReqRes({ params: { recordSetId: SET } });
    await controllers.portalQueryRecordsController(req, res, next);
    expect(mockListRecords).not.toHaveBeenCalled();
    expect(next).toHaveBeenCalled();
  });

  test('refuses a backwards date range', async () => {
    const { req, res, next } = makeReqRes({
      params: { recordSetId: SET },
      body: { range: { start: '2026-09-30', end: '2026-09-01' } },
      recountProjectMember: member
    });
    await controllers.portalQueryRecordsController(req, res, next);
    expect(mockListRecords).not.toHaveBeenCalled();
    expect(next).toHaveBeenCalled();
  });

  test('opens a record, by child', async () => {
    const { req, res, next } = makeReqRes({
      params: { recordSetId: SET, traceId: TRACE },
      query: { child: '10' },
      recountProjectMember: member
    });
    await controllers.portalRecordController(req, res, next);
    expect(mockGetRecord).toHaveBeenCalledWith(
      expect.objectContaining({
        recordSetId: SET,
        trace: TRACE,
        childOrder: 10
      })
    );
  });
});

describe('record sets', () => {
  test('creates one from a valid definition', async () => {
    const { req, res, next } = makeReqRes({
      body: { name: 'Quoted plans', definition: QUOTED_PLANS }
    });
    await controllers.createRecordSetController(req, res, next);
    expect(next).not.toHaveBeenCalled();
    expect(res.status).toHaveBeenCalledWith(201);
  });

  test('refuses an unknown source kind', async () => {
    const { req, res, next } = makeReqRes({
      body: {
        name: 'Broken',
        definition: {
          ...QUOTED_PLANS,
          fields: [
            { ...QUOTED_PLANS.fields[0], source: { kind: 'sql', query: 'x' } }
          ]
        }
      }
    });
    await controllers.createRecordSetController(req, res, next);
    expect(mockCreateRecordSet).not.toHaveBeenCalled();
    expect(next).toHaveBeenCalled();
  });
});

describe('the editor', () => {
  const scope = [{ field: 'name', op: 'is', value: 'Bill comparison' }];

  test("samples the run given, when it's one", async () => {
    const { req, res, next } = makeReqRes({ body: { scope, trace: TRACE } });
    await controllers.sampleTraceController(req, res, next);
    expect(next).not.toHaveBeenCalled();
    expect(mockSampleTrace).toHaveBeenCalledWith(
      expect.any(String),
      scope,
      TRACE
    );
  });

  test('refuses a run that is no trace ID', async () => {
    const { req, res, next } = makeReqRes({ body: { scope, trace: 'x' } });
    await controllers.sampleTraceController(req, res, next);
    expect(mockSampleTrace).not.toHaveBeenCalled();
    expect(next).toHaveBeenCalled();
  });

  test("lists a scope's calculations for the grain it's read at", async () => {
    const grain = { kind: 'child', groupSpan: 'Plan cost breakdowns' };
    const { req, res, next } = makeReqRes({ body: { scope, grain } });
    await controllers.calculationCatalogController(req, res, next);
    expect(next).not.toHaveBeenCalled();
    expect(mockCalculationCatalog).toHaveBeenCalledWith(
      expect.any(String),
      scope,
      grain
    );
  });

  test('refuses a catalogue request without a grain', async () => {
    const { req, res, next } = makeReqRes({ body: { scope } });
    await controllers.calculationCatalogController(req, res, next);
    expect(mockCalculationCatalog).not.toHaveBeenCalled();
    expect(next).toHaveBeenCalled();
  });
});

describe('saved views and exports', () => {
  test("saves a member's own view in their portal", async () => {
    const { req, res, next } = makeReqRes({
      body: { name: 'Mine', view },
      recountProjectMember: member
    });
    await controllers.createPortalViewController(req, res, next);
    expect(mockCreatePortalView).toHaveBeenCalledWith(
      expect.objectContaining({ owner: 'user-1', name: 'Mine', view })
    );
  });

  test('exports from a portal for that portal only, accepted for the queue', async () => {
    const { req, res, next } = makeReqRes({
      body: { view, range: { start: '2026-09-01', end: '2026-09-30' } },
      recountProjectMember: member
    });
    await controllers.portalExportController(req, res, next);
    expect(mockRequestExport).toHaveBeenCalledWith(
      expect.objectContaining({ portalId: PORTAL, userId: 'user-1' })
    );
    expect(res.status).toHaveBeenCalledWith(202);
  });

  test("exports from a team member's preview into the portal, as a member's", async () => {
    const { req, res, next } = makeReqRes({
      body: { view, range: { start: '2026-09-01', end: '2026-09-30' } },
      recountProjectMember: member,
      recountPortalPreview: true
    });
    await controllers.portalExportController(req, res, next);
    expect(mockRequestExport).toHaveBeenCalledWith(
      expect.objectContaining({ portalId: PORTAL, userId: 'user-1' })
    );
    expect(next).not.toHaveBeenCalled();
  });

  test("says whether it's a team member's preview", () => {
    for (const preview of [true, false]) {
      const { req, res } = makeReqRes({
        ...(preview && { recountPortalPreview: true })
      });
      controllers.portalRecordsAccessController(req, res);
      expect(res.json).toHaveBeenLastCalledWith(
        expect.objectContaining({ data: { preview } })
      );
    }
  });
});
