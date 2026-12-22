import z from 'zod';
import type { NextFunction, Request, Response } from 'express';
import { reportLabelKind, reportRetention } from 'db';

import ApiError from '@/ApiError';
import buildSuccessResponse from '@/utils/buildSuccessResponse';
import logger from '@/services/logger';
import { templateDefinitionSchema } from '@/utils/reportDefinition';
import { viewSchema } from '@/utils/recordDefinitions';
import {
  DEFAULT_TEMPLATE_KEYS,
  createTemplateFromDefault,
  createTemplateFromView,
  deleteReport,
  deleteTemplate,
  duplicateTemplate,
  getPortalReportDownloadUrl,
  getReportDownloadUrl,
  getRetainedReports,
  getTemplate,
  listDefaultTemplates,
  listLabels,
  listPortalReports,
  listReportPortals,
  listReports,
  listTemplates,
  getTemplateVersion,
  listTemplateVersions,
  regenerateReport,
  requestReport,
  setLabel,
  updateTemplate,
  verifyIssuedFile,
  viewPortalReport,
  viewReport
} from '@/services/reports';

// Any team member can manage templates and generate reports.

const templateParamsSchema = z.object({ templateId: z.uuid() });
const reportParamsSchema = z.object({ reportId: z.uuid() });
const versionParamsSchema = z.object({
  templateId: z.uuid(),
  version: z.coerce.number().int().positive()
});
const versionsQuerySchema = z.object({
  before: z.coerce.number().int().positive().optional()
});

// From a built-in template or a records view.
const createTemplateSchema = z.union([
  z.object({ from: z.enum(DEFAULT_TEMPLATE_KEYS) }).strict(),
  z
    .object({
      fromView: z
        .object({ name: z.string().trim().min(1).max(100), view: viewSchema })
        .strict()
    })
    .strict()
]);

const updateTemplateSchema = z
  .object({
    name: z.string().trim().min(1).max(100).optional(),
    description: z.string().trim().max(500).nullable().optional(),
    retention: z.enum(reportRetention.enumValues).optional(),
    // Empty is team-only; or every portal of the project, now and later.
    portals: z.array(z.uuid()).max(100).optional(),
    allPortals: z.boolean().optional(),
    scheduled: z.boolean().optional(),
    recipients: z
      .object({
        portalMembers: z.boolean(),
        teamMembers: z.array(z.uuid()).max(100)
      })
      .strict()
      .optional(),
    definition: templateDefinitionSchema.optional()
  })
  .strict();

const listReportsQuerySchema = z.object({
  template: z.uuid().optional(),
  portal: z
    .union([z.uuid(), z.literal('none')])
    .optional()
    .transform((portal) => (portal === 'none' ? null : portal))
});

const retainedQuerySchema = z.object({
  portal: z.uuid().optional(),
  template: z.uuid().optional()
});

const deleteTemplateQuerySchema = z.object({
  // Also delete its reports (team admins only).
  reports: z.literal('delete').optional()
});

const listLabelsQuerySchema = z.object({ portal: z.uuid().optional() });

const setLabelSchema = z
  .object({
    // Omitted or null for the project's own label.
    portal: z.uuid().nullable().optional(),
    kind: z.enum(reportLabelKind.enumValues),
    raw: z.string().min(1).max(1000),
    // Blank clears the label.
    label: z
      .string()
      .trim()
      .max(200)
      .nullable()
      .transform((label) => label || null)
  })
  .strict();

const verifySchema = z.object({
  hash: z
    .string()
    .regex(/^[0-9a-f]{64}$/i, 'Expected a SHA-256 hash')
    .transform((h) => h.toLowerCase())
});

export function listDefaultTemplatesController(_req: Request, res: Response) {
  res.json(buildSuccessResponse(listDefaultTemplates()));
}

export async function listReportPortalsController(
  req: Request,
  res: Response,
  next: NextFunction
) {
  try {
    const items = await listReportPortals(req.recountProject!.id);
    res.json(buildSuccessResponse(items));
  } catch (err) {
    next(err);
  }
}

export async function listTemplatesController(
  req: Request,
  res: Response,
  next: NextFunction
) {
  try {
    const templates = await listTemplates(req.recountProject!.id);
    res.json(buildSuccessResponse(templates));
  } catch (err) {
    next(err);
  }
}

