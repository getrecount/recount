import z from 'zod';
import type { NextFunction, Request, Response } from 'express';

import ApiError from '@/ApiError';
import { checkDays } from '@/utils/dateRange';
import buildSuccessResponse, {
  buildPaginationMeta
} from '@/utils/buildSuccessResponse';
import {
  getProjectTraces,
  getTrace,
  getTraceFilterKeys,
  getTraceEnvironments,
  deleteTrace,
  type PortalUserRestrictions
} from '@/services/traces';
import {
  getTraceGroups,
  getTraceDailyStats,
  getTraceGroupSummary,
  getTraceGroupRuns
} from '@/services/traceGroups';
import {
  MAX_METADATA_FILTERS,
  parseMetadataFilters
} from '@/services/metadataFilters';
import { boolInt, timezone } from '@/utils/zod';

export function portalUserRestrictionsFromRequest(
  req: Request
): PortalUserRestrictions | undefined {
  if (!req.recountProjectMember) {
    return undefined;
  }
  return {
    metadataFilter: req.recountProjectMember.metadataFilter as Record<
      string,
      unknown
    > | null,
    sharedWorkflows: req.recountProjectMember.sharedWorkflows,
    portal: req.recountProjectMember.portal
  };
}

// Portals only ever see live traces, whatever they ask for.
export function sandboxFor(req: Request, asked: boolean): boolean {
  return asked && !req.recountProjectMember;
}

const PAGE_SIZE = 20;

const traceParamsSchema = z.object({ traceId: z.uuid() });
const sandbox = boolInt.default(false);
const sandboxSchema = z.object({ sandbox });

// A `key:value` per repeated `filter` param, matching `all` keys (default)
// or `any`. Several values for one key are always OR'd.
const filterFields = {
  filter: z
    .union([z.string(), z.array(z.string())])
    .transform((raw) => [raw].flat())
    .pipe(z.array(z.string()).max(MAX_METADATA_FILTERS))
    .optional(),
  match: z.enum(['all', 'any']).optional()
};

function filtersFrom(query: { filter?: string[]; match?: 'all' | 'any' }) {
  return parseMetadataFilters(query.filter ?? [], query.match);
}

const traceQuerySchema = z.object({
  page: z.coerce.number().int().min(1).default(1),
  name: z.string().optional(),
  sandbox,
  ...filterFields
});

const traceGroupsQuerySchema = z.object({
  from: z.string().date(),
  to: z.string().date(),
  environment: z.string().optional(),
  ...filterFields,
  // So the list covers exactly the days the daily chart does.
  timezone: timezone.optional()
});

// An absent `environment` means traces sent without one, not "any" as on
// the list endpoint.
const traceGroupQuerySchema = z.object({
  from: z.string().date(),
  to: z.string().date(),
  name: z.string().min(1),
  environment: z.string().min(1).optional(),
  ...filterFields,
  timezone: timezone.optional()
});

const traceGroupRunsQuerySchema = traceGroupQuerySchema.extend({
  status: z.enum(['error', 'warn']).optional(),
  page: z.coerce.number().int().min(1).default(1)
});

const traceDailyQuerySchema = z.object({
  from: z.string().date(),
  to: z.string().date(),
  environment: z.string().optional(),
  timezone
});

export async function listController(
  req: Request,
  res: Response,
  next: NextFunction
) {
  try {
    const query = traceQuerySchema.parse(req.query);
    const { page, name } = query;
    const { data, total } = await getProjectTraces(
      req.recountProject!.id,
      page,
      PAGE_SIZE,
      name,
      filtersFrom(query),
      sandboxFor(req, query.sandbox),
      portalUserRestrictionsFromRequest(req)
    );
    res.json(
      buildSuccessResponse(data, buildPaginationMeta(total, page, PAGE_SIZE))
    );
  } catch (err) {
    next(err);
  }
}

export async function groupsController(
  req: Request,
  res: Response,
  next: NextFunction
) {
  try {
    const query = traceGroupsQuerySchema.parse(req.query);
    const { from, to, environment, timezone } = query;
    checkDays(from, to);
    const data = await getTraceGroups(req.recountProject!.id, {
      from,
      to,
      timezone: timezone ?? 'UTC',
      environment,
      filters: filtersFrom(query),
      portalUser: portalUserRestrictionsFromRequest(req)
    });
    res.json(buildSuccessResponse(data));
  } catch (err) {
    next(err);
  }
}

