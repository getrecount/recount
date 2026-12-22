import z from 'zod';
import type { NextFunction, Request, Response } from 'express';
import type { ViewScope } from 'db';

import ApiError from '@/ApiError';
import buildSuccessResponse from '@/utils/buildSuccessResponse';
import {
  dateRangeSchema,
  grainSchema,
  recordSetDefinitionSchema,
  scopeFilterSchema,
  viewSchema
} from '@/utils/recordDefinitions';
import {
  calculationCatalog,
  createRecordSet,
  deleteRecordSet,
  getRecordSet,
  listRecordSets,
  previewRecordSet,
  sampleTrace,
  updateRecordSet
} from '@/services/recordSets';
import { getRecord, listRecords, listRecordSetsFor } from '@/services/records';
import {
  createPortalView,
  deletePortalView,
  getSharedPortalView,
  listPortalViews,
  updatePortalView
} from '@/services/portalViews';
import { requestExport } from '@/services/exports';
import {
  getPortalReportFileDownloadUrl,
  getReportFileDownloadUrl,
  scheduleSharedView
} from '@/services/reports';
import { getProjectPortal } from '@/services/portals';

// Record sets, the records explorer, saved views and exports, for teams and
// portal members.

const recordSetParamsSchema = z.object({ recordSetId: z.uuid() });
const recordParamsSchema = z.object({
  recordSetId: z.uuid(),
  traceId: z.uuid()
});
const viewParamsSchema = z.object({ viewId: z.uuid() });
const portalParamsSchema = z.object({ portalId: z.uuid() });
const fileParamsSchema = z.object({ reportId: z.uuid(), fileId: z.uuid() });

const recordSetName = z.string().trim().min(1).max(100);

const createRecordSetSchema = z
  .object({ name: recordSetName, definition: recordSetDefinitionSchema })
  .strict();
const updateRecordSetSchema = z
  .object({
    name: recordSetName.optional(),
    definition: recordSetDefinitionSchema.optional()
  })
  .strict();
const previewSchema = z
  .object({ definition: recordSetDefinitionSchema })
  .strict();

const sampleSchema = z
  .object({
    scope: z.array(scopeFilterSchema).max(10),
    trace: z.uuid().optional()
  })
  .strict();

const catalogSchema = z
  .object({ scope: z.array(scopeFilterSchema).max(10), grain: grainSchema })
  .strict();

const querySchema = z
  .object({
    view: viewSchema.optional(),
    range: dateRangeSchema.nullable().optional(),
    after: z.string().max(4000).nullable().optional(),
    limit: z.number().int().min(1).max(50).optional(),
    // Team only: preview the newest runs not yet rolled up.
    sample: z.boolean().optional()
  })
  .strict();
const recordQuerySchema = z.object({
  child: z.coerce.number().int().min(0).optional()
});

const viewName = z.string().trim().min(1).max(100);
const createViewSchema = z
  .object({ name: viewName, view: viewSchema })
  .strict();
const updateViewSchema = z
  .object({ name: viewName.optional(), view: viewSchema.optional() })
  .strict();
// Also used by the Portal API.
export const exportSchema = z
  .object({
    view: viewSchema,
    range: dateRangeSchema,
    name: z.string().trim().min(1).max(100).optional()
  })
  .strict();
const scheduleSchema = z
  .object({ cadence: z.enum(['weekly', 'monthly']) })
  .strict();

function teamScope(req: Request): ViewScope {
  return { project: req.recountProject!.id, portal: null };
}

function portalScope(req: Request): ViewScope & {
  portal: NonNullable<ViewScope['portal']>;
} {
  const member = req.recountProjectMember;
  if (!member) {
    throw new ApiError('NotFound', 'Portal not found');
  }
  return {
    project: req.recountProject!.id,
    portal: {
      id: member.portal,
      metadataFilter: member.metadataFilter,
      sharedWorkflows: member.sharedWorkflows
    }
  };
}

