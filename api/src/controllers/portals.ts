import z from 'zod';
import multer from 'multer';
import sharp from 'sharp';
import type { NextFunction, Request, Response } from 'express';

import ApiError from '@/ApiError';
import { assertManager, requireManagerTo } from '@/middleware/requireManager';
import buildSuccessResponse from '@/utils/buildSuccessResponse';
import {
  addPortalProject,
  createPortal,
  deletePortal,
  getPortals,
  removePortalProject,
  updatePortal,
  updatePortalProject
} from '@/services/portals';
import { isUniqueViolation } from '@/services/database';
import { portalHostnameForTeam } from '@/plugins';
import { uploadBrandingAsset } from '@/services/s3';
import { brandingSchema } from '@/utils/branding';
import { portalUrl } from '@/utils/portalUrls';

// On the host a plugin gives, if any.
async function withAddresses<T extends { slug: string }>(
  teamSlug: string,
  portals: T[]
): Promise<(T & { url: string })[]> {
  const hostname = await portalHostnameForTeam(teamSlug);
  return portals.map((portal) => ({
    ...portal,
    url: portalUrl(teamSlug, portal.slug, hostname)
  }));
}

async function withAddress<T extends { slug: string }>(
  teamSlug: string,
  portal: T
): Promise<T & { url: string }> {
  const [addressed] = await withAddresses(teamSlug, [portal]);
  return addressed;
}

// Workflows shown regardless of the portal's filter (their traces carry no
// client key).
const sharedWorkflowsSchema = z
  .array(z.string().trim().min(1).max(256))
  .max(20)
  .transform((names) => [...new Set(names)]);

const createSchema = z.object({
  name: z.string().min(1),
  description: z.string().nullish(),
  branding: brandingSchema
});

const updateSchema = z.object({
  name: z.string().min(1).optional(),
  description: z.string().nullish(),
  branding: brandingSchema
});

const addProjectSchema = z.object({
  projectId: z.uuid(),
  label: z.string().trim().max(120).nullish(),
  description: z.string().trim().max(300).nullish(),
  metadataFilter: z.record(z.string(), z.unknown()).nullish(),
  sharedWorkflows: sharedWorkflowsSchema.optional()
});

const updateProjectSchema = z.object({
  label: z.string().trim().min(1).max(120).optional(),
  description: z.string().trim().max(300).nullish(),
  metadataFilter: z.record(z.string(), z.unknown()).nullish(),
  sharedWorkflows: sharedWorkflowsSchema.optional()
});

const portalParamsSchema = z.object({ portalId: z.uuid() });
const portalProjectParamsSchema = z.object({
  portalId: z.uuid(),
  portalProjectId: z.uuid()
});

const MAX_FILE_SIZE = 2 * 1024 * 1024;
const MAX_DIMENSION = 1024;
const ALLOWED_MIMETYPES = new Set([
  'image/png',
  'image/jpeg',
  'image/webp',
  'image/svg+xml'
]);
// sharp's accepted density range.
const MIN_SVG_DENSITY = 1;
const MAX_SVG_DENSITY = 100_000;
// A small SVG can still be slow to draw (deep filters, huge paths).
const SVG_RENDER_TIMEOUT_SECONDS = 10;

// Fields arrive as one JSON-encoded `data` part, since multipart can't
// otherwise carry the nested shape alongside the logo file.
const portalFilesUpload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: MAX_FILE_SIZE }
}).single('logo');

export function portalFilesMiddleware(
  req: Request,
  res: Response,
  next: NextFunction
) {
  portalFilesUpload(req, res, (err: unknown) => {
    if (err instanceof multer.MulterError) {
      next(
        new ApiError(
          'BadRequest',
          err.code === 'LIMIT_FILE_SIZE'
            ? `Logo must be under ${MAX_FILE_SIZE / (1024 * 1024)}MB`
            : 'Only a single logo file can be uploaded'
        )
      );
      return;
    }
    if (err) {
      next(err);
      return;
    }
    next();
  });
}

// Rasterised to PNG: never stored or served as SVG, which can carry script.
// sharp doesn't fetch external references. The image has no fonts, so text
// must be outlined to render.
async function rasterizeSvgLogo(
  buffer: Buffer,
  width: number,
  height: number
): Promise<Buffer> {
  const density = Math.min(
    MAX_SVG_DENSITY,
    Math.max(MIN_SVG_DENSITY, (72 * MAX_DIMENSION) / Math.max(width, height))
  );
  return sharp(buffer, { density })
    .timeout({ seconds: SVG_RENDER_TIMEOUT_SECONDS })
    .resize({
      width: MAX_DIMENSION,
      height: MAX_DIMENSION,
      fit: 'inside',
      withoutEnlargement: true
    })
    .png()
    .toBuffer();
}

