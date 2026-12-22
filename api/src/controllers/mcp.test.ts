import { describe, test, expect, vi, beforeEach } from 'vitest';
import type { NextFunction, Request, Response } from 'express';

const mockGetProjectTraces = vi.hoisted(() => vi.fn());
const mockGetTrace = vi.hoisted(() => vi.fn());
const mockGetTraceEnvironments = vi.hoisted(() => vi.fn());
const mockGetTraceDailyStats = vi.hoisted(() => vi.fn());
const mockGetProjectForUser = vi.hoisted(() => vi.fn());
const mockGetProjectsForTeam = vi.hoisted(() => vi.fn());
const mockGetTeamsForUser = vi.hoisted(() => vi.fn());
const mockGetTeamLevel = vi.hoisted(() => vi.fn());
const mockRequireFeature = vi.hoisted(() => vi.fn());

vi.mock('@/services/traces', () => ({
  getProjectTraces: mockGetProjectTraces,
  getTrace: mockGetTrace,
  getTraceEnvironments: mockGetTraceEnvironments
}));

vi.mock('@/services/traceGroups', () => ({
  getTraceDailyStats: mockGetTraceDailyStats
}));

vi.mock('@/services/projects', () => ({
  getProjectForUser: mockGetProjectForUser,
  getProjectsForTeam: mockGetProjectsForTeam
}));

vi.mock('@/services/teams', () => ({
  getTeamsForUser: mockGetTeamsForUser
}));

vi.mock('@/services/entitlements', async () => {
  const { entitlementsFor } = await import('@/test/entitlementsFor');
  return {
    getEntitlements: vi.fn(async (teamId: string) =>
      entitlementsFor(await mockGetTeamLevel(teamId))
    ),
    requireFeature: mockRequireFeature
  };
});

vi.mock('@/services/oauth', () => ({
  userFromAuthInfo: (auth?: { extra?: { user?: unknown } }) =>
    auth?.extra?.user ?? null
}));

const {
  buildMcpServer,
  mcpController,
  mcpMethodNotAllowedController,
  mcpUser
} = await import('./mcp');

const extra = {} as never;

type ToolResult = {
  content: Array<{ type: string; text?: string }>;
  isError?: boolean;
};

type Tool = { handler: unknown };

// Every tool here is a plain callback, never a task handler.
function callTool(tool: Tool, args: unknown): Promise<ToolResult> {
  const handler = tool.handler as (
    args: unknown,
    extra: unknown
  ) => Promise<ToolResult>;
  return handler(args, extra);
}

function textOf(result: ToolResult): unknown {
  const [first] = result.content;
  return first.text ? JSON.parse(first.text) : undefined;
}

const TRACE_ID = '11111111-1111-1111-1111-111111111111';
const USER_ID = 'user-1';