export async function getTemplateController(
  req: Request,
  res: Response,
  next: NextFunction
) {
  try {
    const { templateId } = templateParamsSchema.parse(req.params);
    const template = await getTemplate(req.recountProject!.id, templateId);
    res.json(buildSuccessResponse(template));
  } catch (err) {
    next(err);
  }
}

export async function listTemplateVersionsController(
  req: Request,
  res: Response,
  next: NextFunction
) {
  try {
    const { templateId } = templateParamsSchema.parse(req.params);
    const { before } = versionsQuerySchema.parse(req.query);
    const page = await listTemplateVersions(
      req.recountProject!.id,
      templateId,
      { before }
    );
    res.json(buildSuccessResponse(page));
  } catch (err) {
    next(err);
  }
}

export async function getTemplateVersionController(
  req: Request,
  res: Response,
  next: NextFunction
) {
  try {
    const { templateId, version } = versionParamsSchema.parse(req.params);
    const row = await getTemplateVersion(
      req.recountProject!.id,
      templateId,
      version
    );
    res.json(buildSuccessResponse(row));
  } catch (err) {
    next(err);
  }
}

export async function createTemplateController(
  req: Request,
  res: Response,
  next: NextFunction
) {
  try {
    const body = createTemplateSchema.parse(req.body ?? {});
    const template =
      'from' in body
        ? await createTemplateFromDefault({
            projectId: req.recountProject!.id,
            userId: req.recountUser!.id,
            key: body.from
          })
        : await createTemplateFromView({
            projectId: req.recountProject!.id,
            userId: req.recountUser!.id,
            view: body.fromView
          });
    res.status(201).json(buildSuccessResponse(template));
  } catch (err) {
    next(err);
  }
}

export async function updateTemplateController(
  req: Request,
  res: Response,
  next: NextFunction
) {
  try {
    const { templateId } = templateParamsSchema.parse(req.params);
    const body = updateTemplateSchema.parse(req.body ?? {});
    const template = await updateTemplate({
      projectId: req.recountProject!.id,
      templateId,
      userId: req.recountUser!.id,
      ...body
    });
    res.json(buildSuccessResponse(template));
  } catch (err) {
    next(err);
  }
}

export async function duplicateTemplateController(
  req: Request,
  res: Response,
  next: NextFunction
) {
  try {
    const { templateId } = templateParamsSchema.parse(req.params);
    const template = await duplicateTemplate({
      projectId: req.recountProject!.id,
      templateId,
      userId: req.recountUser!.id
    });
    res.status(201).json(buildSuccessResponse(template));
  } catch (err) {
    next(err);
  }
}

export async function deleteTemplateController(
  req: Request,
  res: Response,
  next: NextFunction
) {
  try {
    const { templateId } = templateParamsSchema.parse(req.params);
    const { reports } = deleteTemplateQuerySchema.parse(req.query);
    const role = req.recountTeamRole;
    if (reports && role !== 'owner' && role !== 'admin') {
      throw new ApiError(
        'Forbidden',
        'Only owners and admins can delete reports'
      );
    }
    await deleteTemplate(req.recountProject!.id, templateId, {
      reportsDeletedBy: reports ? req.recountUser!.id : undefined
    });
    res.status(204).end();
  } catch (err) {
    next(err);
  }
}

export async function generateReportController(
  req: Request,
  res: Response,
  next: NextFunction
) {
  try {
    const { templateId } = templateParamsSchema.parse(req.params);
    const { report } = await requestReport({
      projectId: req.recountProject!.id,
      templateId,
      userId: req.recountUser!.id
    });
    res.status(202).json(buildSuccessResponse(report));
  } catch (err) {
    next(err);
  }
}

export async function regenerateReportController(
  req: Request,
  res: Response,
  next: NextFunction
) {
  try {
    const { reportId } = reportParamsSchema.parse(req.params);
    const { report } = await regenerateReport({
      projectId: req.recountProject!.id,
      reportId,
      userId: req.recountUser!.id
    });
    res.status(202).json(buildSuccessResponse(report));
  } catch (err) {
    next(err);
  }
}