// No S3 write yet, so a bad file never leaves a dangling upload.
async function validateAndResizeLogo(
  file: Express.Multer.File
): Promise<Buffer> {
  if (!ALLOWED_MIMETYPES.has(file.mimetype)) {
    throw new ApiError(
      'BadRequest',
      'Logo must be a PNG, JPEG, WEBP or SVG image'
    );
  }

  try {
    const metadata = await sharp(file.buffer).metadata();
    if (!metadata.width || !metadata.height) {
      throw new ApiError('BadRequest', 'Could not read image file');
    }
    // By content, not the declared mimetype.
    if (metadata.format === 'svg') {
      return await rasterizeSvgLogo(
        file.buffer,
        metadata.width,
        metadata.height
      );
    }
    if (metadata.width > MAX_DIMENSION || metadata.height > MAX_DIMENSION) {
      throw new ApiError(
        'BadRequest',
        `Logo dimensions must not exceed ${MAX_DIMENSION}x${MAX_DIMENSION}px`
      );
    }

    return await sharp(file.buffer)
      .resize({
        width: MAX_DIMENSION,
        height: MAX_DIMENSION,
        fit: 'inside',
        withoutEnlargement: true
      })
      .png()
      .toBuffer();
  } catch (err) {
    // Undecodable is a bad upload, not a server error.
    if (err instanceof ApiError) {
      throw err;
    }
    throw new ApiError('BadRequest', 'Could not read image file');
  }
}

// With no file attached, branding.logo keeps what `data` said (an existing
// hash, or null to remove).
async function resolveLogoUpload(
  body: z.infer<typeof createSchema> | z.infer<typeof updateSchema>,
  file: Express.Multer.File | undefined,
  teamSlug: string
): Promise<void> {
  if (!file) {
    return;
  }
  const buffer = await validateAndResizeLogo(file);
  const { hash } = await uploadBrandingAsset({
    teamSlug,
    buffer,
    contentType: 'image/png'
  });
  body.branding = { ...body.branding, logo: hash };
}

function parsePortalData(raw: unknown): unknown {
  if (typeof raw !== 'string') {
    throw new ApiError('BadRequest', 'Missing portal data');
  }
  try {
    return JSON.parse(raw);
  } catch {
    throw new ApiError('BadRequest', 'Malformed portal data');
  }
}

export const requireManager = requireManagerTo('manage portals');

export async function createPortalController(
  req: Request,
  res: Response,
  next: NextFunction
) {
  try {
    assertManager(req);
    const body = createSchema.parse(parsePortalData(req.body.data));
    await resolveLogoUpload(body, req.file, req.recountTeam!.slug);
    const portal = await createPortal({
      teamId: req.recountTeam!.id,
      name: body.name,
      description: body.description ?? null,
      branding: body.branding ?? null
    });
    res
      .status(201)
      .json(
        buildSuccessResponse(await withAddress(req.recountTeam!.slug, portal))
      );
  } catch (err) {
    if (isUniqueViolation(err)) {
      next(
        new ApiError(
          'Conflict',
          'A portal with that name already exists in this team'
        )
      );
    } else {
      next(err);
    }
  }
}

export async function listPortalsController(
  req: Request,
  res: Response,
  next: NextFunction
) {
  try {
    assertManager(req);
    const portals = await getPortals(req.recountTeam!.id);
    res.json(
      buildSuccessResponse(await withAddresses(req.recountTeam!.slug, portals))
    );
  } catch (err) {
    next(err);
  }
}

export async function updatePortalController(
  req: Request,
  res: Response,
  next: NextFunction
) {
  try {
    assertManager(req);
    const { portalId } = portalParamsSchema.parse(req.params);
    const body = updateSchema.parse(parsePortalData(req.body.data));
    await resolveLogoUpload(body, req.file, req.recountTeam!.slug);
    const portal = await updatePortal(portalId, req.recountTeam!, body);
    if (!portal) {
      throw new ApiError('NotFound', 'Portal not found');
    }
    res.json(
      buildSuccessResponse(await withAddress(req.recountTeam!.slug, portal))
    );
  } catch (err) {
    next(err);
  }
}

export async function deletePortalController(
  req: Request,
  res: Response,
  next: NextFunction
) {
  try {
    assertManager(req);
    const { portalId } = portalParamsSchema.parse(req.params);
    await deletePortal(portalId, req.recountTeam!);
    res.json(buildSuccessResponse(null));
  } catch (err) {
    next(err);
  }
}

export async function addPortalProjectController(
  req: Request,
  res: Response,
  next: NextFunction
) {
  try {
    assertManager(req);
    const { portalId } = portalParamsSchema.parse(req.params);
    const body = addProjectSchema.parse(req.body);
    const link = await addPortalProject(portalId, req.recountTeam!.id, {
      projectId: body.projectId,
      label: body.label ?? null,
      description: body.description || null,
      metadataFilter: body.metadataFilter ?? null,
      sharedWorkflows: body.sharedWorkflows ?? []
    });
    res.status(201).json(buildSuccessResponse(link));
  } catch (err) {
    next(err);
  }
}

export async function updatePortalProjectController(
  req: Request,
  res: Response,
  next: NextFunction
) {
  try {
    assertManager(req);
    const { portalId, portalProjectId } = portalProjectParamsSchema.parse(
      req.params
    );
    const body = updateProjectSchema.parse(req.body);
    const link = await updatePortalProject(
      portalProjectId,
      portalId,
      req.recountTeam!.id,
      {
        ...body,
        ...('description' in body
          ? { description: body.description || null }
          : {})
      }
    );
    if (!link) {
      throw new ApiError('NotFound', 'Project not found in this portal');
    }
    res.json(buildSuccessResponse(link));
  } catch (err) {
    next(err);
  }
}

export async function removePortalProjectController(
  req: Request,
  res: Response,
  next: NextFunction
) {
  try {
    assertManager(req);
    const { portalId, portalProjectId } = portalProjectParamsSchema.parse(
      req.params
    );
    await removePortalProject(portalProjectId, portalId, req.recountTeam!.id);
    res.json(buildSuccessResponse(null));
  } catch (err) {
    next(err);
  }
}