describe('buildMcpServer tools', () => {
  beforeEach(() => {
    mockGetProjectTraces.mockReset();
    mockGetTrace.mockReset();
    mockGetTraceEnvironments.mockReset();
    mockGetTraceDailyStats.mockReset();
    mockGetProjectForUser.mockReset();
    mockGetProjectsForTeam.mockReset();
    mockGetTeamsForUser.mockReset();
    mockGetTeamLevel.mockReset();
    mockRequireFeature.mockReset();
    mockRequireFeature.mockResolvedValue(undefined);
  });

  test('search_traces authorizes teamSlug/projectSlug before querying', async () => {
    mockGetProjectForUser.mockResolvedValue({
      team: { id: 'team-9' },
      project: { id: 'project-9' },
      role: 'member'
    });
    mockGetProjectTraces.mockResolvedValue({ data: [{ id: 't-1' }], total: 1 });
    const { tools } = buildMcpServer(USER_ID);

    const result = await callTool(tools.search_traces, {
      teamSlug: 'acme',
      projectSlug: 'main',
      name: 'quote',
      environment: 'production',
      page: 2
    });

    expect(mockGetProjectForUser).toHaveBeenCalledWith('acme', 'main', USER_ID);
    expect(mockRequireFeature).toHaveBeenCalledWith('team-9', 'mcp');
    expect(mockGetProjectTraces).toHaveBeenCalledWith(
      'project-9',
      2,
      20,
      'quote',
      { values: { environment: ['production'] }, match: 'all' },
      false
    );
    expect(textOf(result)).toEqual({
      data: [{ id: 't-1' }],
      total: 1,
      page: 2,
      pageSize: 20
    });
  });

  test('search_traces omits the metadata filter when no environment given', async () => {
    mockGetProjectForUser.mockResolvedValue({
      team: { id: 'team-9' },
      project: { id: 'project-9' },
      role: 'member'
    });
    mockGetProjectTraces.mockResolvedValue({ data: [], total: 0 });
    const { tools } = buildMcpServer(USER_ID);

    await callTool(tools.search_traces, {
      teamSlug: 'acme',
      projectSlug: 'main',
      page: 1,
      sandbox: true
    });

    expect(mockGetProjectTraces).toHaveBeenCalledWith(
      'project-9',
      1,
      20,
      undefined,
      undefined,
      true
    );
  });

  test('get_trace returns the trace as JSON when found', async () => {
    mockGetProjectForUser.mockResolvedValue({
      team: { id: 'team-9' },
      project: { id: 'project-9' },
      role: 'member'
    });
    const trace = { id: TRACE_ID, spans: [] };
    mockGetTrace.mockResolvedValue(trace);
    const { tools } = buildMcpServer(USER_ID);

    const result = await callTool(tools.get_trace, {
      teamSlug: 'acme',
      projectSlug: 'main',
      traceId: TRACE_ID
    });

    expect(mockGetTrace).toHaveBeenCalledWith('project-9', TRACE_ID, false);
    expect(textOf(result)).toEqual(trace);
    expect(result.isError).toBeUndefined();
  });

  test('get_trace reports isError instead of throwing when not found', async () => {
    mockGetProjectForUser.mockResolvedValue({
      team: { id: 'team-9' },
      project: { id: 'project-9' },
      role: 'member'
    });
    mockGetTrace.mockResolvedValue(null);
    const { tools } = buildMcpServer(USER_ID);

    const result = await callTool(tools.get_trace, {
      teamSlug: 'acme',
      projectSlug: 'main',
      traceId: TRACE_ID
    });

    expect(result.isError).toBe(true);
    expect(result.content[0].text).toContain(TRACE_ID);
  });

  test('list_environments authorizes then wraps getTraceEnvironments', async () => {
    mockGetProjectForUser.mockResolvedValue({
      team: { id: 'team-9' },
      project: { id: 'project-9' },
      role: 'member'
    });
    mockGetTraceEnvironments.mockResolvedValue(['production', 'staging']);
    const { tools } = buildMcpServer(USER_ID);

    const result = await callTool(tools.list_environments, {
      teamSlug: 'acme',
      projectSlug: 'main'
    });

    expect(mockGetTraceEnvironments).toHaveBeenCalledWith('project-9', false);
    expect(textOf(result)).toEqual(['production', 'staging']);
  });

  test("get_daily_summary forwards the range, environment and the project's timezone", async () => {
    mockGetProjectForUser.mockResolvedValue({
      team: { id: 'team-9' },
      project: { id: 'project-9', timezone: 'Australia/Sydney' },
      role: 'member'
    });
    const rows = [{ date: '2026-08-01' }];
    mockGetTraceDailyStats.mockResolvedValue(rows);
    const { tools } = buildMcpServer(USER_ID);

    const result = await callTool(tools.get_daily_summary, {
      teamSlug: 'acme',
      projectSlug: 'main',
      from: '2026-08-01',
      to: '2026-08-07',
      environment: 'production'
    });

    expect(mockGetTraceDailyStats).toHaveBeenCalledWith('project-9', {
      from: '2026-08-01',
      to: '2026-08-07',
      environment: 'production',
      timezone: 'Australia/Sydney'
    });
    expect(textOf(result)).toEqual(rows);
  });

  test('get_daily_summary turns away a range that runs backwards or past a year, before looking anything up', async () => {
    const { tools } = buildMcpServer(USER_ID);

    for (const [from, to, message] of [
      ['2026-08-07', '2026-08-01', '"to" must be on or after "from"'],
      ['2028-01-01', '2029-01-01', 'at most 366 days']
    ]) {
      const result = await callTool(tools.get_daily_summary, {
        teamSlug: 'acme',
        projectSlug: 'main',
        from,
        to
      });
      expect(result.isError).toBe(true);
      expect(result.content[0].text).toContain(message);
    }
    expect(mockGetProjectForUser).not.toHaveBeenCalled();
    expect(mockGetTraceDailyStats).not.toHaveBeenCalled();
  });

  test('fails closed with isError, without querying trace data, for a project the user cannot access', async () => {
    mockGetProjectForUser.mockResolvedValue(null);
    const { tools } = buildMcpServer(USER_ID);

    const result = await callTool(tools.search_traces, {
      teamSlug: 'not-mine',
      projectSlug: 'secret',
      page: 1
    });

    expect(result.isError).toBe(true);
    expect(result.content[0].text).toContain('not-mine');
    expect(mockRequireFeature).not.toHaveBeenCalled();
    expect(mockGetProjectTraces).not.toHaveBeenCalled();
  });

  test('fails closed with isError, without querying trace data, when the team is without MCP', async () => {
    const { default: ApiError } = await import('@/ApiError');
    mockGetProjectForUser.mockResolvedValue({
      team: { id: 'team-9' },
      project: { id: 'project-9' },
      role: 'member'
    });
    mockRequireFeature.mockRejectedValue(
      new ApiError('Forbidden', "This team doesn't have this feature")
    );
    const { tools } = buildMcpServer(USER_ID);

    const result = await callTool(tools.get_trace, {
      teamSlug: 'acme',
      projectSlug: 'main',
      traceId: TRACE_ID
    });

    expect(result.isError).toBe(true);
    expect(result.content[0].text).toContain("doesn't have this feature");
    expect(mockGetTrace).not.toHaveBeenCalled();
  });

  test('list_projects lists every team/project the user can access, and whether each has MCP', async () => {
    mockGetTeamsForUser.mockResolvedValue([
      { id: 'team-1', slug: 'acme', name: 'Acme' },
      { id: 'team-2', slug: 'beta', name: 'Beta' }
    ]);
    mockGetTeamLevel.mockImplementation(async (teamId: string) =>
      teamId === 'team-1' ? 'most' : 'none'
    );
    mockGetProjectsForTeam.mockImplementation(async (teamId: string) =>
      teamId === 'team-1'
        ? [{ id: 'p1', slug: 'main', name: 'Main' }]
        : [{ id: 'p2', slug: 'other', name: 'Other' }]
    );
    const { tools } = buildMcpServer(USER_ID);

    const result = await callTool(tools.list_projects, {});

    expect(textOf(result)).toEqual([
      {
        teamSlug: 'acme',
        teamName: 'Acme',
        projectSlug: 'main',
        projectName: 'Main',
        mcpEnabled: true
      },
      {
        teamSlug: 'beta',
        teamName: 'Beta',
        projectSlug: 'other',
        projectName: 'Other',
        mcpEnabled: false
      }
    ]);
  });
});