// Team admins only, and logged: an issued report is a record.
export async function deleteReportController(
  req: Request,
  res: Response,
  next: NextFunction
) {
  try {
    const role = req.recountTeamRole;
    if (role !== 'owner' && role !== 'admin') {
      throw new ApiError(
        'Forbidden',
        'Only owners and admins can delete reports'
      );
    }
    const { reportId } = reportParamsSchema.parse(req.params);
    await deleteReport({
      projectId: req.recountProject!.id,
      reportId,
      userId: req.recountUser!.id
    });
    res.status(204).end();
  } catch (err) {
    next(err);
  }
}

export async function listReportsController(
  req: Request,
  res: Response,
  next: NextFunction
) {
  try {
    const { template, portal } = listReportsQuerySchema.parse(req.query);
    const items = await listReports(req.recountProject!.id, {
      templateId: template,
      portal
    });
    res.json(buildSuccessResponse(items));
  } catch (err) {
    next(err);
  }
}

export async function getReportController(
  req: Request,
  res: Response,
  next: NextFunction
) {
  try {
    const { reportId } = reportParamsSchema.parse(req.params);
    const report = await viewReport({
      projectId: req.recountProject!.id,
      reportId
    });
    res.json(buildSuccessResponse(report));
  } catch (err) {
    next(err);
  }
}

export async function downloadReportController(
  req: Request,
  res: Response,
  next: NextFunction
) {
  try {
    const { reportId } = reportParamsSchema.parse(req.params);
    const url = await getReportDownloadUrl({
      projectId: req.recountProject!.id,
      reportId
    });
    res.json(buildSuccessResponse({ url }));
  } catch (err) {
    next(err);
  }
}

export async function retainedReportsController(
  req: Request,
  res: Response,
  next: NextFunction
) {
  try {
    const { portal, template } = retainedQuerySchema.parse(req.query);
    const retained = await getRetainedReports(req.recountProject!.id, {
      portalId: portal,
      templateId: template
    });
    res.json(buildSuccessResponse(retained));
  } catch (err) {
    next(err);
  }
}

export async function listLabelsController(
  req: Request,
  res: Response,
  next: NextFunction
) {
  try {
    const { portal } = listLabelsQuerySchema.parse(req.query);
    const labels = await listLabels(req.recountProject!.id, {
      portalId: portal
    });
    res.json(buildSuccessResponse(labels));
  } catch (err) {
    next(err);
  }
}

export async function setLabelController(
  req: Request,
  res: Response,
  next: NextFunction
) {
  try {
    const body = setLabelSchema.parse(req.body ?? {});
    await setLabel({ projectId: req.recountProject!.id, ...body });
    res.status(204).end();
  } catch (err) {
    next(err);
  }
}

// Public, so anyone can verify a report. Only the PDF's hash is sent.
export async function verifyReportController(
  req: Request,
  res: Response,
  next: NextFunction
) {
  try {
    const { hash } = verifySchema.parse(req.body ?? {});
    const result = await verifyIssuedFile(hash);
    logger.info(
      `Report verify from ${req.ip}: ${result.match ? `matched ${result.report.id}` : 'no match'}`
    );
    res.json(buildSuccessResponse(result));
  } catch (err) {
    next(err);
  }
}

// --- A portal's Reports tab ---
// Read-only, and only that portal's reports.

function portalOf(req: Request): string {
  const portal = req.recountProjectMember?.portal;
  if (!portal) {
    throw new ApiError('NotFound', 'Portal not found');
  }
  return portal;
}

export async function listPortalReportsController(
  req: Request,
  res: Response,
  next: NextFunction
) {
  try {
    const result = await listPortalReports(
      req.recountProject!.id,
      portalOf(req)
    );
    res.json(buildSuccessResponse(result));
  } catch (err) {
    next(err);
  }
}

export async function getPortalReportController(
  req: Request,
  res: Response,
  next: NextFunction
) {
  try {
    const { reportId } = reportParamsSchema.parse(req.params);
    const report = await viewPortalReport({
      projectId: req.recountProject!.id,
      portalId: portalOf(req),
      reportId
    });
    res.json(buildSuccessResponse(report));
  } catch (err) {
    next(err);
  }
}

export async function downloadPortalReportController(
  req: Request,
  res: Response,
  next: NextFunction
) {
  try {
    const { reportId } = reportParamsSchema.parse(req.params);
    const url = await getPortalReportDownloadUrl({
      projectId: req.recountProject!.id,
      portalId: portalOf(req),
      reportId
    });
    res.json(buildSuccessResponse({ url }));
  } catch (err) {
    next(err);
  }
}
