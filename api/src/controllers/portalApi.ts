import z from 'zod';
import type { NextFunction, Request, Response } from 'express';

import ApiError from '@/ApiError';
import buildSuccessResponse from '@/utils/buildSuccessResponse';
import { exportSchema } from '@/controllers/records';
import { getPortalExport, requestExport } from '@/services/exports';
import { getPortalReportFileDownloadUrl } from '@/services/reports';

// Portal API-only endpoints; the rest reuse the portal's member reads.

export function getPortalController(req: Request, res: Response) {
  const portal = req.recountPortal!;
  res.json(
    buildSuccessResponse({
      id: portal.id,
      name: portal.name,
      slug: portal.slug,
      description: portal.description,
      projects: req.recountPortalProjects!.map(projectOf)
    })
  );
}

export function getPortalProjectController(req: Request, res: Response) {
  const link = req.recountPortalProjects!.find(
    (p) => p.id === req.recountProjectMember!.portal
  )!;
  res.json(buildSuccessResponse(projectOf(link)));
}

function projectOf(link: NonNullable<Request['recountPortalProjects']>[0]) {
  return {
    slug: link.slug,
    name: link.label,
    description: link.description,
    timezone: link.projectTimezone
  };
}

// --- Exports ---

function linkOf(req: Request): string {
  const link = req.recountProjectMember?.portal;
  if (!link) {
    throw new ApiError('NotFound', 'Project not found');
  }
  return link;
}

export async function createExportController(
  req: Request,
  res: Response,
  next: NextFunction
) {
  try {
    const body = exportSchema.parse(req.body ?? {});
    const { id } = await requestExport({
      projectId: req.recountProject!.id,
      portalId: linkOf(req),
      apiKeyId: req.recountPortalApiKey!.id,
      definition: body
    });
    const created = await getPortalExport({
      projectId: req.recountProject!.id,
      portalId: linkOf(req),
      exportId: id
    });
    res.status(202).json(buildSuccessResponse(created));
  } catch (err) {
    next(err);
  }
}

const exportParamsSchema = z.object({ exportId: z.uuid() });
const exportFileParamsSchema = exportParamsSchema.extend({ fileId: z.uuid() });

export async function getExportController(
  req: Request,
  res: Response,
  next: NextFunction
) {
  try {
    const { exportId } = exportParamsSchema.parse(req.params);
    res.json(
      buildSuccessResponse(
        await getPortalExport({
          projectId: req.recountProject!.id,
          portalId: linkOf(req),
          exportId
        })
      )
    );
  } catch (err) {
    next(err);
  }
}

export async function downloadExportFileController(
  req: Request,
  res: Response,
  next: NextFunction
) {
  try {
    const { exportId, fileId } = exportFileParamsSchema.parse(req.params);
    // Exports only; other report kinds are under /reports.
    const found = await getPortalExport({
      projectId: req.recountProject!.id,
      portalId: linkOf(req),
      exportId
    });
    if (found.status !== 'complete') {
      throw new ApiError(
        'BadRequest',
        found.status === 'failed'
          ? 'This export failed, so it has no files'
          : "This export isn't ready yet"
      );
    }
    if (found.expired) {
      throw new ApiError('BadRequest', 'This export has expired');
    }
    const url = await getPortalReportFileDownloadUrl({
      projectId: req.recountProject!.id,
      portalId: linkOf(req),
      reportId: exportId,
      fileId
    });
    res.json(buildSuccessResponse({ url }));
  } catch (err) {
    next(err);
  }
}
