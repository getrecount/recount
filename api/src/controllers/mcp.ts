import type { NextFunction, Request, Response } from 'express';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js';
import z from 'zod';

import ApiError from '@/ApiError';
import logger from '@/services/logger';
import {
  getProjectTraces,
  getTrace,
  getTraceEnvironments
} from '@/services/traces';
import { getTraceDailyStats } from '@/services/traceGroups';
import { checkDays, MAX_RANGE_DAYS } from '@/utils/dateRange';
import { getProjectForUser, getProjectsForTeam } from '@/services/projects';
import { getTeamsForUser } from '@/services/teams';
import { getEntitlements, requireFeature } from '@/services/entitlements';
import { userFromAuthInfo } from '@/services/oauth';
import { withDrawnCalculations } from '@/services/calculations';
import packageJson from '../../package.json' with { type: 'json' };

const TRACE_PAGE_SIZE = 20;

function jsonResult(data: unknown) {
  return {
    content: [{ type: 'text' as const, text: JSON.stringify(data, null, 2) }]
  };
}

function errorResult(message: string) {
  return {
    content: [{ type: 'text' as const, text: message }],
    isError: true
  };
}

type ScopeArgs = {
  teamSlug?: string;
  projectSlug?: string;
  sandbox?: boolean;
};

type Target = { projectId: string; timezone: string; sandbox: boolean };

type ResolvedTarget =
  | { ok: true; target: Target }
  | { ok: false; result: ReturnType<typeof errorResult> };

// OAuth sessions can span teams, so each tool call names a project and is
// authorized here. Portal members get no access: their tokens 404.
function resolveTarget(userId: string) {
  return async (args: object): Promise<Target> => {
    const { teamSlug, projectSlug, sandbox } = args as ScopeArgs;
    const result = await getProjectForUser(teamSlug!, projectSlug!, userId);
    if (!result) {
      throw new ApiError(
        'NotFound',
        `No project "${projectSlug}" found in team "${teamSlug}" that you have access to`
      );
    }
    await requireFeature(result.team.id, 'mcp');
    return {
      projectId: result.project.id,
      timezone: result.project.timezone,
      sandbox: sandbox ?? false
    };
  };
}

// Expected failures become isError results; anything else still throws.
function makeSafeResolver(resolve: (args: object) => Promise<Target>) {
  return async (args: object): Promise<ResolvedTarget> => {
    try {
      return { ok: true, target: await resolve(args) };
    } catch (err) {
      if (err instanceof ApiError) {
        return { ok: false, result: errorResult(err.message) };
      }
      throw err;
    }
  };
}

const scopeFields = {
  teamSlug: z
    .string()
    .describe('Team slug, e.g. "acme-inc" - see list_projects'),
  projectSlug: z
    .string()
    .describe('Project slug within that team - see list_projects')
};

// Omitted from get_daily_summary, which reads live traces only and would
// silently ignore it.
const sandboxField = {
  sandbox: z
    .boolean()
    .optional()
    .default(false)
    .describe('Query sandbox data instead of live data')
};