describe('mcpController', () => {
  test("rejects with Unauthorized when nothing has said who's calling", async () => {
    const req = {} as unknown as Request;
    const res = { on: vi.fn() } as unknown as Response;
    const next = vi.fn();

    await mcpController(req, res, next as unknown as NextFunction);

    expect(next).toHaveBeenCalledWith(
      expect.objectContaining({ name: 'Unauthorized' })
    );
    expect(res.on).not.toHaveBeenCalled();
  });
});

describe('mcpMethodNotAllowedController', () => {
  test('turns away anything but POST, in the shape of every other error', () => {
    const json = vi.fn();
    const res = { status: vi.fn(() => ({ json })) } as unknown as Response;

    mcpMethodNotAllowedController({} as Request, res);

    expect(res.status).toHaveBeenCalledWith(405);
    expect(json).toHaveBeenCalledWith({
      error: {
        status: 405,
        message: 'This endpoint is stateless and only supports POST'
      }
    });
  });
});

describe('mcpUser', () => {
  test("takes the user off the access token's auth info", () => {
    const user = { id: 'user-1' };
    const req = { auth: { extra: { user } } } as unknown as Request;
    const next = vi.fn();

    mcpUser(req, {} as Response, next as unknown as NextFunction);

    expect(req.recountUser).toBe(user);
    expect(next).toHaveBeenCalledWith();
  });

  test('rejects with Unauthorized when the token carried no user', () => {
    const req = { auth: { extra: {} } } as unknown as Request;
    const next = vi.fn();

    mcpUser(req, {} as Response, next as unknown as NextFunction);

    expect(req.recountUser).toBeUndefined();
    expect(next).toHaveBeenCalledWith(
      expect.objectContaining({ name: 'Unauthorized' })
    );
  });
});