// Lets the page warn a previewing team member that exports are visible to
// portal members.
export function portalRecordsAccessController(req: Request, res: Response) {
  res.json(buildSuccessResponse({ preview: !!req.recountPortalPreview }));
}

async function managedPortalScope(req: Request) {
  const { portalId } = portalParamsSchema.parse(req.params);
  const portal = await getProjectPortal(portalId, req.recountProject!.id);
  if (!portal) {
    throw new ApiError('NotFound', 'Portal not found');
  }
  return {
    project: req.recountProject!.id,
    portal: {
      id: portal.id,
      metadataFilter: portal.metadataFilter as Record<string, unknown> | null,
      sharedWorkflows: portal.sharedWorkflows
    }
  };
}

// --- Record sets (team) ---

export async function listRecordSetsController(
  req: Request,
  res: Response,
  next: NextFunction
) {
  try {
    res.json(
      buildSuccessResponse(await listRecordSets(req.recountProject!.id))
    );
  } catch (err) {
    next(err);
  }
}

export async function getRecordSetController(
  req: Request,
  res: Response,
  next: NextFunction
) {
  try {
    const { recordSetId } = recordSetParamsSchema.parse(req.params);
    res.json(
      buildSuccessResponse(
        await getRecordSet(req.recountProject!.id, recordSetId)
      )
    );
  } catch (err) {
    next(err);
  }
}

export async function createRecordSetController(
  req: Request,
  res: Response,
  next: NextFunction
) {
  try {
    const body = createRecordSetSchema.parse(req.body ?? {});
    const set = await createRecordSet({
      projectId: req.recountProject!.id,
      userId: req.recountUser!.id,
      ...body
    });
    res.status(201).json(buildSuccessResponse(set));
  } catch (err) {
    next(err);
  }
}

export async function updateRecordSetController(
  req: Request,
  res: Response,
  next: NextFunction
) {
  try {
    const { recordSetId } = recordSetParamsSchema.parse(req.params);
    const body = updateRecordSetSchema.parse(req.body ?? {});
    const set = await updateRecordSet({
      projectId: req.recountProject!.id,
      recordSetId,
      userId: req.recountUser!.id,
      ...body
    });
    res.json(buildSuccessResponse(set));
  } catch (err) {
    next(err);
  }
}

export async function deleteRecordSetController(
  req: Request,
  res: Response,
  next: NextFunction
) {
  try {
    const { recordSetId } = recordSetParamsSchema.parse(req.params);
    await deleteRecordSet(req.recountProject!.id, recordSetId);
    res.status(204).end();
  } catch (err) {
    next(err);
  }
}

export async function previewRecordSetController(
  req: Request,
  res: Response,
  next: NextFunction
) {
  try {
    const { definition } = previewSchema.parse(req.body ?? {});
    res.json(
      buildSuccessResponse(
        await previewRecordSet({
          projectId: req.recountProject!.id,
          definition
        })
      )
    );
  } catch (err) {
    next(err);
  }
}

export async function sampleTraceController(
  req: Request,
  res: Response,
  next: NextFunction
) {
  try {
    const { scope, trace } = sampleSchema.parse(req.body ?? {});
    res.json(
      buildSuccessResponse(
        await sampleTrace(req.recountProject!.id, scope, trace)
      )
    );
  } catch (err) {
    next(err);
  }
}

export async function calculationCatalogController(
  req: Request,
  res: Response,
  next: NextFunction
) {
  try {
    const { scope, grain } = catalogSchema.parse(req.body ?? {});
    res.json(
      buildSuccessResponse(
        await calculationCatalog(req.recountProject!.id, scope, grain)
      )
    );
  } catch (err) {
    next(err);
  }
}

// --- The explorer and record detail ---