export function buildMcpServer(userId: string) {
  const server = new McpServer({
    name: 'recount',
    version: packageJson.version
  });
  const safeResolveTarget = makeSafeResolver(resolveTarget(userId));

  const searchTraces = server.registerTool(
    'search_traces',
    {
      title: 'Search traces',
      description:
        "List this project's traces, most recent first. Each result includes its computed alert status (error/warn/null) so you can spot failing runs without opening every trace individually.",
      inputSchema: {
        ...scopeFields,
        ...sandboxField,
        name: z
          .string()
          .optional()
          .describe('Case-insensitive substring match on trace name'),
        environment: z
          .string()
          .optional()
          .describe('Exact environment match, e.g. "Production"'),
        page: z
          .number()
          .int()
          .min(1)
          .default(1)
          .describe(`1-indexed page number, ${TRACE_PAGE_SIZE} traces per page`)
      }
    },
    async (args) => {
      const resolved = await safeResolveTarget(args);
      if (!resolved.ok) {
        return resolved.result;
      }
      const { projectId, sandbox } = resolved.target;

      const { data, total } = await getProjectTraces(
        projectId,
        args.page,
        TRACE_PAGE_SIZE,
        args.name,
        args.environment
          ? { values: { environment: [args.environment] }, match: 'all' }
          : undefined,
        sandbox
      );
      return jsonResult({
        data,
        total,
        page: args.page,
        pageSize: TRACE_PAGE_SIZE
      });
    }
  );

  const getTraceTool = server.registerTool(
    'get_trace',
    {
      title: 'Get trace detail',
      description:
        'Fetch one trace by id with its full ordered list of spans - input/output, metadata, and any alerts - the same detail shown on the trace detail page in the dashboard.',
      inputSchema: { ...scopeFields, ...sandboxField, traceId: z.uuid() }
    },
    async (args) => {
      const resolved = await safeResolveTarget(args);
      if (!resolved.ok) {
        return resolved.result;
      }
      const { projectId, sandbox } = resolved.target;

      const trace = await getTrace(projectId, args.traceId, sandbox);
      if (!trace) {
        return errorResult(`No trace found with id "${args.traceId}"`);
      }
      // Calculation rows are derived, as in the dashboard.
      return jsonResult({
        ...trace,
        spans: trace.spans.map(withDrawnCalculations)
      });
    }
  );

  const listEnvironments = server.registerTool(
    'list_environments',
    {
      title: 'List environments',
      description:
        'List every distinct environment value traces have been recorded under in this project (e.g. production, staging).',
      inputSchema: { ...scopeFields, ...sandboxField }
    },
    async (args) => {
      const resolved = await safeResolveTarget(args);
      if (!resolved.ok) {
        return resolved.result;
      }
      const { projectId, sandbox } = resolved.target;

      return jsonResult(await getTraceEnvironments(projectId, sandbox));
    }
  );

  const getDailySummary = server.registerTool(
    'get_daily_summary',
    {
      title: 'Get daily summary stats',
      description: `Per-day aggregate stats for a date range of up to ${MAX_RANGE_DAYS} days, in the project's timezone: trace/span counts, error/warn trace counts, and p50/p95 duration. Includes days whose traces have since expired, so search_traces may return fewer runs than these counts. Use this to find which days warrant drilling in with search_traces or get_trace.`,
      inputSchema: {
        ...scopeFields,
        from: z.string().date().describe('Start date, inclusive, YYYY-MM-DD'),
        to: z.string().date().describe('End date, inclusive, YYYY-MM-DD'),
        environment: z
          .string()
          .optional()
          .describe(
            'Only count traces from this environment - see list_environments'
          )
      }
    },
    async (args) => {
      // Checked first: a bad range is bad for every project.
      try {
        checkDays(args.from, args.to);
      } catch (err) {
        if (err instanceof ApiError) {
          return errorResult(err.message);
        }
        throw err;
      }
      const resolved = await safeResolveTarget(args);
      if (!resolved.ok) {
        return resolved.result;
      }
      const { projectId, timezone } = resolved.target;

      return jsonResult(
        await getTraceDailyStats(projectId, {
          from: args.from,
          to: args.to,
          environment: args.environment,
          timezone
        })
      );
    }
  );

  const listProjects = server.registerTool(
    'list_projects',
    {
      title: 'List accessible projects',
      description:
        'List every team + project this identity can query traces for. Call this first to find the teamSlug/projectSlug the other tools need.',
      inputSchema: {}
    },
    async () => {
      const userTeams = await getTeamsForUser(userId);
      const rows = await Promise.all(
        userTeams.map(async (team) => {
          const [entitlements, teamProjects] = await Promise.all([
            getEntitlements(team.id),
            getProjectsForTeam(team.id)
          ]);
          const mcpEnabled = entitlements.features.mcp;
          return teamProjects.map((project) => ({
            teamSlug: team.slug,
            teamName: team.name,
            projectSlug: project.slug,
            projectName: project.name,
            // Surfaced, not filtered, so the agent can explain later 403s.
            mcpEnabled
          }));
        })
      );
      return jsonResult(rows.flat());
    }
  );

  return {
    server,
    tools: {
      search_traces: searchTraces,
      get_trace: getTraceTool,
      list_environments: listEnvironments,
      get_daily_summary: getDailySummary,
      list_projects: listProjects
    }
  };
}

export async function mcpController(
  req: Request,
  res: Response,
  next: NextFunction
) {
  try {
    // Set by mcpUser.
    const user = req.recountUser;
    if (!user) {
      throw new ApiError('Unauthorized', 'Unauthorized');
    }

    const { server } = buildMcpServer(user.id);
    const transport = new StreamableHTTPServerTransport({
      // Stateless: each request is authenticated independently.
      sessionIdGenerator: undefined,
      // No server pushes, so plain JSON instead of SSE.
      enableJsonResponse: true
    });

    res.on('close', () => {
      transport
        .close()
        .catch((err) => logger.error('MCP transport close failed', { err }));
      server
        .close()
        .catch((err) => logger.error('MCP server close failed', { err }));
    });

    await server.connect(transport);
    await transport.handleRequest(req, res, req.body);
  } catch (err) {
    next(err);
  }
}

// Sets req.recountUser from the access token requireBearerAuth checked.
export function mcpUser(req: Request, _res: Response, next: NextFunction) {
  const user = userFromAuthInfo(req.auth);
  if (!user) {
    return next(new ApiError('Unauthorized', 'Unauthorized'));
  }
  req.recountUser = user;
  next();
}

export function mcpMethodNotAllowedController(_req: Request, res: Response) {
  res.status(405).json({
    error: {
      status: 405,
      message: 'This endpoint is stateless and only supports POST'
    }
  });
}
