import { describe, test, expect, vi, beforeEach } from 'vitest';
import type { Request, Response } from 'express';

const mockGetTraceDailyStats = vi.hoisted(() =>
  vi.fn(async (..._args: unknown[]) => [] as unknown[])
);
const mockGetTraceGroups = vi.hoisted(() =>
  vi.fn(async (..._args: unknown[]) => [] as unknown[])
);
vi.mock('@/services/traceGroups', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/services/traceGroups')>()),
  getTraceDailyStats: mockGetTraceDailyStats,
  getTraceGroups: mockGetTraceGroups
}));
vi.mock('@/services/entitlements', async () => {
  const { UNLIMITED_ENTITLEMENTS } = await import('db');
  return { getEntitlements: vi.fn(async () => UNLIMITED_ENTITLEMENTS) };
});
const mockLatestPortalReports = vi.hoisted(() =>
  vi.fn(async (..._args: unknown[]) => [] as unknown[])
);
vi.mock('@/services/reports', () => ({
  latestPortalReports: mockLatestPortalReports
}));
vi.mock('@/services/database', () => ({ default: {} }));

const {
  getPortalBrandingController,
  getPortalOverviewController,
  getPortalProjectController,
  getPortalStatusController,
  mapLimit
} = await import('./portalHome');

const link = (n: number) => ({
  id: `link-${n}`,
  portal: 'portal-1',
  project: `proj-${n}`,
  slug: `service-${n}`,
  label: `Service ${n}`,
  description: null,
  projectName: `Internal project ${n}`,
  projectSlug: `internal-${n}`,
  projectTimezone: 'UTC',
  metadataFilter: { customer: 'acme' },
  sharedWorkflows: []
});

function makeReqRes(overrides: Partial<Request>) {
  const res = { json: vi.fn() } as unknown as Response;
  const next = vi.fn();
  return { req: overrides as Request, res, next };
}

const sent = (res: Response) =>
  (res.json as ReturnType<typeof vi.fn>).mock.calls[0][0].data;

beforeEach(() => mockGetTraceDailyStats.mockClear());

describe("a portal's projects, as its members see them", () => {
  test('are listed by label, never by name', async () => {
    const { req, res, next } = makeReqRes({
      recountPortal: { name: 'Bayside', description: null, branding: null },
      recountTeam: { slug: 'northwind' },
      recountPortalProjects: [link(1)]
    } as unknown as Request);
    await getPortalBrandingController(req, res, next);
    expect(JSON.stringify(sent(res))).not.toMatch(
      /Internal project|internal-1/
    );
    expect(sent(res).projects).toEqual([
      { slug: 'service-1', label: 'Service 1', description: null }
    ]);
  });

  test('come back under their label, with the timezone their pages need', () => {
    const { req, res } = makeReqRes({
      recountProject: {
        id: 'proj-1',
        team: 'team-1',
        name: 'Internal project 1',
        slug: 'internal-1',
        timezone: 'Australia/Sydney'
      },
      recountProjectMember: { portal: 'link-1' },
      recountPortalProjects: [link(1)]
    } as unknown as Request);
    getPortalProjectController(req, res);
    expect(sent(res)).toMatchObject({
      name: 'Service 1',
      slug: 'service-1',
      timezone: 'Australia/Sydney'
    });
  });

  test("report today's counts through each one's filter", async () => {
    mockGetTraceDailyStats.mockResolvedValueOnce([
      { total: 9, errorCount: 2, warnCount: 1 }
    ]);
    const { req, res, next } = makeReqRes({
      recountPortalProjects: [link(1), link(2)]
    } as unknown as Request);
    await getPortalStatusController(req, res, next);
    expect(next).not.toHaveBeenCalled();
    expect(sent(res).projects).toEqual([
      { slug: 'service-1', total: 9, errorCount: 2, warnCount: 1 },
      { slug: 'service-2', total: 0, errorCount: 0, warnCount: 0 }
    ]);
    expect(mockGetTraceDailyStats).toHaveBeenCalledWith(
      'proj-1',
      expect.objectContaining({
        portalUser: {
          metadataFilter: { customer: 'acme' },
          sharedWorkflows: [],
          portal: 'link-1'
        }
      })
    );
  });
});

describe("a portal's overview", () => {
  const group = (name: string, errorCount: number, warnCount: number) => ({
    name,
    environment: null,
    topReason: null,
    errorCount,
    warnCount,
    p50DurationMs: 10
  });
  test("lists today's problems worst first, and the latest reports", async () => {
    mockGetTraceGroups.mockResolvedValueOnce([
      group('quiet', 0, 0),
      group('warned', 0, 3),
      group('worst', 5, 0),
      group('failed', 1, 9)
    ]);
    const latest = [{ id: 'rep-1', templateName: 'Monthly' }];
    mockLatestPortalReports.mockResolvedValueOnce(latest);
    const { req, res, next } = makeReqRes({
      recountTeam: { id: 'team-1' },
      recountPortalProjects: [link(1)]
    } as unknown as Request);
    await getPortalOverviewController(req, res, next);
    expect(next).not.toHaveBeenCalled();
    const [project] = sent(res).projects;
    expect(project).toMatchObject({ slug: 'service-1', label: 'Service 1' });
    expect(project.issues.map((i: { name: string }) => i.name)).toEqual([
      'worst',
      'failed',
      'warned'
    ]);
    expect(project.reports).toEqual(latest);
    expect(mockGetTraceGroups).toHaveBeenCalledWith(
      'proj-1',
      expect.objectContaining({
        portalUser: expect.objectContaining({ portal: 'link-1' })
      })
    );
    expect(mockLatestPortalReports).toHaveBeenCalledWith('proj-1', 'link-1', 5);
  });
});

describe('mapLimit', () => {
  test('keeps the order, and no more than `limit` running at once', async () => {
    let running = 0;
    let most = 0;
    const result = await mapLimit([5, 1, 4, 2, 3], 2, async (n) => {
      running += 1;
      most = Math.max(most, running);
      await new Promise((resolve) => setTimeout(resolve, n));
      running -= 1;
      return n * 10;
    });
    expect(result).toEqual([50, 10, 40, 20, 30]);
    expect(most).toBe(2);
  });

  test('handles nothing to do', async () => {
    expect(await mapLimit([], 4, async () => 1)).toEqual([]);
  });
});