// The team's explorer reads rolled-up records (fast on busy projects), with
// unrolled runs only as an opt-in sample. Portals read live so clients see
// today's runs.
async function queryRecords(req: Request, res: Response, scope: ViewScope) {
  const { recordSetId } = recordSetParamsSchema.parse(req.params);
  const body = querySchema.parse(req.body ?? {});
  if (scope.portal && body.sample !== undefined) {
    throw new ApiError('BadRequest', 'Samples are for the team’s explorer');
  }
  const result = await listRecords({
    scope,
    recordSetId,
    view: body.view,
    range: body.range ?? null,
    after: body.after ?? null,
    limit: body.limit,
    live: scope.portal ? 'all' : body.sample ? 'sample' : 'none'
  });
  res.json(buildSuccessResponse(result));
}

async function recordDetail(req: Request, res: Response, scope: ViewScope) {
  const { recordSetId, traceId } = recordParamsSchema.parse(req.params);
  const { child } = recordQuerySchema.parse(req.query);
  const result = await getRecord({
    scope,
    recordSetId,
    trace: traceId,
    childOrder: child ?? null
  });
  res.json(buildSuccessResponse(result));
}

export async function teamRecordSetsController(
  req: Request,
  res: Response,
  next: NextFunction
) {
  try {
    res.json(buildSuccessResponse(await listRecordSetsFor(teamScope(req))));
  } catch (err) {
    next(err);
  }
}
export async function teamQueryRecordsController(
  req: Request,
  res: Response,
  next: NextFunction
) {
  try {
    await queryRecords(req, res, teamScope(req));
  } catch (err) {
    next(err);
  }
}
export async function teamRecordController(
  req: Request,
  res: Response,
  next: NextFunction
) {
  try {
    await recordDetail(req, res, teamScope(req));
  } catch (err) {
    next(err);
  }
}

export async function portalRecordSetsController(
  req: Request,
  res: Response,
  next: NextFunction
) {
  try {
    res.json(buildSuccessResponse(await listRecordSetsFor(portalScope(req))));
  } catch (err) {
    next(err);
  }
}
export async function portalQueryRecordsController(
  req: Request,
  res: Response,
  next: NextFunction
) {
  try {
    await queryRecords(req, res, portalScope(req));
  } catch (err) {
    next(err);
  }
}
export async function portalRecordController(
  req: Request,
  res: Response,
  next: NextFunction
) {
  try {
    await recordDetail(req, res, portalScope(req));
  } catch (err) {
    next(err);
  }
}

// --- Saved views ---
// A member's own in a portal; the team's shared ones from the dashboard.

export async function listPortalViewsController(
  req: Request,
  res: Response,
  next: NextFunction
) {
  try {
    const scope = portalScope(req);
    res.json(
      buildSuccessResponse(
        await listPortalViews(scope.portal.id, req.recountUser!.id)
      )
    );
  } catch (err) {
    next(err);
  }
}

export async function createPortalViewController(
  req: Request,
  res: Response,
  next: NextFunction
) {
  try {
    const body = createViewSchema.parse(req.body ?? {});
    const view = await createPortalView({
      scope: portalScope(req),
      owner: req.recountUser!.id,
      ...body
    });
    res.status(201).json(buildSuccessResponse(view));
  } catch (err) {
    next(err);
  }
}

export async function updatePortalViewController(
  req: Request,
  res: Response,
  next: NextFunction
) {
  try {
    const { viewId } = viewParamsSchema.parse(req.params);
    const body = updateViewSchema.parse(req.body ?? {});
    const view = await updatePortalView({
      scope: portalScope(req),
      owner: req.recountUser!.id,
      viewId,
      ...body
    });
    res.json(buildSuccessResponse(view));
  } catch (err) {
    next(err);
  }
}

export async function deletePortalViewController(
  req: Request,
  res: Response,
  next: NextFunction
) {
  try {
    const { viewId } = viewParamsSchema.parse(req.params);
    await deletePortalView({
      portalId: portalScope(req).portal.id,
      owner: req.recountUser!.id,
      viewId
    });
    res.status(204).end();
  } catch (err) {
    next(err);
  }
}