function parseTraceGroupQuery<T extends z.infer<typeof traceGroupQuerySchema>>(
  query: T
) {
  const { from, to, name, environment, filter, match, timezone, ...rest } =
    query;
  checkDays(from, to);
  return {
    from,
    to,
    timezone: timezone ?? 'UTC',
    group: { name, environment: environment ?? null },
    filters: filtersFrom({ filter, match }),
    ...rest
  };
}

export async function groupSummaryController(
  req: Request,
  res: Response,
  next: NextFunction
) {
  try {
    const params = parseTraceGroupQuery(traceGroupQuerySchema.parse(req.query));
    const data = await getTraceGroupSummary(req.recountProject!.id, {
      ...params,
      portalUser: portalUserRestrictionsFromRequest(req)
    });
    res.json(buildSuccessResponse(data));
  } catch (err) {
    next(err);
  }
}

export async function groupRunsController(
  req: Request,
  res: Response,
  next: NextFunction
) {
  try {
    const params = parseTraceGroupQuery(
      traceGroupRunsQuerySchema.parse(req.query)
    );
    const { data, total } = await getTraceGroupRuns(req.recountProject!.id, {
      ...params,
      pageSize: PAGE_SIZE,
      portalUser: portalUserRestrictionsFromRequest(req)
    });
    res.json(
      buildSuccessResponse(
        data,
        buildPaginationMeta(total, params.page, PAGE_SIZE)
      )
    );
  } catch (err) {
    next(err);
  }
}

export async function dailyController(
  req: Request,
  res: Response,
  next: NextFunction
) {
  try {
    const { from, to, environment, timezone } = traceDailyQuerySchema.parse(
      req.query
    );
    checkDays(from, to);
    // Day boundaries are computed in SQL in the project's timezone, not
    // widened to UTC, or the range edges would drop or double-count hours.
    const data = await getTraceDailyStats(req.recountProject!.id, {
      from,
      to,
      environment,
      timezone,
      portalUser: portalUserRestrictionsFromRequest(req)
    });
    res.json(buildSuccessResponse(data));
  } catch (err) {
    next(err);
  }
}

export async function searchKeysController(
  req: Request,
  res: Response,
  next: NextFunction
) {
  try {
    const { sandbox } = sandboxSchema.parse(req.query);
    const keys = await getTraceFilterKeys(
      req.recountProject!.id,
      sandbox,
      portalUserRestrictionsFromRequest(req)
    );
    res.json(buildSuccessResponse(keys));
  } catch (err) {
    next(err);
  }
}

export async function environmentsController(
  req: Request,
  res: Response,
  next: NextFunction
) {
  try {
    const { sandbox } = sandboxSchema.parse(req.query);
    const envs = await getTraceEnvironments(
      req.recountProject!.id,
      sandbox,
      portalUserRestrictionsFromRequest(req)
    );
    res.json(buildSuccessResponse(envs));
  } catch (err) {
    next(err);
  }
}

export async function deleteController(
  req: Request,
  res: Response,
  next: NextFunction
) {
  try {
    if (req.recountProjectMember) {
      throw new ApiError('Forbidden', 'Portal users cannot delete traces');
    }
    const { traceId } = traceParamsSchema.parse(req.params);
    const { sandbox } = sandboxSchema.parse(req.query);
    const deleted = await deleteTrace(req.recountProject!.id, traceId, sandbox);
    if (!deleted) {
      throw new ApiError('NotFound', 'Trace not found');
    }
    res.sendStatus(204);
  } catch (err) {
    next(err);
  }
}

export async function getController(
  req: Request,
  res: Response,
  next: NextFunction
) {
  try {
    const { traceId } = traceParamsSchema.parse(req.params);
    const { sandbox } = sandboxSchema.parse(req.query);
    const trace = await getTrace(
      req.recountProject!.id,
      traceId,
      sandboxFor(req, sandbox),
      portalUserRestrictionsFromRequest(req)
    );
    if (!trace) {
      throw new ApiError('NotFound', 'Trace not found');
    }
    res.json(buildSuccessResponse(trace));
  } catch (err) {
    next(err);
  }
}
