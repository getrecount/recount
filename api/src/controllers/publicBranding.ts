import z from 'zod';
import type { NextFunction, Request, Response } from 'express';

import buildSuccessResponse from '@/utils/buildSuccessResponse';
import { buildPortalBrandingResponse } from '@/utils/branding';
import { getTeamPortalRowBySlug } from '@/services/portals';

const paramsSchema = z.object({
  teamSlug: z.string(),
  portalSlug: z.string()
});

// Unauthenticated: branding is public anyway, and the sign-in screen needs it.
export async function getPublicPortalBrandingController(
  req: Request,
  res: Response,
  next: NextFunction
) {
  try {
    const { teamSlug, portalSlug } = paramsSchema.parse(req.params);
    const result = await getTeamPortalRowBySlug(teamSlug, portalSlug);
    res.json(
      buildSuccessResponse(
        buildPortalBrandingResponse(
          result?.portal ?? null,
          result ? teamSlug : undefined
        )
      )
    );
  } catch (err) {
    next(err);
  }
}