export async function listSharedViewsController(
  req: Request,
  res: Response,
  next: NextFunction
) {
  try {
    const scope = await managedPortalScope(req);
    res.json(
      buildSuccessResponse(await listPortalViews(scope.portal.id, null))
    );
  } catch (err) {
    next(err);
  }
}

export async function createSharedViewController(
  req: Request,
  res: Response,
  next: NextFunction
) {
  try {
    const scope = await managedPortalScope(req);
    const body = createViewSchema.parse(req.body ?? {});
    const view = await createPortalView({ scope, owner: null, ...body });
    res.status(201).json(buildSuccessResponse(view));
  } catch (err) {
    next(err);
  }
}

export async function updateSharedViewController(
  req: Request,
  res: Response,
  next: NextFunction
) {
  try {
    const scope = await managedPortalScope(req);
    const { viewId } = viewParamsSchema.parse(req.params);
    const body = updateViewSchema.parse(req.body ?? {});
    const view = await updatePortalView({
      scope,
      owner: null,
      viewId,
      ...body
    });
    res.json(buildSuccessResponse(view));
  } catch (err) {
    next(err);
  }
}

export async function deleteSharedViewController(
  req: Request,
  res: Response,
  next: NextFunction
) {
  try {
    const scope = await managedPortalScope(req);
    const { viewId } = viewParamsSchema.parse(req.params);
    await deletePortalView({ portalId: scope.portal.id, owner: null, viewId });
    res.status(204).end();
  } catch (err) {
    next(err);
  }
}

export async function scheduleSharedViewController(
  req: Request,
  res: Response,
  next: NextFunction
) {
  try {
    const scope = await managedPortalScope(req);
    const { viewId } = viewParamsSchema.parse(req.params);
    const { cadence } = scheduleSchema.parse(req.body ?? {});
    const view = await getSharedPortalView(scope.portal.id, viewId);
    const template = await scheduleSharedView({
      projectId: req.recountProject!.id,
      portalId: scope.portal.id,
      view,
      userId: req.recountUser!.id,
      cadence
    });
    res.status(201).json(buildSuccessResponse(template));
  } catch (err) {
    next(err);
  }
}

// --- Exports ---

export async function teamExportController(
  req: Request,
  res: Response,
  next: NextFunction
) {
  try {
    const body = exportSchema.parse(req.body ?? {});
    const report = await requestExport({
      projectId: req.recountProject!.id,
      portalId: null,
      userId: req.recountUser!.id,
      definition: body
    });
    res.status(202).json(buildSuccessResponse(report));
  } catch (err) {
    next(err);
  }
}

export async function portalExportController(
  req: Request,
  res: Response,
  next: NextFunction
) {
  try {
    const body = exportSchema.parse(req.body ?? {});
    const report = await requestExport({
      projectId: req.recountProject!.id,
      portalId: portalScope(req).portal.id,
      userId: req.recountUser!.id,
      definition: body
    });
    res.status(202).json(buildSuccessResponse(report));
  } catch (err) {
    next(err);
  }
}

// --- Issued files (CSV, manifest, trace bundle) ---

export async function downloadReportFileController(
  req: Request,
  res: Response,
  next: NextFunction
) {
  try {
    const { reportId, fileId } = fileParamsSchema.parse(req.params);
    const url = await getReportFileDownloadUrl({
      projectId: req.recountProject!.id,
      reportId,
      fileId
    });
    res.json(buildSuccessResponse({ url }));
  } catch (err) {
    next(err);
  }
}

export async function downloadPortalReportFileController(
  req: Request,
  res: Response,
  next: NextFunction
) {
  try {
    const { reportId, fileId } = fileParamsSchema.parse(req.params);
    const url = await getPortalReportFileDownloadUrl({
      projectId: req.recountProject!.id,
      portalId: portalScope(req).portal.id,
      reportId,
      fileId
    });
    res.json(buildSuccessResponse({ url }));
  } catch (err) {
    next(err);
  }
}
